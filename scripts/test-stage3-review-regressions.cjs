const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const { fixture } = require('./test-sync-recovery.cjs');

const version = '2026-10-15T05:30:00Z';
const previousVersion = '2026-10-15T05:00:00Z';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function assertNoReplay(f, calls) {
  const before = { calls: calls.length, writes: f.writes.length };
  await f.processor.processSyncQueue();
  await f.processor.processSyncQueue({ retryErrors: true });
  assert.equal(calls.length, before.calls, 'confirmed packets must not be replayed');
  assert.equal(f.writes.length, before.writes, 'confirmed children must not be uploaded again');
  assert.ok((await f.db.syncQueue.toArray()).every(row => row.status === 'synced'),
    JSON.stringify(await f.db.syncQueue.toArray()));
}

async function canceledSale({ zero, existing }) {
  const f = fixture({ guardedVisits: true, atomicSales: true, atomicUpdates: true });
  const visit = randomUUID(), sale = randomUUID(), item = randomUUID();
  const product = randomUUID(), store = randomUUID(), operator = randomUUID();
  const total = zero ? 0 : 26;
  await f.seed('visit', 'visits', 'visits', {
    id: visit, seller_id: f.control.userId, store_id: store, operator_id: operator,
    status: 'cerrada', domain_state: 'FINALIZADA', final_outcome: 'SIN_VENTA',
    no_sale_reason: 'Venta cancelada', departure_at: version, attempts: [],
  });
  await f.seed('sale', 'sales', 'sales', {
    id: sale, seller_id: f.control.userId, store_id: store, visit_id: visit,
    status: 'cancelada', sale_type: 'contado', subtotal: total, discount_total: 0, total,
    ...(existing ? { remote_id: sale, server_updated_at: previousVersion } : {}),
  });
  const audit = { product_id: product, quantity: 2, unit_price: 13, discount_amount: 0, subtotal: 26 };
  await f.seed('sale_item', 'saleItems', 'sale_items', {
    id: item, sale_id: sale, ...audit,
    ...(existing ? { remote_id: item, server_updated_at: previousVersion } : {}),
  });
  if (existing) {
    f.remote.set('sales:' + sale, { id: sale, visit_id: visit, seller_id: f.control.userId,
      store_id: store, status: 'capturada', sale_type: 'contado', subtotal: 26,
      discount_total: 0, total: 26, updated_at: previousVersion });
    f.remote.set('sale_items:' + item, { id: item, sale_id: sale, ...audit, updated_at: previousVersion });
  }

  const calls = [], saleCalls = [], closures = [];
  let rejectSale = true;
  f.control.rpc = async (name, args) => {
    calls.push(name);
    if (name === 'sync_visit') {
      if (args.p_visit.status === 'cerrada') {
        closures.push({ packet: args.p_visit, queue: await f.db.syncQueue.toArray(),
          sale: f.remote.get('sales:' + sale) });
      }
      f.remote.set('visits:' + visit, { ...args.p_visit, updated_at: version });
      return { data: { id: visit, updated_at: version }, error: null };
    }
    saleCalls.push({ name, args });
    if (rejectSale) return { data: null, error: { code: '23514', message: 'Sale acknowledgement unavailable' } };
    f.remote.set('sales:' + sale, { ...args.p_sale, updated_at: version });
    if (zero) {
      if (existing) f.remote.set('sale_items:' + item, {
        ...f.remote.get('sale_items:' + item), deleted_at: version, updated_at: version,
      });
      return { data: { id: sale, updated_at: version, item_ids: [] }, error: null };
    }
    for (const row of args.p_items) f.remote.set('sale_items:' + row.id, { ...row, updated_at: version });
    return { data: { id: sale, updated_at: version,
      item_ids: args.p_items.map(row => ({ id: row.id, product_id: row.product_id, updated_at: version })) }, error: null };
  };

  await f.processor.processSyncQueue();
  assert.ok(saleCalls.length > 0, 'cancellation must attempt its atomic sale packet');
  assert.equal(closures.length, 0, 'SIN_VENTA must wait for cancellation acknowledgement');
  assert.equal(f.remote.get('visits:' + visit)?.status, 'en_curso');
  assert.ok((await f.db.syncQueue.toArray()).some(row => row.entityName === 'sale' && row.status === 'error'));

  rejectSale = false;
  await f.processor.processSyncQueue({ retryErrors: true });
  for (const { name, args } of saleCalls) {
    assert.equal(name, existing ? 'update_sale_with_items' : 'create_sale_with_items');
    assert.equal(args.p_sale.status, 'cancelada');
    assert.equal(args.p_sale.total, total);
    assert.equal(args.p_items.length, zero ? 0 : 1,
      'only zero-total cancellations omit retained audit items from the active packet');
    if (!zero) {
      for (const [key, value] of Object.entries(audit)) assert.equal(args.p_items[0][key], value);
    }
    if (existing) assert.equal(args.p_expected_version, previousVersion);
  }
  assert.equal(closures.length, 1, JSON.stringify(await f.db.syncQueue.toArray()));
  assert.equal(closures[0].packet.final_outcome, 'SIN_VENTA');
  assert.equal(closures[0].sale.status, 'cancelada', 'canceled header must not be counted as active finance');
  assert.ok(closures[0].queue.filter(row => ['sale', 'sale_item'].includes(row.entityName))
    .every(row => row.status === 'synced'), 'closure follows acknowledgement of the header and retained-item queue');
  assert.equal((await f.db.sales.get(sale)).status, 'cancelada');
  const retained = await f.db.saleItems.get(item);
  assert.ok(retained, 'cancellation must retain the local audit item');
  for (const [key, value] of Object.entries(audit)) assert.equal(retained[key], value, 'audit field ' + key);
  assert.equal(retained.sync_status, 'synced', 'retained audit items must not be automatically requeued');
  if (zero && !existing) assert.equal(f.remote.has('sale_items:' + item), false,
    'empty acknowledgement must not invent a remote audit item');
  assert.equal(f.remote.get('visits:' + visit).status, 'cerrada');
  assert.equal(f.writes.length, 0, 'cancellation uses atomic RPCs exclusively');
  await assertNoReplay(f, calls);
}

