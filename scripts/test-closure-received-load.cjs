const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const { randomUUID } = require('node:crypto');
const { fixture } = require('./test-sync-recovery.cjs');
require('fake-indexeddb/auto');
const { makeDb } = require('./test-sync-durability.cjs');
let db;
async function run() {
  db = makeDb(); await db.delete(); await db.open();
  const f = fixture({ realDb: db });
  const closure = randomUUID(), execution = randomUUID(), load = randomUUID(), product = randomUUID();
  const route = randomUUID(), journey = randomUUID(), visit = randomUUID(), sale = randomUUID();
  const row = data => ({ ...data, local_id: data.id, sync_status: 'synced' });
  await f.db.sellerJourneys.put(row({ id: journey, seller_id: f.control.userId, operator_id: 'operator',
    started_at: '2026-10-12T20:44:11Z', finished_at: '2026-10-12T21:33:41Z', status: 'completed' }));
  await f.db.routeClosures.put(row({ id: closure, route_id: route, seller_id: f.control.userId, operator_id: 'operator',
    seller_load_id: load, journey_id: journey, route_execution_id: execution, closed_at: '2026-10-12T21:33:41Z', total_collected: 91 }));
  await f.db.routeExecutions.put(row({ id: execution, route_id: route, seller_id: f.control.userId, operator_id: 'operator',
    started_at: '2026-10-12T21:20:00Z', completed_at: '2026-10-12T21:33:41Z', status: 'completed' }));
  await f.db.routeLoads.put(row({ id: load, seller_id: f.control.userId, operator_id: 'operator',
    received_at: '2026-10-12T21:06:02Z', status: 'recibida_conforme' }));
  await f.db.routeLoadItems.put(row({ id: randomUUID(), seller_load_id: load, product_id: product,
    expected_quantity: 10, received_quantity: 10, current_quantity: 10 }));
  await f.db.routeClosureItems.put(row({ id: randomUUID(), route_closure_id: closure, product_id: product, expected_quantity: 3 }));
  await f.db.products.put(row({ id: product, name: 'Papa Natural 50g', sale_price: 13 }));
  await f.db.visits.put(row({ id: visit, route_id: route, seller_id: f.control.userId, status: 'cerrada', arrival_at: '2026-10-12T21:29:00Z' }));
  await f.db.sales.put(row({ id: sale, visit_id: visit, seller_id: f.control.userId, total: 91, sale_type: 'contado',
    seller_flow_remission_printed_at: '2026-10-12T21:30:34Z', seller_flow_receipt_printed_at: '2026-10-12T21:31:25Z' }));
  await f.db.saleItems.put(row({ id: randomUUID(), sale_id: sale, product_id: product, quantity: 7 }));
  await f.db.payments.put(row({ id: randomUUID(), visit_id: visit, seller_id: f.control.userId, amount: 91 }));
  const serverLoad = { id: load, seller_id: f.control.userId, operator_id: 'operator', received_at: '2026-10-12T21:06:02Z', status: 'recibida_conforme' };
  const serverLoadItem = { id: randomUUID(), seller_load_id: load, product_id: product, expected_quantity: 10, received_quantity: 10, current_quantity: 10 };
  await f.db.routeLoads.clear(); await f.db.routeLoadItems.clear();
  f.remote.set('seller_loads:' + load, serverLoad);
  f.remote.set('seller_load_items:' + serverLoadItem.id, serverLoadItem);
  await f.load('@/lib/offline/sharedCommercialData').refreshSharedSellerActivity([f.control.userId]);
  assert.equal((await f.db.routeLoadItems.toArray())[0].received_quantity, 10, 'administrator activity download includes complete seller load details');
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync('src/domain/routes/routeClosure.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mocks = {
    '@/domain/routes/routeExecution': { getRouteStopsOfflineFirst: async () => [], getRouteVisitsOfflineFirst: async () => [] },
    '@/lib/offline/localInventoryRepository': { getLocalInventoryForSeller: async () => [{ product_id: product, quantity: 3 }] },
    '@/lib/offline/syncProcessor': { processSyncQueue: async () => {} },
  };
  mocks['@/domain/routes/liquidationPreflight'] = require('./liquidation-office-fixture.cjs').officeFixture(f, () => module.exports);
  vm.runInNewContext(code, { exports: module.exports, require: name => mocks[name] ?? f.load(name), console, Date, Map, Set });
  const candidate = (await module.exports.getDailyClosureCandidatesForSupervisor()).find(c => c.closureId === closure);
  assert.equal(candidate.merchandise.loadDelivered[0].quantity, 10, 'received database field is the actual delivered load');
  assert.equal(candidate.merchandise.expectedFinalStock[0].quantity, 3);
  assert.equal(candidate.merchandise.finalStock[0].quantity, 3, 'server-shaped closure detail has expected_quantity, no legacy alias');
  assert.equal(candidate.money.expectedCash, 91);
  assert.equal(candidate.differences.length, 0, '10 delivered = 7 sold + 3 returned; $91 collected with printed documents');
  const receipt = { route_closure_id: closure, supervisor_id: f.control.userId, supervisor_roles: ['Administrador'],
    cash_expected: 91, cash_received: 91, notes: '', items: [{ product_id: product, expected_quantity: 3, received_quantity: 3 }] };
  const loadItem = (await f.db.routeLoadItems.toArray())[0];
  await f.db.routeLoadItems.update(loadItem.local_id, { received_quantity: 0 });
  const zeroLoad = (await module.exports.getDailyClosureCandidatesForSupervisor()).find(c => c.closureId === closure);
  assert.equal(zeroLoad.merchandise.loadDelivered[0].quantity, 0, 'explicit zero received cannot fall back to ten planned');
  await f.db.routeLoadItems.update(loadItem.local_id, { received_quantity: 10 });
  const closureItem = (await f.db.routeClosureItems.toArray())[0];
  const inventoryContract = f.load('@/lib/offline/localLiquidationInventory');
  await f.db.routeClosureItems.update(closureItem.local_id, {expected_quantity:undefined,quantity:3});
  assert.equal((await inventoryContract.getLocalLiquidationInventory(await f.db.routeClosures.get(closure)))[0].quantity,3,
    'a freshly submitted offline closure uses its durable quantity alias before the server download');
  await f.db.routeClosureItems.update(closureItem.local_id, {expected_quantity:0});
  await assert.rejects(inventoryContract.getLocalLiquidationInventory(await f.db.routeClosures.get(closure)),/no valida/,
    'conflicting aliases cannot replace an explicit expected zero');
  await f.db.routeClosureItems.update(closureItem.local_id, {quantity:undefined});
  await f.db.routeClosureItems.update(closureItem.local_id, { expected_quantity: 2 });
  await assert.rejects(module.exports.closeDailyClosure({ closureId: closure, supervisorId: f.control.userId, supervisorName: 'QA', receivedCash: 91 }, receipt), /esperado cambio/, 'stale expected inventory cannot be hidden by a justification');
  await f.db.routeClosureItems.update(closureItem.local_id, { expected_quantity: 3 });
  const shortReceipt = {...receipt,items:[{...receipt.items[0],received_quantity:2}]};
  await assert.rejects(module.exports.closeDailyClosure({ closureId: closure, supervisorId: f.control.userId, supervisorName: 'QA', receivedCash: 91 }, shortReceipt), /justificacion/, 'actual physical shortage is blocked even when stored inventory says three');
  await assert.rejects(module.exports.closeDailyClosure({ closureId: closure, supervisorId: f.control.userId, supervisorName: 'QA', receivedCash: 91 }, {...receipt,items:[]}), /Faltan productos/);
  await assert.rejects(module.exports.closeDailyClosure({ closureId: closure, supervisorId: f.control.userId, supervisorName: 'QA', receivedCash: 90 }), /justificacion/, 'a real cash shortage must remain blocked');
  await f.db.sales.update(sale, { seller_flow_remission_printed_at: null, seller_flow_receipt_printed_at: null });
  const withDocumentsPending = (await module.exports.getDailyClosureCandidatesForSupervisor()).find(c => c.closureId === closure);
  assert.equal(withDocumentsPending.differences.filter(d => d.type === 'documents').length, 2);
  assert.equal(withDocumentsPending.status, 'ready_to_close', 'document warnings alone do not invent a physical or money difference');
  receipt.notes = 'Dinero e inventario completos; documentos pendientes de revision.';
  const closeInput = { closureId: closure, supervisorId: f.control.userId, supervisorName: 'QA', receivedCash: 91,
    justification: { reason: 'Documentos pendientes', observations: receipt.notes } };
  receipt.items[0].received_quantity = 2;
  // A stalled network (including background sync) must not block a local close.
  const unrelatedClosure = randomUUID();
  await f.db.routeClosures.put(row({ id: unrelatedClosure, route_id: randomUUID(), seller_id: f.control.userId, status: 'closed' }));
  const never = () => new Promise(() => {});
  let stopReads = 0;
  mocks['@/domain/routes/routeExecution'].getRouteStopsOfflineFirst = async (id, _date, localOnly) => {
    assert.equal(id, route, 'closing one journey cannot calculate other historical closures');
    if (!localOnly) return never();
    stopReads++; return [];
  };
  mocks['@/domain/routes/routeExecution'].getRouteVisitsOfflineFirst = async (_route, _seller, localOnly) => localOnly ? [] : never();
  mocks['@/lib/offline/localInventoryRepository'].getLocalInventoryForSeller = async (_seller, _operator, reconcile) => reconcile ? never() : [{ product_id: product, quantity: 3 }];
  mocks['@/lib/offline/syncProcessor'].processSyncQueue = never;
  let deadline;
  const result = await Promise.race([
    module.exports.closeDailyClosure(closeInput, receipt),
    new Promise((_, reject) => { deadline = setTimeout(() => reject(new Error('Close waited on stalled network')), 1500); }),
  ]).finally(() => clearTimeout(deadline));
  assert.equal(stopReads, 2, 'one local read plus simulated office estimate; no full recalculation after the commit');
  assert.equal(result.status, 'closed');
  assert.equal(result.syncStatus, 'pending', 'local success is not server confirmation');
  assert.equal(result.merchandise.finalStock[0].quantity, 2);
  assert.equal(result.justification.quantityDifference, 1);
  assert.equal(result.totals.inventoryDifferenceUnits, 1);
  const snapshot = (await f.db.routeClosures.get(closure)).daily_closure_snapshot;
  assert.equal(snapshot.merchandise.finalStock[0].quantity, 2, 'snapshot uses actual physical count, not cached expected stock');
  assert.equal(snapshot.merchandise.differences[0].quantityDifference, -1);
  assert.equal(snapshot.differences.find(row => row.type === 'inventory').quantityDifference, -1);
  assert.equal(snapshot.justification.quantityDifference, 1);
  assert.equal((await f.db.routeClosures.get(closure)).daily_closure_status, 'closed', 'document differences can close with the supervisor justification');
  assert.equal(result.justification.observations, receipt.notes);
  assert.equal(result.differences.filter(d => d.type === 'documents').length, 2, 'document warnings remain in the audit snapshot');
  assert.equal((await f.db.routeReceptions.toArray())[0].total_received_units, 2);
  await module.exports.closeDailyClosure(closeInput, receipt);
  assert.equal(await f.db.routeReceptions.count(), 1, 'an identical retry cannot create another receipt');
  assert.equal(await f.db.routeReceptionItems.count(), 1);
  await f.db.products.update(product,{name:'Nombre cambiado despues del cierre',sale_price:99});
  await f.db.sales.update(sale,{total:999,seller_flow_remission_printed_at:'2026-10-15T00:00:00Z',seller_flow_receipt_printed_at:'2026-10-15T00:00:00Z'});
  const frozen=(await module.exports.getDailyClosureCandidatesForSupervisor(closure,true))[0];
  assert.equal(frozen.money.expectedCash,91);
  assert.equal(frozen.totals.saleAmount,91);
  assert.equal(frozen.merchandise.finalStock[0].quantity,2);
  assert.equal(frozen.merchandise.finalStock[0].productName,'Papa Natural 50g');
  assert.equal(frozen.documents.missingRemissions,1,'later data cannot rewrite the confirmed document snapshot');
  await testCloseButton();
  const missingLoad = randomUUID();
  f.remote.set('seller_loads:' + missingLoad, { ...serverLoad, id: missingLoad });
  f.control.deniedTable = 'seller_load_items';
  await assert.rejects(f.load('@/lib/offline/sharedCommercialData').refreshSharedSellerActivity([f.control.userId]));
  assert.equal(await f.db.routeLoads.count(), 1, 'a failed item download cannot publish incomplete load headers');
  console.log('PASS: real stock/cash reconciliation, justified document differences, stalled-network local close, one receipt on replay, double-tap/error recovery and accurate pending/confirmed UI.');
}

