require('fake-indexeddb/auto');
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const { randomUUID, createHash } = require('node:crypto');
const Dexie = require('dexie');
const { fixture } = require('./test-sync-recovery.cjs');
const { makeDb } = require('./test-sync-durability.cjs');

const scope = 'team:0;planning:0';
const receivedAt = '2026-10-12T15:00:00Z';
const soldAt = '2026-10-12T17:00:00Z';
const returnedAt = '2026-10-12T20:00:00Z';
const local = (id, values = {}) => ({ id, local_id: id, remote_id: id, sync_status: 'synced', ...values });

async function setup(run, options = {}) {
  const db = makeDb();
  await db.delete(); await db.open();
  const network = () => { throw new Error('Projection attempted network access'); };
  let f;
  f = fixture({ realDb: db, online: options.online ?? false, moduleOverrides: {
    dexie: Dexie,
    '@/lib/supabase/client': { supabase: { from: network, rpc: (...args) => f.control.rpc ? f.control.rpc(...args) : network() } },
  } });
  const context = { userId: f.control.userId, scope, readStartedAt: Date.now() + 1000 };
  const project = f.load('@/lib/offline/syncSnapshotProjection').projectSyncSnapshot;
  const apply = (rows, options = {}) => db.transaction('rw', db.tables, () => project(rows, { ...context, readStartedAt: Date.now() + 1000, ...options }));
  const managed = (id, values = {}) => local(id, { sync_source_user_id: context.userId, sync_source_scope: scope, ...values });
  try { await run({ ...f, context, project, apply, managed }); }
  finally { await db.delete(); }
}

function inventorySnapshot(seller) {
  return {
    products: [{ id: 'product', name: 'Papa Natural', sale_price: 13 }],
    seller_loads: [{ id: 'load', seller_id: seller, normalized_route_id: 'route', route_plan_id: 'plan', received_at: receivedAt }],
    seller_load_items: [{ id: 'load-item', seller_load_id: 'load', product_id: 'product', expected_quantity: 10, received_quantity: 10 }],
    sales: [{ id: 'sale', seller_id: seller, total: 39, sold_at: soldAt }],
    sale_items: [{ id: 'sale-item', sale_id: 'sale', product_id: 'product', quantity: 3 }],
    movements: [{ id: 'sale-movement', seller_id: seller, product_id: 'product', quantity: -3, created_at: soldAt }],
  };
}

test('raw receipt, sale and confirmed return rebuild inventory without networking or double application', () => setup(async f => {
  const rows = inventorySnapshot(f.context.userId);
  await f.apply(rows);
  assert.equal((await f.db.inventory.get('product:' + f.context.userId)).quantity, 7);
  rows.movements.push({ id: 'receive-movement', seller_id: f.context.userId, product_id: 'product', quantity: 10, created_at: receivedAt, notes: 'carga_id=load' });
  await f.apply(rows);
  assert.equal((await f.db.inventory.get('product:' + f.context.userId)).quantity, 7, 'receipt movement and joined received load are one receipt');
  assert.equal((await f.db.routeLoads.get('load')).route_id, 'route');
  assert.equal((await f.db.routeLoads.get('load')).inventory_applied_at, receivedAt);
  const item = await f.db.routeLoadItems.get('load-item');
  assert.equal(item.quantity, 10); assert.equal(item.loaded_quantity, 10); assert.equal(item.planned_quantity, 10);
  await f.apply(rows);
  assert.equal((await f.db.inventory.get('product:' + f.context.userId)).quantity, 7);
  rows.route_closures = [{ id: 'closure', seller_id: f.context.userId }];
  rows.route_closure_items = [{ id: 'closure-item', route_closure_id: 'closure', product_id: 'product', expected_quantity: 7 }];
  rows.route_receptions = [{ id: 'reception', route_closure_id: 'closure', inventory_returned_at: returnedAt, inventory_closed_through_at: returnedAt }];
  rows.route_reception_items = [{ id: 'reception-item', route_reception_id: 'reception', product_id: 'product', received_quantity: 7 }];
  await f.apply(rows);
  assert.equal((await f.db.inventory.get('product:' + f.context.userId)).quantity, 0);
  assert.equal((await f.db.routeClosureItems.get('closure-item')).quantity, 7);
  rows.seller_loads.push({ id: 'next-load', seller_id: f.context.userId, received_at: '2026-10-13T15:00:00Z' });
  rows.seller_load_items.push({ id: 'next-item', seller_load_id: 'next-load', product_id: 'product', received_quantity: 5 });
  await f.apply(rows);
  assert.equal((await f.db.inventory.get('product:' + f.context.userId)).quantity, 5);
  assert.equal(await f.db.syncQueue.count(), 0);
}));

