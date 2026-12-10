const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { fixture } = require('./test-sync-recovery.cjs');
require('fake-indexeddb/auto');
const Dexie = require('dexie');
const { makeDb } = require('./test-sync-durability.cjs');

async function paidVisit(mode) {
  const f = fixture({ guardedVisits: true, atomicSales: true, atomicUpdates: true });
  const visit = randomUUID(), sale = randomUUID(), item = randomUUID(), product = randomUUID();
  const payment = randomUUID(), movement = randomUUID(), store = randomUUID(), operator = randomUUID();
  const version = '2026-10-15T01:00:00Z';
  const events = [];
  await f.seed('visit', 'visits', 'visits', { id: visit, store_id: store, seller_id: f.control.userId,
    operator_id: operator, status: 'cerrada', domain_state: 'FINALIZADA', final_outcome: 'VENTA_REALIZADA',
    attempts: JSON.stringify([{ id: randomUUID(), attemptNumber: 1 }]), departure_at: version });
  await f.seed('sale', 'sales', 'sales', { id: sale, visit_id: visit, store_id: store, seller_id: f.control.userId,
    total: 26, subtotal: 26, discount_total: 0, status: 'capturada', sale_type: 'contado', inventory_movement_ids: [movement] });
  await f.seed('sale_item', 'saleItems', 'sale_items', { id: item, sale_id: sale, product_id: product,
    quantity: 2, unit_price: 13, subtotal: 26, discount_amount: 0 });
  await f.seed('payment', 'payments', 'payments', { id: payment, visit_id: visit, store_id: store,
    seller_id: f.control.userId, amount: mode === 'bad-payment' ? 13 : 26, status: 'capturado' });
  await f.seed('inventory', 'inventory', 'movements', { id: movement, visit_id: visit, store_id: store,
    seller_id: f.control.userId, product_id: product, quantity: -2, reason: 'SALIDA_VENTA_VENDEDOR' });
  let fail = mode === 'sale-error' || mode === 'lost-sale';
  f.control.rpc = async (name, args) => {
    events.push(name === 'sync_visit' ? args.p_visit.status : name);
    if (name === 'sync_visit') {
      assert.ok(Array.isArray(args.p_visit.attempts));
      if (args.p_visit.status === 'cerrada') {
        assert.ok(f.remote.has('sales:' + sale), 'close follows confirmed sale');
        assert.ok(f.remote.has('payments:' + payment), 'close follows confirmed payment');
        assert.ok(f.remote.has('movements:' + movement), 'close follows confirmed inventory');
        assert.equal((await f.db.saleItems.get(item)).sync_status, 'synced');
      }
      f.remote.set('visits:' + visit, { ...args.p_visit, updated_at: version });
      return { data: { id: visit, updated_at: version }, error: null };
    }
    assert.equal(name,'commit_seller_sale_with_items');
    assert.equal(args.p_movements.length,1);
    assert.equal(args.p_movements[0].id,movement);
    assert.equal(args.p_movements[0].quantity,-2);
    if (fail && mode === 'sale-error') return { data: null, error: { code: '23514', message: 'Invalid sale detail' } };
    f.remote.set('sales:' + sale, { ...args.p_sale, updated_at: version });
    f.remote.set('sale_items:' + item, { ...args.p_items[0], updated_at: version });
    f.remote.set('movements:' + movement,{...args.p_movements[0]});
    if (fail) { fail = false; throw new Error('Network response lost'); }
    return { data: { id: sale, updated_at: version, item_ids: [{ id: item, product_id: product, updated_at: version }],movement_ids:[{id:movement,created_at:args.p_movements[0].created_at}] }, error: null };
  };
  await f.processor.processSyncQueue();
  if (mode === 'sale-error' || mode === 'lost-sale') {
    assert.equal(f.remote.get('visits:' + visit).status, 'en_curso', 'partial upload is not a completed visit');
    assert.equal(f.remote.has('payments:' + payment), false, 'payment does not bypass failed/unacknowledged sale');
    assert.equal(f.remote.has('movements:' + movement),mode==='lost-sale','server commits stock atomically with a successful sale, even if its response is lost');
    const stockIntent=(await f.db.syncQueue.toArray()).find(q=>q.entityName==='inventory');
    assert.notEqual(stockIntent.status,'synced','unacknowledged response never pretends local stock confirmed');
    fail = false;
    await f.processor.processSyncQueue({ retryErrors: true });
  }
  if (mode === 'bad-payment') {
    assert.equal(f.remote.get('visits:' + visit).status, 'en_curso');
    assert.equal((await f.db.syncQueue.get(1)).status, 'error', 'wrong payment cannot close visit');
  } else {
    assert.equal(f.remote.get('visits:' + visit).status, 'cerrada', JSON.stringify(await f.db.syncQueue.toArray()));
    assert.equal(events.at(-1), 'cerrada', 'terminal confirmation is last');
    assert.ok((await f.db.syncQueue.toArray()).every(row => row.status === 'synced'));
    const count = events.length, writes = f.writes.length;
    await f.processor.processSyncQueue();
    assert.equal(events.length, count);
    assert.equal(f.writes.length, writes, 'a second click creates no business duplicates');
  }
}

