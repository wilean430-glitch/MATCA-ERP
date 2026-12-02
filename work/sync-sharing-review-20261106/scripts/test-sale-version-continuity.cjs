const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { fixture } = require('./test-sync-recovery.cjs');
require('fake-indexeddb/auto');
const Dexie = require('dexie');
const { makeDb } = require('./test-sync-durability.cjs');

async function scenario(realDb) {
  const f = fixture({ atomicSales: true, atomicUpdates: true, realDb,
    moduleOverrides: realDb ? { dexie: Dexie } : {} });
  const saleId = randomUUID(), itemId = randomUUID(), visit = randomUUID(), product = randomUUID();
  const repository = f.load('@/lib/offline/localSalesRepository');
  const base = '2026-10-19T23:00:00.123456+00:00';
  const next = '2026-10-19T23:01:00.654321+00:00';
  const header = { id: saleId, visit_id: visit, store_id: randomUUID(), seller_id: f.control.userId,
    subtotal: 13, discount_total: 0, total: 13, status: 'capturada', sale_type: 'contado' };
  const item = { id: itemId, sale_id: saleId, product_id: product, quantity: 1, unit_price: 13, subtotal: 13, discount_amount: 0 };
  f.remote.set('visits:' + visit, { id: visit });
  f.remote.set('sales:' + saleId, { ...header, updated_at: next });
  f.remote.set('sale_items:' + itemId, { ...item, updated_at: next });
  await f.db.sales.put({ ...header, local_id: saleId, remote_id: saleId, server_updated_at: next, sync_status: 'synced' });
  await f.db.saleItems.put({ ...item, local_id: itemId, remote_id: itemId, server_updated_at: next, sync_status: 'synced' });
  // The form still holds the previous acknowledgement when the next edit is saved.
  await repository.saveLocalSaleWithItems({
    sale: { ...header, total: 26, subtotal: 26, server_updated_at: base },
    items: [{ ...item, quantity: 2, subtotal: 26, server_updated_at: base }],
  });
  assert.equal((await f.db.sales.get(saleId)).server_updated_at, next, 'stale form must not roll back the header version');
  assert.equal((await f.db.saleItems.get(itemId)).server_updated_at, next, 'stale form must not roll back an item version');
  const queue = await f.db.syncQueue.toArray();
  assert.ok(queue.every(row => row.payload.server_updated_at === next), 'durable intents must retain the acknowledged version');
  let calls = 0;
  f.control.rpc = async (name, args) => {
    calls++;
    assert.equal(name, 'update_sale_with_items');
    assert.equal(args.p_expected_version, next);
    assert.equal(args.p_expected_items[0].updated_at, next);
    return { data: { id: saleId, updated_at: next, item_ids: [{ id: itemId, product_id: product, updated_at: next }] }, error: null };
  };
  await f.processor.processSyncQueue();
  assert.equal(calls, 1);
  assert.ok((await f.db.syncQueue.toArray()).every(row => row.status === 'synced'));
  f.control.rpc = async (_name, args) => {
    calls++;
    assert.equal(args.p_expected_version, next, 'never adopt an unread remote version');
    return { data: null, error: { code: 'PT409', message: 'Changed on another device' } };
  };
  await repository.saveLocalSaleWithItems({ sale: { ...header, total: 39, subtotal: 39, server_updated_at: base },
    items: [{ ...item, quantity: 3, subtotal: 39, server_updated_at: base }] });
  await f.processor.processSyncQueue();
  const failures = (await f.db.syncQueue.toArray()).filter(row => row.status === 'error');
  assert.ok(failures.length, 'genuine remote conflict remains visible');
  const attempted = calls;
  await f.processor.processSyncQueue();
  assert.equal(calls, attempted, 'no automatic retry of a genuine conflict');
  assert.equal((await f.db.sales.get(saleId)).total, 39, 'pending local money is preserved');
}
async function run() {
  await scenario();
  const db = makeDb();
  await db.delete(); await db.open();
  try { await scenario(db); } finally { await db.delete(); }
  console.log('PASS: stale form saves preserve precise acknowledged header/item versions and complete atomic packet.');
}
run().catch(error => { console.error(error); process.exitCode = 1; });
