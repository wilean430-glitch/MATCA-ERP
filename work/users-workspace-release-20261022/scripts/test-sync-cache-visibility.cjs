require('fake-indexeddb/auto');
const assert = require('node:assert/strict');
const test = require('node:test');
const { fixture } = require('./test-sync-recovery.cjs');
const { makeDb } = require('./test-sync-durability.cjs');

async function setup(run) {
  const db = makeDb(); await db.delete(); await db.open();
  const offlineQuery = new Proxy({}, { get: (_, key) => key === 'then'
    ? (resolve, reject) => Promise.resolve({ data: null, error: { message: 'Offline test' } }).then(resolve, reject)
    : () => offlineQuery });
  const f = fixture({ realDb: db, online: false, moduleOverrides: {
    '@/lib/supabase/client': { supabase: { from: () => offlineQuery } },
  } });
  const user = f.control.userId;
  const row = (id, extra = {}) => ({ id, local_id: id, remote_id: id, sync_status: 'synced',
    sync_source_user_id: user, sync_source_scope: 'team:0;planning:0', ...extra });
  try { await run({ ...f, user, row }); } finally { await db.delete(); }
}

test('inventory tombstones cannot win priority, display stock or authorize a debit; raw audit and pending rows survive', () => setup(async f => {
  const inventory = f.load('@/lib/offline/localInventoryRepository');
  const retired = f.row('retired', { seller_id: f.user, product_id: 'p', quantity: 100, received_load_inventory: true, sync_unavailable_at: '2026-10-15T00:00:00Z' });
  const pending = f.row('pending', { seller_id: f.user, product_id: 'p', quantity: 2, sync_status: 'pending' });
  await f.db.inventory.bulkPut([retired, pending]);
  assert.deepEqual((await inventory.getSellerInventoryRows(f.user)).map(row => row.local_id), ['pending']);
  assert.equal((await inventory.getLocalInventoryForSeller(f.user, null, false))[0].quantity, 2);
  await assert.rejects(inventory.adjustLocalInventory('p', f.user, -3), /insuficiente/);
  assert.deepEqual(await f.db.inventory.get('retired'), retired);
  assert.deepEqual(await f.db.inventory.get('pending'), pending);
  assert.equal(await f.db.syncQueue.count(), 0);
  const onlyRetired = f.row('only-retired', { seller_id: f.user, product_id: 'other', quantity: 20, sync_unavailable_at: '2026-10-15T00:00:00Z' });
  await f.db.inventory.put(onlyRetired);
  await assert.rejects(inventory.adjustLocalInventory('other', f.user, -1), /insuficiente/);
  assert.deepEqual(await f.db.inventory.get('only-retired'), onlyRetired);
}));