test('pending local receipt and change movement merge once, including remote movement aliases', () => setup(async f => {
  const seller = f.context.userId;
  const rows = inventorySnapshot(seller);
  await f.db.routeLoads.put(local('local-load', { remote_id: 'load', seller_id: seller, received_at: receivedAt, sync_status: 'pending' }));
  await f.db.routeLoadItems.put(local('local-item', { remote_id: 'load-item', seller_load_id: 'local-load', product_id: 'product', received_quantity: 12, sync_status: 'pending' }));
  await f.db.syncQueue.add({ localId: 'local-change', entityName: 'inventory', tableName: 'movements', status: 'error', actorUserId: seller,
    payload: { id: 'local-change', remote_id: 'remote-change', seller_id: seller, product_id: 'product', quantity: -2, created_at: soldAt } });
  const queue = await f.db.syncQueue.toArray();
  await f.apply(rows);
  assert.equal((await f.db.inventory.get('product:' + seller)).quantity, 7, '12 received minus 3 sold minus 2 changed');
  rows.movements.push({ id: 'remote-change', seller_id: seller, product_id: 'product', quantity: -2, created_at: soldAt });
  await f.apply(rows);
  assert.equal((await f.db.inventory.get('product:' + seller)).quantity, 7, 'remote acknowledgement and pending alias are one debit');
  assert.deepEqual(await f.db.syncQueue.toArray(), queue);
  assert.equal((await f.db.routeLoads.get('local-load')).sync_status, 'pending');
  assert.equal((await f.db.routeLoadItems.get('local-item')).received_quantity, 12);
}));

test('nested products/operators/stores deduplicate and preserve authoritative full rows', () => setup(async f => {
  const rows = {
    products: [{ id: 'p', name: 'Full product', sku: 'P' }],
    stores: [{ id: 's', name: 'Full store', store_locations: [{ id: 'gps', latitude: 19, longitude: -99 }] }],
    operators: [{ id: 'o', name: 'Full operator' }],
    user_operator_memberships: [{ id: 'membership', operator_id: 'o', operators: [{ id: 'o', name: 'Nested operator' }] }],
    operator_products: [{ id: 'op', products: [{ id: 'p', name: 'Nested product' }] }],
    operator_inventory_stock: [{ id: 'stock', product_id: 'p', owner_operator_id: 'o', custodian_operator_id: 'o', quantity: 40, products: { id: 'p', name: 'Stock product' } }],
    route_assignments: [{ id: 'a', route_id: 'r', user_id: f.context.userId, is_active: true, routes: [{ id: 'r', name: 'Ruta' }] }],
    route_stores: [{ id: 'stop', route_id: 'r', store_id: 's', sequence: 1, stores: [{ id: 's', name: 'Nested store' }] }],
  };
  await f.apply(rows);
  assert.equal(await f.db.products.count(), 1); assert.equal(await f.db.stores.count(), 1);
  assert.equal((await f.db.products.get('p')).name, 'Full product');
  assert.equal((await f.db.operators.get('o')).name, 'Full operator');
  assert.equal((await f.db.routeStops.get('stop')).stores.store_locations[0].id, 'gps');
  assert.equal((await f.db.routeAssignments.get('a')).routes.id, 'r');
  for (const table of ['products', 'stores', 'operators', 'operatorProducts', 'operatorInventoryStock', 'routeStops']) {
    for (const row of await f.db.table(table).toArray()) {
      assert.equal(row.sync_source_user_id, f.context.userId); assert.equal(row.sync_source_scope, scope);
    }
  }
}));