async function latestItemIntent() {
  const f = fixture({ atomicSales: true, atomicUpdates: true });
  const visit = randomUUID(), sale = randomUUID(), item = randomUUID(), product = randomUUID();
  f.remote.set('visits:' + visit, { id: visit });
  await f.seed('sale_item', 'saleItems', 'sale_items', { id: item, sale_id: sale, product_id: product,
    quantity: 1, unit_price: 13, subtotal: 13, discount_amount: 0 }, 'synced');
  await f.db.syncQueue.update(1, { status: 'synced', actorUserId: randomUUID() });
  await f.seed('sale', 'sales', 'sales', { id: sale, visit_id: visit, seller_id: f.control.userId,
    total: 26, subtotal: 26, discount_total: 0, status: 'capturada' });
  await f.seed('sale_item', 'saleItems', 'sale_items', { id: item, sale_id: sale, product_id: product,
    quantity: 2, unit_price: 13, subtotal: 26, discount_amount: 0 });
  f.control.rpc = async (name, args) => {
    assert.equal(args.p_items[0].quantity, 2, 'old synced history is not the active item intent');
    return { data: { id: sale, updated_at: '2026-10-15T01:00:00Z',
      item_ids: [{ id: item, product_id: product, updated_at: '2026-10-15T01:00:00Z' }] }, error: null };
  };
  await f.processor.processSyncQueue();
  assert.equal((await f.db.syncQueue.get(3)).status, 'synced', 'complete packet acknowledges its current children');
  assert.equal((await f.db.saleItems.get(item)).quantity, 2);
}