test('normal cache getters hide marker-only tombstones and preserve pending rows without mutating audit', () => setup(async f => {
  const modules = {};
  const call = (name, method, ...args) => () => (modules[name] ??= f.load('@/lib/offline/' + name))[method](...args);
  const cases = [
    ['products', call('localInventoryRepository', 'getCachedProducts')],
    ['prospects', call('localProspectRepository', 'getCachedProspects')],
    ['prospectFollowups', call('localProspectRepository', 'getCachedProspectFollowups')],
    ['prospectFollowups', call('localProspectRepository', 'getCachedFollowupsByProspectId', 'prospect')],
    ['routeAssignments', call('localRouteRepository', 'getCachedRouteAssignment', f.user)],
    ['routeAssignments', call('localRouteRepository', 'getCachedRouteAssignmentForRoute', f.user, 'route')],
    ['routeExecutions', call('localRouteRepository', 'getCachedActiveRouteExecution', f.user, 'route')],
    ['routeExecutions', call('localRouteRepository', 'getCachedRouteExecution', f.user, 'route')],
    ['routeExecutions', call('localRouteRepository', 'getCachedRouteExecutionForAssignment', f.user, 'assignment')],
    ['routeLoads', call('localRouteLoadRepository', 'getCachedRouteLoadsBySeller', f.user)],
    ['routeLoadItems', call('localRouteLoadRepository', 'getCachedRouteLoadItems', 'load')],
    ['sales', call('localSalesRepository', 'getCachedSales', 'store')],
    ['saleItems', call('localSalesRepository', 'getCachedSaleItems')],
    ['payments', call('localSalesRepository', 'getCachedPayments', 'store')],
    ['changes', call('localChangesRepository', 'getCachedChanges', 'store')],
    ['changeItems', call('localChangesRepository', 'getCachedChangeItems')],
    ['visits', call('localRouteRepository', 'getCachedRouteVisits', 'route', f.user)],
    ['visits', call('localVisitRepository', 'getCachedVisits', 'route', f.user)],
    ['visits', call('localVisitRepository', 'getCachedStoreVisitsForSeller', 'store', f.user)],
    ['visits', call('localVisitRepository', 'getCachedOpenVisit', 'store', f.user)],
    ['sellerJourneys', call('localJourneyRepository', 'getSellerJourneys', f.user)],
    ['routeReceptions', call('localRouteReceptionRepository', 'getLocalRouteReceptionByClosure', 'closure')],
    ['routeReceptions', call('localRouteReceptionRepository', 'getLocalRouteReceptionsBySupervisor', f.user)],
    ['routeReceptionItems', call('localRouteReceptionRepository', 'getLocalRouteReceptionItems', 'reception')],
  ];
  const before = new Map();
  for (const name of new Set(cases.map(([name]) => name).concat('stores'))) {
    const common = { name: 'Product', user_id: f.user, seller_id: f.user, supervisor_id: f.user,
      route_id: 'route', route_assignment_id: 'assignment', store_id: 'store', prospect_id: 'prospect',
      seller_load_id: 'load', route_closure_id: 'closure', route_reception_id: 'reception',
      due_at: '2026-10-15', started_at: '2026-10-15T00:00:00Z',
      status: name === 'visits' ? 'en_curso' : 'active', is_active: true, active: true };
    const rows = [f.row(name + '-0-retired', { ...common, sync_unavailable_at: '2026-10-15T00:00:00Z' }),
      f.row(name + '-1-pending', { ...common, sync_status: 'error' })];
    await f.db.table(name).bulkPut(rows); before.set(name, await f.db.table(name).toArray());
  }
  for (const [name, read] of cases) {
    const result = await read();
    const rows = Array.isArray(result) ? result : [result];
    assert.equal(rows.length, 1, name);
    assert.equal(rows[0]?.id, name + '-1-pending', name);
  }
  assert.equal(await modules.localRouteRepository.getCachedStore('stores-0-retired'), undefined);
  assert.equal((await modules.localRouteRepository.getCachedStore('stores-1-pending')).sync_status, 'error');
  assert.equal(await modules.localProspectRepository.getCachedProspectById('prospects-0-retired'), undefined);
  assert.equal(await modules.localRouteReceptionRepository.getLocalRouteReception('routeReceptions-0-retired'), undefined);
  for (const [name, rows] of before) assert.deepEqual(await f.db.table(name).toArray(), rows, name + ' retains audit');
  assert.equal(await f.db.syncQueue.count(), 0);
}));