test('legacy v18 owned routes and children retire on the first authoritative snapshot without losing audit rows', () => setup(async f => {
  await f.db.routeAssignments.put(local('old-assignment', { user_id: f.context.userId, route_id: 'old-route', is_active: true }));
  await f.db.routeStops.put(local('old-stop', { route_id: 'old-route', store_id: 'old-store', is_active: true }));
  await f.db.sales.put(local('old-sale', { seller_id: f.context.userId, total: 13 }));
  await f.db.saleItems.put(local('old-item', { sale_id: 'old-sale', quantity: 1 }));
  await f.db.routeAssignments.put(local('foreign-assignment', { user_id: 'another-user', route_id: 'other-route', is_active: true }));
  await f.db.routeAssignments.put(local('pending-assignment', { user_id: f.context.userId, sync_status: 'pending', is_active: true }));
  await f.apply({});
  for (const [table, id] of [['routeAssignments','old-assignment'],['routeStops','old-stop'],['sales','old-sale'],['saleItems','old-item']]) {
    assert.ok((await f.db.table(table).get(id)).sync_unavailable_at);
  }
  assert.equal((await f.db.sales.get('old-sale')).total, 13);
  assert.equal((await f.db.routeAssignments.get('foreign-assignment')).is_active, true);
  assert.equal((await f.db.routeAssignments.get('pending-assignment')).sync_status, 'pending');
  assert.equal((await f.load('@/lib/offline/localRouteRepository').getCachedRouteStops('old-route')).length, 0);
}));

test('explicit shared catalog snapshot transfers synced cache ownership but never overwrites foreign pending intent', () => setup(async f => {
  await f.db.products.put(f.managed('shared', { sync_source_user_id: 'other-account', sale_price: 10 }));
  await f.db.stores.put(f.managed('shared-store', { sync_source_user_id: 'other-account', name: 'Old' }));
  await f.db.products.put(f.managed('pending-product', { sync_source_user_id: 'other-account', sync_status: 'pending', sale_price: 77 }));
  await f.db.products.put(f.managed('alias-product', { sync_source_user_id: 'other-account', sale_price: 66 }));
  await f.db.syncQueue.add({localId:'alias-product',entityName:'product',tableName:'products',status:'error',actorUserId:'other-account',payload:{id:'alias-product',sale_price:66}});
  await f.apply({products:[{id:'shared',sale_price:20},{id:'pending-product',sale_price:30},{id:'alias-product',sale_price:40}],stores:[{id:'shared-store',name:'Current'}]});
  assert.equal((await f.db.products.get('shared')).sale_price, 20);
  assert.equal((await f.db.products.get('shared')).sync_source_user_id, f.context.userId);
  assert.equal((await f.db.stores.get('shared-store')).name, 'Current');
  assert.equal((await f.db.products.get('pending-product')).sale_price, 77);
  assert.equal((await f.db.products.get('alias-product')).sale_price, 66);
}));

test('catalog takeover excludes foreign financial and planning records', () => setup(async f => {
  for (const table of ['settlements', 'settlementItems', 'smartProductionOrders', 'warehouseOrders']) {
    await f.db.table(table).put(f.managed(table, {sync_source_user_id:'other-account',status:'planned',amount:17}));
  }
  const before = await Promise.all(['settlements','settlementItems','smartProductionOrders','warehouseOrders'].map(name=>f.db.table(name).toArray()));
  await f.apply({settlements:[{id:'settlements',amount:99}],settlement_items:[{id:'settlementItems',amount:99}],
    smart_production_orders:[{id:'smartProductionOrders',status:'completed'}],warehouse_orders:[{id:'warehouseOrders',status:'completed'}]});
  assert.deepEqual(await Promise.all(['settlements','settlementItems','smartProductionOrders','warehouseOrders'].map(name=>f.db.table(name).toArray())),before);
}));

