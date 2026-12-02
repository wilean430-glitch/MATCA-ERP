require('fake-indexeddb/auto');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const { fixture } = require('./test-sync-recovery.cjs');

function makeDb() {
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync('src/lib/offline/db.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(code, { exports: module.exports, require, console });
  return module.exports.offlineDb;
}

async function run() {
  const db = makeDb();
  await db.delete();
  await db.open();
  try {
    const f = fixture({ realDb: db });
    const engine = f.load('@/lib/offline/sync-engine');
    const id = randomUUID();
    const original = { id, local_id: id, remote_id: id, name: 'Papa Natural', sku: 'NAT', current_stock: 37, sync_status: 'synced' };
    await db.products.put(original);
    await Promise.all([
      engine.enqueueOfflineOperation({ localId: id, entityName: 'product', tableName: 'products', operation: 'update', payload: { id, is_active: false } }),
      engine.enqueueOfflineOperation({ localId: id, entityName: 'product', tableName: 'products', operation: 'update', payload: { id, sale_price: 14 } }),
    ]);
    assert.equal(await db.syncQueue.count(), 1, 'concurrent enqueue coalesces atomically');
    const queued = await db.syncQueue.toCollection().first();
    assert.equal(queued.payload.is_active, false);
    assert.equal(queued.payload.sale_price, 14);
    await engine.retrySyncRecord(queued);
    assert.equal((await db.syncQueue.get(queued.id)).payload.current_stock, undefined, 'manual retry cannot reintroduce cached stock');
    await f.load('@/lib/offline/remoteCache').cacheRemoteRows('products', [{ id, name: 'Server older', current_stock: 12 }]);
    assert.equal((await db.products.get(id)).name, 'Papa Natural', 'queue protects legacy synced cache too');
    db.close(); await db.open();
    assert.equal((await db.syncQueue.get(queued.id)).payload.sale_price, 14, 'queue survives database reopen');
    f.remote.set('products:' + id, { id, name: 'Papa Natural', sku: 'NAT', current_stock: 55, is_active: true });
    await f.processor.processSyncQueue();
    assert.equal(f.remote.get('products:' + id).current_stock, 55);
    assert.equal((await db.syncQueue.get(queued.id)).status, 'synced');

    const sales = f.load('@/lib/offline/localSalesRepository');
    const saleId = randomUUID();
    const hook = () => { throw new Error('Injected storage failure'); };
    db.syncQueue.hook('creating', hook);
    await assert.rejects(sales.saveLocalSale({ id: saleId, total: 13 }), /Injected storage failure/);
    db.syncQueue.hook('creating').unsubscribe(hook);
    assert.equal(await db.sales.get(saleId), undefined, 'failed queue write rolls back the sale, no false success');

    const failedSaleId = randomUUID(), failedItemId = randomUUID(), failedPaymentId = randomUUID();
    const failItem = () => { throw new Error('Interrupted item write'); };
    db.saleItems.hook('creating', failItem);
    await assert.rejects(sales.saveLocalSaleWithItems({ sale: { id: failedSaleId, total: 26 }, items: [{ id: failedItemId, product_id: id, quantity: 2 }] }), /Interrupted item write/);
    db.saleItems.hook('creating').unsubscribe(failItem);
    assert.equal(await db.sales.get(failedSaleId), undefined, 'item failure rolls back header and outbox');
    assert.equal((await db.syncQueue.where('localId').equals(failedSaleId).toArray()).length, 0);
    const failSale = () => { throw new Error('Interrupted sale write'); };
    db.sales.hook('creating', failSale);
    await assert.rejects(sales.saveLocalPaymentAndSale({ payment: { id: failedPaymentId, amount: 26 }, sale: { id: failedSaleId, total: 26, status: 'cobrada' } }), /Interrupted sale write/);
    db.sales.hook('creating').unsubscribe(failSale);
    assert.equal(await db.payments.get(failedPaymentId), undefined, 'payment cannot persist without the matching sale transition');
    assert.equal((await db.syncQueue.where('localId').equals(failedPaymentId).toArray()).length, 0);

    await f.load('@/lib/offline/remoteCache').cacheRemoteRows('products', [{ id, name: 'Newer', updated_at: '2026-10-08T23:00:00Z' }]);
    await f.load('@/lib/offline/remoteCache').cacheRemoteRows('products', [{ id, name: 'Older delayed download', updated_at: '2026-10-08T22:00:00Z' }]);
    assert.equal((await db.products.get(id)).name, 'Newer', 'late download cannot overwrite an acknowledged newer version');

    const operators = f.load('@/domain/operators/operatorsApi');
    const owner = randomUUID(), stockId = randomUUID(), movementId = randomUUID();
    const stockKey = id + ':' + owner + ':' + owner;
    const stock = { product_id: id, owner_operator_id: owner, custodian_operator_id: owner };
    await db.operatorInventoryStock.put({ ...stock, local_id: stockKey, quantity: 15, sync_status: 'synced' });
    await db.operatorInventoryMovements.put({ ...stock, local_id: movementId, quantity: 5, direction: 'IN', sync_status: 'pending' });
    await operators.cacheOperatorInventoryStock([{ ...stock, id: stockId, quantity: 10 }]);
    assert.equal((await db.operatorInventoryStock.get(stockKey)).quantity, 15, 'download preserves pending produced pieces');
    assert.equal(await db.operatorInventoryStock.count(), 1, 'remote UUID cannot duplicate composite local stock');
    await db.operatorInventoryMovements.update(movementId, { sync_status: 'synced' });
    await operators.cacheOperatorInventoryStock([{ ...stock, id: stockId, quantity: 15 }]);
    assert.equal((await db.operatorInventoryStock.get(stockKey)).remote_id, stockId);
    assert.equal(await db.operatorInventoryStock.count(), 1);
    const readStartedAt = Date.now() - 1000;
    await db.operatorInventoryStock.update(stockKey, { quantity: 17, updated_offline_at: new Date().toISOString() });
    await operators.cacheOperatorInventoryStock([{ ...stock, id: stockId, quantity: 15 }], readStartedAt);
    assert.equal((await db.operatorInventoryStock.get(stockKey)).quantity, 17, 'download started before a movement cannot revert it after acknowledgement');

    const seller = f.control.userId, visit = randomUUID(), item = randomUUID();
    await sales.saveLocalSale({ id: saleId, seller_id: seller, visit_id: visit, store_id: randomUUID(), total: 26 });
    await sales.saveLocalSaleItem({ id: item, sale_id: saleId, product_id: id, quantity: 2 });
    await db.inventory.put({ local_id: id + ':' + seller, product_id: id, seller_id: seller, quantity: 10, sync_status: 'synced' });
    const apply = () => sales.applySaleToInventoryIfNeeded(saleId, 'Test');
    const results = await Promise.all([apply(), apply()]);
    assert.equal(results.filter(result => result.applied).length, 1, 'double tap subtracts inventory once');
    assert.equal((await db.inventory.get(id + ':' + seller)).quantity, 8);
    assert.equal((await db.syncQueue.where('entityName').equals('inventory').toArray()).length, 1);

    await engine.enqueueOfflineOperation({ localId: id, entityName: 'product', tableName: 'products', operation: 'update', payload: { id, is_active: false } });
    const before = f.writes.length;
    f.control.userId = randomUUID();
    f.load('@/lib/offline/syncIdentity').setSyncIdentity(f.control.userId);
    await assert.rejects(f.load('@/lib/offline/localInventoryRepository').savePendingProduct({ id, name: 'Another account edit' }, 'update', { id, name: 'Another account edit' }), /otra cuenta/);
    assert.equal((await db.products.get(id)).name, 'Newer', 'rejecting mixed actors rolls back the attempted product edit too');
    await f.processor.processSyncQueue();
    assert.equal(f.writes.length, before, 'different user cannot upload the original account queue');

    const lease = f.load('@/lib/offline/syncLease');
    let release;
    const wait = new Promise(resolve => { release = resolve; });
    let entered;
    const ready = new Promise(resolve => { entered = resolve; });
    const held = lease.withSyncLease(async () => { entered(); await wait; return 'owner'; }, 'blocked');
    await ready;
    assert.equal(await lease.withSyncLease(async () => 'second', 'blocked'), 'blocked', 'IndexedDB lock excludes a second tab without Web Locks');
    release();
    assert.equal(await held, 'owner');
    assert.equal(await db.syncMetadata.count(), 0);
    await db.syncMetadata.put({ key: 'outbox', owner: 'crashed-tab', expiresAt: Date.now() - 1000 });
    assert.equal(await lease.withSyncLease(async () => 'recovered', 'blocked'), 'recovered', 'crashed-tab lease expires without deleting work');
    console.log('PASS: real IndexedDB atomic sales/items/payment rollback, durability, concurrent edits, retries, stock download races, inventory double tap, account isolation and cross-tab lease recovery.');
  } finally { await db.delete(); }
}
module.exports = { makeDb };
if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1; });