test('operator cache fallbacks and warehouse lists exclude tombstones, retaining pending rows', () => setup(async f => {
  const operators = f.load('@/domain/operators/operatorsApi');
  for (const name of ['operators', 'operatorProducts', 'operatorInventoryStock', 'commercialAgreements', 'settlements', 'userOperatorMemberships', 'warehouseOrders']) {
    const common = { name: 'Operator', active: 1, user_id: f.user, operator_id: 'operator', is_primary: true,
      custodian_operator_id: 'operator', owner_operator_id: 'operator', kind: 'purchase', document: { id: 'document' },
      operators: { id: 'operator', name: 'Operator', active: true } };
    await f.db.table(name).bulkPut([f.row(name + '-retired', { ...common, sync_unavailable_at: '2026-10-15T00:00:00Z' }),
      f.row(name + '-pending', { ...common, sync_status: 'pending' })]);
  }
  const cases = [
    ['operators', () => operators.getOperators()], ['operator_products', () => operators.getOperatorProducts('operator')],
    ['operator_inventory_stock', () => operators.getOperatorInventoryStock('operator')],
    ['commercial_agreements', () => operators.getCommercialAgreements()],
    ['settlements', () => operators.getSettlementsForOperator('operator')],
  ];
  for (const [table, read] of cases) {
    f.control.deniedTable = table;
    const rows = await read(); assert.equal(rows.length, 1, table); assert.equal(rows[0].sync_status, 'pending', table);
  }
  assert.equal((await operators.getOperatorContext(f.user)).memberships.length, 1);
  assert.equal((await operators.getInventoryTransferTargets('source')).length, 1);
  await f.db.authProfiles.put({ user_id: f.user, roles: ['Administrador'], profile: {} });
  assert.deepEqual(await f.load('@/lib/offline/localWarehouseRepository').listWarehouseOrders('purchase'), [{ id: 'document' }]);
}));

test('legacy untagged rows and business deleted flags retain their previous visibility', () => setup(async f => {
  const product = { id: 'legacy', local_id: 'legacy', name: 'Legacy', sync_status: 'synced', deleted_at: '2020-01-01', is_active: false };
  await f.db.products.put(product);
  const inventory = f.load('@/lib/offline/localInventoryRepository');
  assert.deepEqual(await inventory.getCachedProducts(), [product]);
  assert.deepEqual(await f.db.products.get('legacy'), product, 'getter preserves legacy audit fields');
}));

test('planning getter filters retired orders and every child level; retired rows cannot be edited', () => setup(async f => {
  const planning = f.load('@/features/planning/productionPlanningService');
  const tombstone = { sync_unavailable_at: '2026-10-15T00:00:00Z' };
  await f.db.smartProductionOrders.bulkPut([f.row('order', { status: 'pending' }), f.row('retired-order', { status: 'pending', ...tombstone })]);
  await f.db.smartProductionOrderItems.bulkPut([
    f.row('item', { production_order_id: 'order', sync_status: 'pending' }),
    f.row('retired-item', { production_order_id: 'order', ...tombstone }),
  ]);
  await f.db.routeLoadProposals.bulkPut([
    f.row('proposal', { production_order_id: 'order', sync_status: 'pending' }),
    f.row('retired-proposal', { production_order_id: 'order', ...tombstone }),
  ]);
  await f.db.routeLoadProposalItems.bulkPut([
    f.row('proposal-item', { proposal_id: 'proposal', sync_status: 'pending' }),
    f.row('retired-proposal-item', { proposal_id: 'proposal', ...tombstone }),
  ]);
  const tables = ['smartProductionOrders', 'smartProductionOrderItems', 'routeLoadProposals', 'routeLoadProposalItems'];
  const before = await Promise.all(tables.map(name => f.db.table(name).toArray()));
  const orders = await planning.listSmartProductionOrders();
  assert.equal(orders.length, 1); assert.equal(orders[0].id, 'order');
  assert.deepEqual(orders[0].items.map(row => row.id), ['item']);
  assert.deepEqual(orders[0].loadProposals.map(row => row.id), ['proposal']);
  assert.deepEqual(orders[0].loadProposals[0].items.map(row => row.id), ['proposal-item']);
  assert.equal(await planning.getSmartProductionOrderById('retired-order'), null);
  await assert.rejects(planning.updateSmartProductionItemQuantity({ orderId: 'retired-order', itemId: 'item', producedQuantity: 9 }), /No existe/);
  await assert.rejects(planning.updateSmartProductionItemQuantity({ orderId: 'order', itemId: 'retired-item', producedQuantity: 9 }), /no pertenece/);
  assert.deepEqual(await Promise.all(tables.map(name => f.db.table(name).toArray())), before);
  assert.equal(await f.db.syncQueue.count(), 0);
}));
