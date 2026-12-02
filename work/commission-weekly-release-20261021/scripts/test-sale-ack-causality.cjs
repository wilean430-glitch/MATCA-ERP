const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { fixture } = require('./test-sync-recovery.cjs');

async function scenario({ queuedHeader, concurrentEdit = false }) {
  const f = fixture({ atomicSales: true, atomicUpdates: true });
  const sale = randomUUID(), item = randomUUID(), visit = randomUUID(), product = randomUUID();
  const base = '2026-10-16T04:00:00Z', first = '2026-10-16T04:01:00Z', second = '2026-10-16T04:02:00Z', third = '2026-10-16T04:03:00Z';
  const original = { id: sale, visit_id: visit, store_id: randomUUID(), seller_id: f.control.userId,
    subtotal: 13, discount_total: 0, total: 13, status: 'capturada', sale_type: 'contado' };
  const detail = { id: item, sale_id: sale, product_id: product, quantity: 1, unit_price: 13, discount_amount: 0, subtotal: 13 };
  f.remote.set('visits:' + visit, { id: visit });
  f.remote.set('sales:' + sale, { ...original, updated_at: base });
  f.remote.set('sale_items:' + item, { ...detail, updated_at: base });
  await f.db.sales.put({ ...original, subtotal: 26, total: 26, local_id: sale, remote_id: sale,
    server_updated_at: base, sync_status: queuedHeader ? 'error' : 'synced' });
  if (queuedHeader) {
    await f.load('@/lib/offline/sync-engine').enqueueOfflineOperation({ localId: sale, entityName: 'sale', tableName: 'sales',
      operation: 'update', payload: { ...original, total: 26, subtotal: 26, remote_id: sale, server_updated_at: base } });
    await f.db.syncQueue.update(1, { status: 'error' });
  }
  await f.seed('sale_item', 'saleItems', 'sale_items', { ...detail, quantity: 2, subtotal: 26, remote_id: item, server_updated_at: base });
  let calls = 0;
  f.control.rpc = async (name, args) => {
    assert.equal(name, 'update_sale_with_items');
    const current = f.remote.get('sales:' + sale);
    if (args.p_expected_version !== current.updated_at) return { data: null, error: { code: 'PT409', message: 'Sale or detail changed on another device' } };
    calls++;
    assert.equal(args.p_sale.subtotal, args.p_items.reduce((sum, row) => sum + row.subtotal, 0));
    const version = [first, second, third][calls - 1];
    f.remote.set('sales:' + sale, { ...args.p_sale, updated_at: version });
    f.remote.set('sale_items:' + item, { ...args.p_items[0], updated_at: version });
    if (concurrentEdit && calls === 1) {
      await f.load('@/lib/offline/localSalesRepository').saveLocalSaleWithItems({ sale: { id: sale, subtotal: 39, total: 39 },
        items: [{ ...detail, quantity: 3, subtotal: 39 }] });
    }
    return { error: null, data: { id: sale, updated_at: version, item_ids: [{ id: item, product_id: product, updated_at: version }] } };
  };
  await f.processor.processSyncQueue();
  assert.equal(calls, concurrentEdit ? 2 : 1);
  assert.equal((await f.db.sales.get(sale)).server_updated_at, concurrentEdit ? second : first, 'item-driven packet advances the parent acknowledgement too');
  if (queuedHeader) {
    const queued = (await f.db.syncQueue.toArray()).find(row => row.entityName === 'sale' && row.status !== 'synced');
    assert.equal(queued.payload.server_updated_at, first, 'durable header intent uses the same acknowledged version');
  }
  if (concurrentEdit) assert.equal(f.remote.get('sales:' + sale).total, 39, 'acknowledgement never replaces a newer local edit');
  const repository = f.load('@/lib/offline/localSalesRepository');
  const total = concurrentEdit ? 52 : 39;
  await repository.saveLocalSaleWithItems({ sale: { id: sale, subtotal: total, total },
    items: [{ ...detail, quantity: total / 13, subtotal: total }] });
  await f.processor.processSyncQueue({ retryErrors: true });
  assert.equal(f.remote.get('sales:' + sale).total, total, 'subsequent edit does not conflict with this phone own previous write');
  assert.equal((await f.db.sales.get(sale)).server_updated_at, concurrentEdit ? third : second);
  assert.ok((await f.db.syncQueue.toArray()).every(row => row.status === 'synced'));
  assert.equal(f.writes.length, 0, 'no independent header/item REST writes');
}

async function run() {
  await scenario({ queuedHeader: false });
  await scenario({ queuedHeader: true });
  await scenario({ queuedHeader: false, concurrentEdit: true });
  console.log('PASS: item-driven atomic sale acknowledgement advances parent and durable versions, preserves concurrent edits and prevents self-conflicts.');
}
run().catch(error => { console.error(error); process.exitCode = 1; });