test('pending descendant aliases protect production and sale headers from replacement and retirement', () => setup(async f => {
  await f.db.smartProductionOrders.put(f.managed('order',{status:'planned'}));
  await f.db.routeLoadProposals.put(f.managed('proposal',{production_order_id:'order'}));
  await f.db.routeLoadProposalItems.put(f.managed('proposal-item',{proposal_id:'proposal',quantity:5,sync_status:'pending'}));
  await f.db.sales.put(f.managed('sale',{total:13}));
  await f.db.syncQueue.add({localId:'missing-item',entityName:'sale_item',tableName:'sale_items',status:'pending',payload:{id:'missing-item',sale_id:'sale',quantity:2}});
  await f.apply({smart_production_orders:[{id:'order',status:'completed'}],sales:[{id:'sale',total:99}]});
  assert.equal((await f.db.smartProductionOrders.get('order')).status,'planned');
  assert.equal((await f.db.sales.get('sale')).total,13);
  await f.apply({});
  assert.equal((await f.db.smartProductionOrders.get('order')).sync_unavailable_at,undefined);
  assert.equal((await f.db.sales.get('sale')).sync_unavailable_at,undefined);
}));

test('removed, inactive and reassigned routes retire old stops and can revive them without audit deletion', () => setup(async f => {
  const rows = { route_assignments: [{ id: 'a', route_id: 'r', user_id: f.context.userId, is_active: true }],
    route_stores: [{ id: 'stop', route_id: 'r', store_id: 's', sequence: 1, stores: { id: 's', name: 'Store' } }] };
  await f.apply(rows);
  await f.apply({ ...rows, route_assignments: [] });
  let stop = await f.db.routeStops.get('stop');
  assert.equal(stop.is_active, false); assert.equal(stop.active, false); assert.ok(stop.deleted_at); assert.ok(stop.sync_unavailable_at);
  assert.equal(stop.stores.name, 'Store');
  assert.equal((await f.load('@/lib/offline/localRouteRepository').getCachedRouteStops('r')).length, 0);
  await f.apply(rows);
  stop = await f.db.routeStops.get('stop');
  assert.equal(stop.is_active, true); assert.equal(stop.deleted_at, null); assert.equal(stop.sync_unavailable_at, null);
  assert.equal((await f.load('@/lib/offline/localRouteRepository').getCachedRouteStops('r')).length, 1);
  await f.apply({ ...rows, route_stores: [{ ...rows.route_stores[0], is_active: false }] });
  assert.equal((await f.db.routeStops.get('stop')).is_active, false);
  await f.apply(rows);
  await f.apply({ ...rows, route_stores: [] });
  assert.equal((await f.db.routeStops.get('stop')).is_active, false);
  assert.equal(await f.db.routeStops.count(), 1);
}));

test('same account team scope contracts; foreign rows and pending aliases survive replacement and retirement', () => setup(async f => {
  const team = 'team:1;planning:0';
  await f.apply({ sales: [{ id: 'mine', seller_id: f.context.userId }, { id: 'team', seller_id: 'teammate' }] }, { scope: team });
  const foreign = f.managed('foreign', { sync_source_user_id: 'other-account', total: 17 });
  const pending = f.managed('pending', { sync_status: 'pending', total: 23 });
  const alias = f.managed('legacy', { remote_id: 'remote', total: 31 });
  await f.db.sales.bulkPut([foreign, pending, alias]);
  await f.db.syncQueue.add({ localId: 'queue-alias', tableName: 'sales', entityName: 'sale', status: 'waiting_for_dependency',
    payload: { local_id: 'legacy', id: 'remote', total: 31 } });
  const queue = await f.db.syncQueue.toArray();
  await f.apply({ sales: [{ id: 'mine' }, { id: 'foreign', total: 99 }, { id: 'pending', total: 99 }, { id: 'remote', total: 99 }] });
  assert.equal((await f.db.sales.get('team')).is_active, false);
  assert.equal((await f.db.sales.get('mine')).sync_source_scope, scope);
  assert.deepEqual(await f.db.sales.get('foreign'), foreign);
  assert.deepEqual(await f.db.sales.get('pending'), pending);
  assert.deepEqual(await f.db.sales.get('legacy'), alias);
  await f.apply({});
  assert.deepEqual(await f.db.sales.get('foreign'), foreign);
  assert.deepEqual(await f.db.sales.get('pending'), pending);
  assert.deepEqual(await f.db.sales.get('legacy'), alias);
  assert.deepEqual(await f.db.syncQueue.toArray(), queue);
}));