async function testCloseButton() {
  const file = 'src/pages/RouteReceptionDetailPage.tsx';
  const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let fn;
  let stepFour;
  function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === 'registerReceptionVisualFlow') fn = node.getText(source);
    if (ts.isFunctionDeclaration(node) && node.name?.text === 'StepFour') stepFour = node.getText(source);
    ts.forEachChild(node, visit);
  }
  visit(source); assert.ok(fn);
  let finish, fail;
  let calls = 0;
  const state = { busy: false, success: false, error: null };
  const lock = { current: false };
  const globals = {
    currentDetail:{current:null}, currentOperator: undefined,
    refreshing: false, refreshError: '',
    draftReady: true, draftChanged: false, persistDraftBeforeClose: async () => {},
    isTechnicalLiquidationBlock: () => false,
    Error,
    routeClosureId: 'closure', registrationLock: lock, isRegistering: false, showSuccess: false,
    detail: { blockingIssues: [] }, hasClosureDifferences: false, supervisorNotes: 'Conteo confirmado',
    user: { id: 'admin' }, roles: ['Administrador'], profile: { full_name: 'QA' },
    cashExpected: 91, cashReceivedNumber: 91, inventoryRows: [{ productId: 'product', quantity: 3, received: 3 }],
    setIsRegistering: v => { state.busy = v; }, setRegistrationError: v => { state.error = v; },
    setShowSuccess: v => { state.success = v; }, setStep: () => {},
    closeDailyClosure: () => { calls++; return new Promise((resolve, reject) => { finish = resolve; fail = reject; }); },
    window: { setTimeout: () => { throw new Error('Success cannot wait for a cosmetic timer'); } },
  };
  const handler = vm.runInNewContext(ts.transpileModule(fn + '\nregisterReceptionVisualFlow;', {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText, globals);
  globals.refreshing=true;await handler();assert.equal(calls,0,'refresh cannot race a close');globals.refreshing=false;
  globals.refreshError='Network unavailable';await handler();assert.equal(calls,0,'failed verification cannot close');globals.refreshError='';
  globals.currentOperator={id:'another-operator'};await handler();assert.equal(calls,0,'operator switch cannot close stale detail');globals.currentOperator=undefined;
  const first = handler(); await handler();
  assert.equal(calls, 1, 'synchronous ref prevents duplicate taps before a React rerender');
  assert.equal(state.busy, true);
  finish({ closedAt: 'now' }); await first;
  assert.equal(state.busy, false); assert.equal(state.success, true); assert.equal(lock.current, false);
  const retry = handler(); await new Promise(resolve => setImmediate(resolve)); fail(new Error('IndexedDB transaction rolled back')); await retry;
  assert.equal(state.busy, false); assert.equal(lock.current, false);
  assert.match(state.error, /rolled back/);
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /Cierre guardado en este equipo/);
  assert.match(text, /Cierre confirmado en el servidor/);
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const noop = () => null;
  const StepFour = vm.runInNewContext(ts.transpileModule(stepFour + '\nStepFour;', {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    require, exports: {}, ...require('lucide-react'), cardStyle: {}, styles: {},
    LiquidationError: ({message}) => React.createElement("span",null,fixture().load("@/domain/routes/liquidationMessages").liquidationMessage(message),message), IssueList: noop, SectionTitle: noop, Metric: noop, WizardActions: noop,
    StatusBadge: ({ label }) => React.createElement('span', null, label),
    formatMoney: String, formatSignedMoney: String,
    isTechnicalLiquidationBlock: fixture().load('@/domain/routes/liquidationIssues').isTechnicalLiquidationBlock,
  });
  const props = { detail: { blockingIssues: [], warnings: [], syncStatus: 'synced', syncLabel: 'Sincronizada' },
    inventoryRows: [], rowsWithDifference: [], cashExpected: 91, cashReceived: 91, cashDifference: 0,
    inventoryDifferenceValue: 0, notes: 'Conteo confirmado', showSuccess: true,
    isRegistering: false, registrationError: null, closeSyncError: '', onDone: noop };
  const pending = renderToStaticMarkup(React.createElement(StepFour, { ...props, closeSyncStatus: 'pending' }));
  assert.match(pending, /Cierre guardado en este equipo/);
  assert.match(pending, /Pendiente de confirmar/);
  assert.doesNotMatch(pending, /Cierre confirmado en el servidor|Sincronizada|lista para cerrar/);
  const synced = renderToStaticMarkup(React.createElement(StepFour, { ...props, closeSyncStatus: 'synced' }));
  assert.match(synced, /Cierre confirmado en el servidor/);
  const error = renderToStaticMarkup(React.createElement(StepFour, { ...props, closeSyncStatus: 'error', closeSyncError: 'Network timeout' }));
  assert.match(error, /Network timeout/);
  assert.match(error, /Tu captura sigue guardada/);
}
const watchdog=setTimeout(()=>{throw new Error('Closure regression did not complete');},15000);
run().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {clearTimeout(watchdog); if (db) await db.delete(); });
