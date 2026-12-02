const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { fixture } = require('./test-sync-recovery.cjs');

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
    assert.ok(['create_sale_with_items', 'update_sale_with_items'].includes(name));
    if (fail && mode === 'sale-error') return { data: null, error: { code: '23514', message: 'Invalid sale detail' } };
    f.remote.set('sales:' + sale, { ...args.p_sale, updated_at: version });
    f.remote.set('sale_items:' + item, { ...args.p_items[0], updated_at: version });
    if (fail) { fail = false; throw new Error('Network response lost'); }
    return { data: { id: sale, updated_at: version, item_ids: [{ id: item, product_id: product, updated_at: version }] }, error: null };
  };
  await f.processor.processSyncQueue();
  if (mode === 'sale-error' || mode === 'lost-sale') {
    assert.equal(f.remote.get('visits:' + visit).status, 'en_curso', 'partial upload is not a completed visit');
    assert.equal(f.remote.has('payments:' + payment), false, 'payment does not bypass failed/unacknowledged sale');
    assert.equal(f.remote.has('movements:' + movement), false, 'inventory does not bypass failed/unacknowledged sale');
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
  await latestItemIntent();
  await immutableProof();
  await guardedVisitFailure();
  await inFlightItem();
  await immutableChange();
  console.log('PASS: complete business dependencies, same-click final confirmation, failure/lost-response recovery, current item acknowledgements and immutable proof.');
}
run().catch(error => { console.error(error); process.exitCode = 1; });