test('pending protections apply to every mapped business table, not only activity', () => setup(async f => {
  const mapping = {
    products: 'products', stores: 'stores', operators: 'operators', user_operator_memberships: 'userOperatorMemberships',
    operator_products: 'operatorProducts', operator_inventory_stock: 'operatorInventoryStock', commercial_agreements: 'commercialAgreements',
    settlements: 'settlements', settlement_items: 'settlementItems', prospects: 'prospects', prospect_followups: 'prospectFollowups',
    route_assignments: 'routeAssignments', sales: 'sales', sale_items: 'saleItems', payments: 'payments', visits: 'visits',
    seller_journeys: 'sellerJourneys', route_executions: 'routeExecutions', change_headers: 'changes', change_items: 'changeItems',
    seller_loads: 'routeLoads', seller_load_items: 'routeLoadItems', route_closures: 'routeClosures', route_closure_items: 'routeClosureItems',
    route_receptions: 'routeReceptions', route_reception_items: 'routeReceptionItems', prospectist_commission_payments: 'commissionPayments',
    smart_production_orders: 'smartProductionOrders', smart_production_order_items: 'smartProductionOrderItems',
    route_load_proposals: 'routeLoadProposals', route_load_proposal_items: 'routeLoadProposalItems', warehouse_orders: 'warehouseOrders', warehouse_movements: 'warehouseMovements',
  };
  const rows = {};
  const originals = new Map();
  for (const [source, name] of Object.entries(mapping)) {
    const stockFields = name === 'operatorInventoryStock' ? { product_id: 'old', owner_operator_id: 'o', custodian_operator_id: 'o' } : {};
    const value = f.managed(source, { ...stockFields, sync_status: 'error', value: 'local' });
    await f.db.table(name).put(value); originals.set(name, value);
    rows[source] = [{ ...stockFields, id: source, value: 'server' }, { ...stockFields,
      ...(name === 'operatorInventoryStock' ? { product_id: 'new' } : {}), id: source + '-new', value: 'new' }];
  }
  await f.apply(rows);
  for (const [source, name] of Object.entries(mapping)) {
    assert.deepEqual(await f.db.table(name).get(source), originals.get(name), name);
    const projected = await f.db.table(name).get(source + '-new');
    assert.ok(projected, name + ' projects full source');
    assert.equal(projected.value, 'new', name);
  }
  await f.apply({});
  for (const [source, name] of Object.entries(mapping)) assert.deepEqual(await f.db.table(name).get(source), originals.get(name), name);
}));

test('readStartedAt and pending operator movements protect optimistic stock, including composite aliases', () => setup(async f => {
  const stock = f.managed('p:o:o', { id: undefined, remote_id: undefined, product_id: 'p', owner_operator_id: 'o', custodian_operator_id: 'o', quantity: 17, updated_offline_at: new Date().toISOString() });
  await f.db.operatorInventoryStock.put(stock);
  const rows = { operator_inventory_stock: [{ id: 'stock', product_id: 'p', owner_operator_id: 'o', custodian_operator_id: 'o', quantity: 10 }] };
  await f.apply(rows, { readStartedAt: Date.now() - 1000 });
  assert.deepEqual(await f.db.operatorInventoryStock.get(stock.local_id), stock);
  await f.db.operatorInventoryMovements.put(local('movement', { product_id: 'p', owner_operator_id: 'o', custodian_operator_id: 'o', sync_status: 'pending' }));
  await f.apply(rows);
  assert.deepEqual(await f.db.operatorInventoryStock.get(stock.local_id), stock);
  assert.equal(await f.db.operatorInventoryStock.count(), 1);
  await f.apply({});
  assert.deepEqual(await f.db.operatorInventoryStock.get(stock.local_id), stock, 'missing remote stock cannot retire optimistic movement stock');
}));