async function confirmedAliases(mode, db) {
  const f = fixture({ guardedVisits: true, realDb: db, moduleOverrides: { dexie: Dexie } });
  const visit = randomUUID(), sale = randomUUID(), payment = randomUUID(), store = randomUUID();
  const common = { visit_id: visit, store_id: store, seller_id: f.control.userId };
  await f.seed('visit', 'visits', 'visits', { id: visit, ...common, operator_id: randomUUID(),
    status: 'cerrada', domain_state: 'FINALIZADA', final_outcome: 'VENTA_REALIZADA',
    attempts: '[]', departure_at: '2026-10-20T00:47:07.477Z' }, 'error');
  const saleRow = { id: sale, local_id: sale, remote_id: sale, ...common, total: 260,
    sale_type: 'contado', status: 'capturada', sync_status: 'synced' };
  await f.db.sales.put(saleRow);
  await f.db.saleItems.put({ id: randomUUID(), local_id: randomUUID(), remote_id: randomUUID(),
    sale_id: sale, quantity: 20, subtotal: 260, sync_status: 'synced' });
  const paymentRow = { id: payment, local_id: payment, remote_id: payment, ...common,
    amount: mode === 'split' ? 130 : 260, status: 'capturado', sync_status: 'synced' };
  await f.db.payments.put(paymentRow);
  const alias = `payment:${visit}:cash`;
  await f.db.payments.put({ ...paymentRow, id: alias, local_id: alias, status: 'registrado',
    ...(mode === 'different-amount' ? { amount: 130 } : {}),
    ...(mode === 'different-owner' ? { seller_id: randomUUID() } : {}),
    ...(mode === 'deleted' ? { deleted_at: '2026-10-20T00:00:00Z', amount: 999 } : {}),
    ...(mode === 'pending' ? { sync_status: 'pending' } : {}) });
  if (mode === 'sale-alias') await f.db.sales.put({ ...saleRow, id: `sale:${visit}`, local_id: `sale:${visit}` });
  if (mode === 'different-sale') await f.db.sales.put({ ...saleRow, id: `sale:${visit}`, local_id: `sale:${visit}`, total: 130 });
  if (mode === 'split' || mode === 'overpaid') {
    const second = randomUUID();
    await f.db.payments.put({ ...paymentRow, id: second, local_id: second, remote_id: second });
  }
  if (mode === 'same') {
    const project = f.load('@/lib/offline/syncSnapshotProjection').projectSyncSnapshot;
    const snapshot = { sales: [saleRow], payments: [paymentRow],
      sale_items: await db.saleItems.toArray(), visits: [{ id: visit, ...common, status: 'en_curso' }] };
    for (let pull = 0; pull < 2; pull++) await db.transaction('rw', db.tables, () => project(snapshot, {
      userId: f.control.userId, scope: 'team:0;planning:0', readStartedAt: Date.now() + 1000,
    }));
    await db.close(); await db.open();
    assert.equal((await db.payments.toArray()).length, 2, 'download preserves both aliases before retry');
  }
  let closed = 0;
  if (mode === 'pending') f.control.deniedTable = 'payments';
  f.control.rpc = async (name, args) => {
    assert.equal(name, 'sync_visit');
    if (args.p_visit.status === 'cerrada') closed++;
    return { data: { id: visit, updated_at: '2026-10-20T01:00:00Z' }, error: null };
  };
  await f.processor.processSyncQueue({ retryErrors: true });
  const accepted = ['same', 'sale-alias', 'split', 'deleted'].includes(mode);
  assert.equal(closed, accepted ? 1 : 0, mode + ': only equivalent aliases may collapse');
  const queue = await f.db.syncQueue.toArray();
  assert.equal(queue.every(row => row.status === 'synced'), accepted, mode);
  assert.equal(f.writes.length, 0, 'retry never repeats a payment or stock movement');
  assert.equal((await f.db.payments.toArray()).length, ['split', 'overpaid'].includes(mode) ? 3 : 2,
    'local audit copies are preserved');
  await f.processor.processSyncQueue({ retryErrors: true });
  assert.equal(closed, accepted ? 1 : 0, 'repeated retry remains idempotent');
}

async function immutableProof() {
  const f = fixture({ guardedVisits: true });
  const payment = randomUUID(), visit = randomUUID(), store = randomUUID();
  const row = { id: payment, visit_id: visit, store_id: store, seller_id: f.control.userId, amount: 26,
    status: 'capturado', paid_at: '2026-10-15T01:00:00Z', reference: 'original',
    seller_payment_method: 'EFECTIVO', seller_cash_received: 50, seller_cash_change: 24 };
  f.remote.set('payments:' + payment, { ...row, paid_at: '2026-10-15T01:00:00+00:00' });
  await f.seed('payment', 'payments', 'payments', row);
  await f.processor.processSyncQueue();
  assert.equal((await f.db.syncQueue.get(1)).status, 'synced', 'equivalent timestamps allow safe replay');
  await f.db.payments.update(payment, { reference: 'changed' });
  await f.load('@/lib/offline/sync-engine').enqueueOfflineOperation({ localId: payment, entityName: 'payment',
    tableName: 'payments', operation: 'update', payload: { ...row, reference: 'changed' } });
  await f.processor.processSyncQueue();
  assert.equal((await f.db.syncQueue.get(2)).status, 'error', 'same amount cannot hide changed payment proof');
  assert.equal(f.remote.get('payments:' + payment).reference, 'original');
}

async function guardedVisitFailure() {
  for (const mode of ['missing-column', 'missing-rpc', 'stale']) {
    const f = fixture({ guardedVisits: true });
    const visit = randomUUID();
    await f.seed('visit', 'visits', 'visits', { id: visit, store_id: randomUUID(), seller_id: f.control.userId,
      operator_id: randomUUID(), status: 'cerrada', domain_state: 'FINALIZADA', final_outcome: 'SIN_VENTA',
      no_sale_reason: 'No quiso producto', attempts: '[]', departure_at: '2026-10-15T01:00:00Z' });
    if (mode === 'missing-column') f.control.omittedColumn = 'final_outcome';
    f.control.rpc = async () => ({ data: null, error: mode === 'stale'
      ? { code: 'PT409', message: 'Visit changed elsewhere' } : { code: 'PGRST202', message: 'Missing contract' } });
    await f.processor.processSyncQueue();
    assert.equal(f.writes.length, 0, 'visit RPC/schema failure cannot fall back to unsafe table upsert');
    assert.equal((await f.db.visits.get(visit)).no_sale_reason, 'No quiso producto');
    assert.notEqual((await f.db.syncQueue.get(1)).status, 'synced');
  }
}