test('new nonzero canceled sale syncs its retained detail before SIN_VENTA', () =>
  canceledSale({ zero: false, existing: false }));
test('unsynced legacy zero cancellation sends an empty packet and retains local audit detail', () =>
  canceledSale({ zero: true, existing: false }));
test('existing legacy zero cancellation acknowledges retained detail without replay', () =>
  canceledSale({ zero: true, existing: true }));

test('completion manifests use acknowledged remote UUIDs for sale and change movements', async () => {
  const f = fixture({ guardedVisits: true, atomicSales: true, atomicUpdates: true });
  const visit = randomUUID(), sale = randomUUID(), item = randomUUID(), change = randomUUID();
  const product = randomUUID(), store = randomUUID(), stableMovement = randomUUID();
  const saleMovement = 'movement_legacy_sale_' + randomUUID();
  const changeMovement = 'movement_legacy_change_' + randomUUID();
  await f.seed('visit', 'visits', 'visits', {
    id: visit, seller_id: f.control.userId, store_id: store, operator_id: randomUUID(),
    status: 'cerrada', domain_state: 'FINALIZADA', final_outcome: 'VENTA_REALIZADA',
    departure_at: version, attempts: [],
  });
  await f.seed('sale', 'sales', 'sales', {
    id: sale, seller_id: f.control.userId, store_id: store, visit_id: visit,
    status: 'capturada', sale_type: 'contado', subtotal: 39, discount_total: 0, total: 39,
    inventory_movement_ids: [saleMovement, stableMovement],
  });
  await f.seed('sale_item', 'saleItems', 'sale_items', {
    id: item, sale_id: sale, product_id: product, quantity: 3, unit_price: 13, discount_amount: 0, subtotal: 39,
  });
  await f.seed('payment', 'payments', 'payments', {
    id: randomUUID(), visit_id: visit, seller_id: f.control.userId, store_id: store,
    status: 'capturado', amount: 39, paid_at: version,
  });
  await f.seed('change', 'changes', 'change_headers', {
    id: change, visit_id: visit, seller_id: f.control.userId, store_id: store, change_type: 'CAMBIO',
    inventory_movement_ids: [changeMovement, stableMovement],
  });
  for (const [id, quantity, reason] of [
    [saleMovement, -2, 'SALIDA_VENTA_VENDEDOR'],
    [stableMovement, -1, 'SALIDA_VENTA_VENDEDOR'],
    [changeMovement, 1, 'ENTRADA_CAMBIO'],
  ]) {
    await f.seed('inventory', 'inventory', 'movements', {
      id, visit_id: visit, seller_id: f.control.userId, store_id: store, product_id: product,
      quantity, reason, created_at: version,
    });
  }
  const calls = [], closures = [];
  let rejectClose = true;
  f.control.rpc = async (name, args) => {
    calls.push(name);
    if (name !== 'sync_visit') {
      assert.equal(name, 'commit_seller_sale_with_items');
      assert.equal(args.p_movements.length,2);
      assert.equal(args.p_movements.reduce((n,m)=>n-Number(m.quantity),0),3);
      for(const m of args.p_movements)f.remote.set('movements:'+m.id,{...m});
      f.remote.set('sales:' + sale, { ...args.p_sale, updated_at: version });
      return { data: { id: sale, updated_at: version,
        item_ids: [{ id: item, product_id: product, updated_at: version }],movement_ids:args.p_movements.map(m=>({id:m.id,created_at:m.created_at})) }, error: null };
    }
    if (args.p_visit.status === 'cerrada') {
      closures.push({ packet: args.p_visit, queue: await f.db.syncQueue.toArray() });
      if (rejectClose) return { data: null, error: { code: 'PT409', message: 'Retry closure' } };
    }
    f.remote.set('visits:' + visit, { ...args.p_visit, updated_at: version });
    return { data: { id: visit, updated_at: version }, error: null };
  };
  await f.processor.processSyncQueue();
  assert.equal(closures.length, 1, JSON.stringify(await f.db.syncQueue.toArray()));
  const movementWrites = f.writes.filter(row => row.table === 'movements');
  assert.equal(movementWrites.length, 1,'only the change uses the legacy standalone path; sale stock is in its atomic packet');
  assert.equal([...f.remote.keys()].filter(key=>key.startsWith('movements:')).length,3,'all three movement identities are confirmed once');
  const acknowledged = (await f.db.syncQueue.toArray()).filter(row => row.entityName === 'inventory');
  const remoteMovementId = row => row.payload.remote_id ?? row.payload.id;
  for (const row of acknowledged) {
    assert.equal(row.status, 'synced');
    assert.match(String(remoteMovementId(row)), uuid, 'manifest identity must come from an acknowledged UUID');
    assert.ok(f.remote.has('movements:' + remoteMovementId(row)));
    if (row.localId !== stableMovement) assert.notEqual(remoteMovementId(row), row.localId);
  }
  const expected = acknowledged.map(remoteMovementId).sort();
  assert.deepEqual([...closures[0].packet.completion_movement_ids].sort(), expected,
    'sale/change aliases resolve to acknowledged UUIDs and duplicate references are removed');
  assert.ok(closures[0].queue.filter(row => row.entityName !== 'visit').every(row => row.status === 'synced'),
    'manifest cannot acknowledge pending movements or finance');
  assert.equal(f.remote.get('visits:' + visit).status, 'en_curso');
  rejectClose = false;
  await f.processor.processSyncQueue({ retryErrors: true });
  assert.equal(closures.length, 2);
  assert.deepEqual([...closures[1].packet.completion_movement_ids].sort(), expected);
  assert.equal(f.writes.filter(row => row.table === 'movements').length, movementWrites.length,
    'retrying closure must reuse confirmed movement UUIDs without inserting again');
  assert.equal(f.remote.get('visits:' + visit).status, 'cerrada');
  await assertNoReplay(f, calls);
});