test('zero-change cycles project the current Mexico date rather than stale operational stops', () => setup(async f => {
  // Each simulated pull must get a fresh read boundary, even with an old fixture context.
  f.context.readStartedAt = 0;
  let current = '2026-10-13T05:59:00Z'; // Mexico: Monday, October 12.
  class Clock extends Date { constructor(...args) { super(...(args.length ? args : [current])); } }
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync('src/lib/offline/syncSnapshotProjection.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { exports: module.exports, require: name => name === 'dexie' ? Dexie : f.load(name), Date: Clock, Intl });
  const rows = { route_assignments: [{ id: 'a', route_id: 'r', is_active: true }], route_stores: [{ id: 'stop', route_id: 'r', store_id: 's',
    stores: { id: 's', name: 'Quincenal', visit_frequency: 'Quincenal', visit_cycle_start_date: '2026-10-12' } }] };
  const apply = () => f.db.transaction('rw', f.db.tables, () => module.exports.projectSyncSnapshot(rows, { ...f.context, readStartedAt: Date.now() + 1000 }));
  await apply(); assert.equal((await f.db.routeStops.get('stop')).is_active, undefined);
  current = '2026-10-19T05:59:00Z'; // Still Sunday in Mexico: same visit week.
  await apply(); assert.notEqual((await f.db.routeStops.get('stop')).is_active, false);
  current = '2026-10-19T06:01:00Z'; // Monday in Mexico: off week.
  await apply(); assert.equal((await f.db.routeStops.get('stop')).is_active, false);
  current = '2026-10-26T06:01:00Z';
  await apply(); assert.equal((await f.db.routeStops.get('stop')).is_active, true);
}));

test('failed projection rolls back the entire caller transaction, including sources, cursor and retirements', () => setup(async f => {
  const old = f.managed('old', { name: 'Audit' });
  await f.db.products.put(old);
  const fail = () => { throw new Error('Injected inventory persistence failure'); };
  f.db.inventory.hook('creating', fail);
  try {
    await assert.rejects(f.db.transaction('rw', f.db.tables, async () => {
      await f.db.syncSourceRows.put({ key: 'source', userId: f.context.userId, scope, table: 'products', recordId: 'product', hash: 'hash', available: true, row: { id: 'product' } });
      await f.db.syncPullState.put({ key: 'cursor', userId: f.context.userId, scope, cursor: 'next' });
      await f.project(inventorySnapshot(f.context.userId), f.context);
    }), /Injected inventory persistence failure/);
  } finally { f.db.inventory.hook('creating').unsubscribe(fail); }
  assert.deepEqual(await f.db.products.toArray(), [old]);
  assert.equal(await f.db.routeLoads.count(), 0); assert.equal(await f.db.sales.count(), 0);
  assert.equal(await f.db.syncSourceRows.count(), 0); assert.equal(await f.db.syncPullState.count(), 0);
  await assert.rejects(f.db.transaction('rw', f.db.tables, async () => {
    await f.project(inventorySnapshot(f.context.userId), f.context);
    assert.equal((await f.db.products.get('old')).is_active, false, 'retirement was applied inside the transaction');
    throw new Error('Caller failed after projection');
  }), /Caller failed after projection/);
  assert.deepEqual(await f.db.products.toArray(), [old], 'completed projection and retirement still belong to caller transaction');
  await assert.rejects(f.project({}, f.context), /all-table RW transaction/);
}));

test('zero received quantities and missing received quantities never become planned inventory', () => setup(async f => {
  const rows = inventorySnapshot(f.context.userId);
  rows.movements = [];
  rows.seller_load_items[0].received_quantity = 0;
  await f.apply(rows);
  assert.equal(await f.db.inventory.count(), 0);
  delete rows.seller_load_items[0].received_quantity;
  await f.apply(rows);
  assert.equal(await f.db.inventory.count(), 0);
}));

test('pending and foreign inventory plus protected execution siblings cannot be overwritten', () => setup(async f => {
  const rows = inventorySnapshot(f.context.userId);
  const inventory = f.managed('product:' + f.context.userId, { product_id: 'product', seller_id: f.context.userId, quantity: 6, sync_status: 'pending' });
  await f.db.inventory.put(inventory);
  const sibling = f.managed('sibling', { seller_id: f.context.userId, route_id: 'r', status: 'active', started_at: soldAt, sync_source_user_id: 'foreign' });
  await f.db.routeExecutions.put(sibling);
  rows.route_executions = [{ id: 'complete', seller_id: f.context.userId, route_id: 'r', status: 'completed', started_at: receivedAt, completed_at: returnedAt }];
  await f.apply(rows);
  assert.deepEqual(await f.db.inventory.get(inventory.local_id), inventory);
  assert.deepEqual(await f.db.routeExecutions.get('sibling'), sibling);
  const foreignInventory = { ...inventory, sync_status: 'synced', sync_source_user_id: 'foreign' };
  await f.db.inventory.put(foreignInventory);
  await f.apply(rows); await f.apply({});
  assert.deepEqual(await f.db.inventory.get(inventory.local_id), foreignInventory);
}));

test('actual incremental pull projects complete raw sources, quiet cycles and archived removals atomically', () => setup(async f => {
  const ids = Object.fromEntries(['product', 'load', 'load-item', 'sale', 'sale-item', 'sale-movement', 'route', 'plan'].map(value => [value, randomUUID()]));
  const rows = JSON.parse(JSON.stringify(inventorySnapshot(f.context.userId)), (_, value) => ids[value] ?? value);
  const server = new Map();
  for (const [table, values] of Object.entries(rows)) for (const row of values) server.set(table + ':' + row.id,
    { table, id: row.id, row, hash: createHash('md5').update(JSON.stringify(row)).digest('hex') });
  let requests = 0;
  f.control.rpc = async (name, args) => {
    assert.equal(name, 'pull_sync_delta'); requests++;
    const known = new Map(args.p_known.map(row => [row.table + ':' + row.id, row.hash]));
    return { error: null, data: { protocol: 1, complete: true,
      scope: { userId: f.context.userId, includeTeam: false, includePlanning: false }, snapshotAt: new Date().toISOString(), totalRows: server.size,
      changes: [...server].filter(([key, value]) => known.get(key) !== value.hash).map(([, row]) => row),
      removed: args.p_known.filter(row => !server.has(row.table + ':' + row.id)).map(({ table, id }) => ({ table, id })),
    } };
  };
  const pull = f.load('@/lib/offline/incrementalPull').pullSharedSnapshot;
  await pull(f.context.userId);
  const key = ids.product + ':' + f.context.userId;
  assert.equal((await f.db.inventory.get(key)).quantity, 7);
  assert.equal((await pull(f.context.userId)).changed, 0);
  assert.equal((await f.db.inventory.get(key)).quantity, 7);
  const count = server.size; server.clear();
  assert.equal((await pull(f.context.userId)).removed, count);
  assert.equal((await f.db.inventory.get(key)).is_active, false);
  assert.equal((await f.db.products.get(ids.product)).is_active, false);
  assert.equal(await f.db.syncSourceRows.count(), count);
  assert.ok((await f.db.syncSourceRows.toArray()).every(row => row.available === false && row.row.id));
  assert.equal(requests, 3, 'projection does not issue extra network requests');
}, { online: true }));

test('projection preserves source archives and never hard deletes duplicate operator stock audit rows', () => setup(async f => {
  const values = { product_id: 'p', owner_operator_id: 'o', custodian_operator_id: 'o', quantity: 8 };
  await f.db.operatorInventoryStock.bulkPut([f.managed('stock', values), f.managed('p:o:o', { ...values, remote_id: 'stock' })]);
  await f.db.syncSourceRows.put({ key: 'removed', userId: f.context.userId, scope, table: 'products', recordId: 'removed', hash: 'old', available: false, row: { id: 'removed', name: 'Archived' } });
  const archive = await f.db.syncSourceRows.toArray();
  const denyDelete = () => { throw new Error('Business audit deletion'); };
  for (const table of f.db.tables) table.hook('deleting', denyDelete);
  try { await f.apply({ operator_inventory_stock: [{ id: 'stock', ...values, quantity: 9 }] }); }
  finally { for (const table of f.db.tables) table.hook('deleting').unsubscribe(denyDelete); }
  assert.equal(await f.db.operatorInventoryStock.count(), 2);
  assert.equal((await f.db.operatorInventoryStock.get('stock')).quantity, 9);
  assert.deepEqual(await f.db.syncSourceRows.toArray(), archive);
}));