async function inFlightItem() {
  const f = fixture({ atomicSales: true, atomicUpdates: true });
  const visit = randomUUID(), sale = randomUUID(), item = randomUUID(), product = randomUUID();
  f.remote.set('visits:' + visit, { id: visit });
  await f.seed('sale', 'sales', 'sales', { id: sale, visit_id: visit, seller_id: f.control.userId,
    total: 26, subtotal: 26, discount_total: 0, status: 'capturada' });
  await f.seed('sale_item', 'saleItems', 'sale_items', { id: item, sale_id: sale, product_id: product,
    quantity: 2, unit_price: 13, subtotal: 26, discount_amount: 0 });
  let calls = 0;
  f.control.rpc = async (name, args) => {
    calls++;
    if (calls === 1) {
      const changed = { ...(await f.db.saleItems.get(item)), quantity: 3, subtotal: 39 };
      await f.db.saleItems.put(changed);
      await f.load('@/lib/offline/sync-engine').enqueueOfflineOperation({ localId: item, entityName: 'sale_item',
        tableName: 'sale_items', operation: 'upsert', payload: changed });
    }
    if (calls > 1) return { data: null, error: { code: '23514', message: 'New header not ready' } };
    return { data: { id: sale, updated_at: '2026-10-15T01:00:00Z',
      item_ids: [{ id: item, product_id: product, updated_at: '2026-10-15T01:00:00Z' }] }, error: null };
  };
  await f.processor.processSyncQueue();
  assert.equal((await f.db.saleItems.get(item)).quantity, 3, 'in-flight edit is not overwritten by older receipt');
  assert.notEqual((await f.db.syncQueue.get(2)).status, 'synced', 'older packet does not acknowledge new item revision');
}

async function immutableChange() {
  const f = fixture({ guardedVisits: true });
  const header = randomUUID(), item = randomUUID(), visit = randomUUID();
  await f.seed('change', 'changes', 'change_headers', { id: header, visit_id: visit,
    store_id: randomUUID(), seller_id: f.control.userId, change_type: 'CAMBIO' });
  await f.seed('change_item', 'changeItems', 'change_items', { id: item, change_id: header,
    product_id: randomUUID(), quantity: 2, direction: 'received' });
  await f.processor.processSyncQueue();
  assert.ok((await f.db.syncQueue.toArray()).every(row => row.status === 'synced'));
  await f.db.changeItems.update(item, { quantity: 99 });
  await f.load('@/lib/offline/sync-engine').enqueueOfflineOperation({ localId: item, entityName: 'change_item',
    tableName: 'change_items', operation: 'update', payload: { ...(await f.db.changeItems.get(item)), quantity: 99 } });
  await f.processor.processSyncQueue();
  assert.equal(f.remote.get('change_items:' + item).quantity, 2, 'a stale change cannot rewrite confirmed stock provenance');
  assert.equal((await f.db.syncQueue.get(3)).status, 'error');
}

async function run() {
  for (const mode of ['normal', 'sale-error', 'lost-sale', 'bad-payment']) await paidVisit(mode);
  for (const mode of ['same', 'sale-alias', 'split', 'different-amount', 'different-sale', 'different-owner', 'deleted', 'pending', 'overpaid']) {
    const db = makeDb(); await db.delete(); await db.open();
    try { await confirmedAliases(mode, db); } finally { await db.delete(); }
  }
  await latestItemIntent();
  await immutableProof();
  await guardedVisitFailure();
  await inFlightItem();
  await immutableChange();
  console.log('PASS: complete business dependencies, same-click final confirmation, failure/lost-response recovery, immutable proof and nine confirmed-alias scenarios with native IndexedDB, repeated download and restart.');
}
run().catch(error => { console.error(error); process.exitCode = 1; });
