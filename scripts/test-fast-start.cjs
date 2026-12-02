const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const { performance } = require('node:perf_hooks');
function loader(file, name, globals) {
  const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let found;
  function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) found = node.getText(source);
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === name) found = `const ${name} = ${node.initializer.arguments[0].getText(source)};`;
    ts.forEachChild(node, visit);
  }
  visit(source); assert.ok(found);
  return vm.runInNewContext(ts.transpileModule(found.replace(/^export /, '') + `\n${name};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, globals);
}
const never = () => new Promise(() => {});
async function bounded(action) {
  let timer;
  try { return await Promise.race([action(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Local screen waited on network')), 500); })]); }
  finally { clearTimeout(timer); }
}
async function run() {
  const user = { id: 'seller' }, execution = { id: 'active', seller_id: user.id, route_id: 'route', status: 'active' };
  const assignment = { id: 'assignment', route_id: 'route', routes: { owner_operator_id: 'operator' } };
  const stops = [{ store_id: 'store' }], inventory = [{ quantity: 10 }];
  const state = {};
  const common = { user, refreshElapsedTime: () => {}, getSellerJourneys: async () => [], latestJourney: () => null, setJourney: () => {}, includeSharedTeam: false, includeSharedPlanning: false, primaryRole: 'Vendedor', operationOperatorId: 'operator', navigator: { onLine: true }, console, Date,
    getCachedRouteLoadsBySeller: async () => [], getLocalInventoryForSeller: async (_seller, _op, reconcile) => { assert.equal(reconcile, false); return inventory; },
    getActiveSellerRouteExecutionOfflineFirst: async (_seller, _scope, localOnly) => localOnly ? execution : never(),
    getRouteAssignmentForExecution: async (_seller, _execution, localOnly) => { assert.equal(localOnly, true); return assignment; },
    getRouteStopsOfflineFirst: async (_route, _date, localOnly) => { assert.equal(localOnly, true); return stops; },
    getRouteVisitsOfflineFirst: async (_route, _seller, localOnly) => { assert.equal(localOnly, true); return []; },
    getCachedRouteLoadItems: async () => [], selectPendingRouteLoad: () => null,
    isAssignmentOwnedByCurrentOperator: () => true, filterStopsByOperator: rows => rows,
    setLoading: value => { state.loading = value; }, setMessage: () => {}, setRouteLoadMessage: () => {}, setGpsEnabled: () => {},
  };
  const route = loader('src/pages/RouteExecutionPage.tsx', 'loadRoute', { ...common, routeLoad: { current: 0 },
    setPendingLoad: () => {}, setPendingLoadItems: () => {}, setSellerInventory: rows => { state.inventory = rows; },
    setAssignment: () => {}, setStops: rows => { state.stops = rows; }, setVisits: () => {},
    setExecution: row => { state.execution = row; }, setRouteState: () => {}, clearRouteState: () => { throw new Error('Unexpected empty route'); },
  });
  const start = performance.now(); await bounded(() => route());
  assert.equal(state.loading, false); assert.equal(state.execution.id, 'active'); assert.equal(state.inventory[0].quantity, 10);
  assert.equal(state.stops.length, 1);
  const operation = loader('src/pages/OperationPage.tsx', 'loadOperation', { ...common, operationLoad: { current: 0 }, visibleOperationScope: { current: '' },
    refreshSellerActivityInBackground: never, withTimeout: promise => promise, getCachedProducts: async () => [],
    buildProductNameMap: () => new Map(), setProductNames: () => {}, selectCurrentRouteLoad: () => null,
    buildOperationState: () => ({ viewState: 'READY' }), setOperation: row => { state.operation = row; },
    setViewState: value => { state.viewState = value; },
  });
  await bounded(() => operation()); assert.equal(state.viewState, 'READY'); assert.equal(state.loading, false);
  let backgroundStarted = false;
  let workspaceError = '';
  const setters = Object.fromEntries(['Prospects','Followups','Stores','Sales','SaleItems','Journeys','Changes','ChangeItems','Products','Inventory','ProspectistRule','CommissionPayments','AssignedRoutes','AssignedRouteStores','RouteVisits','TrialVisits'].map(name => ['set' + name, () => {}]));
  const workspace = loader('src/pages/ProspectorWorkspacePage.tsx', 'loadWorkspace', {
    withWorkspaceDeadline: loader('src/lib/offline/localReadDeadline.ts', 'withLocalReadDeadline', { Promise, setTimeout, clearTimeout }),
    setLoadError: value => { workspaceError = value; },
    readRecoverySnapshot: async () => ({ requests: [] }),
    withRecoveryVisitDates: rows => rows,
    ...common, ...setters, workspaceLoad: { current: 0 }, workspaceEdited: { current: false }, getCachedProspects: async () => [{ id: 'pending-sale-prospect' }],
    getCachedProspectFollowups: async () => [], offlineDb: new Proxy({}, { get: () => ({ toArray: async () => [], where: () => ({ equals: () => ({toArray: async () => []}) }) }) }),
    loadCachedProspectistRouteData: async () => ({ routes: [], routeStores: [], visits: [] }),
    loadProspectistRules: () => ({ seller: {} }), loadProspectistCommissionPayments: () => [],
    loadProspectistCommissionPaymentsShared: async (_user, localOnly) => { assert.equal(localOnly, true); return { data: [], remoteAvailable: true }; },
    getDefaultProspectistRule: () => ({}), getSellerJourneys: async () => [], canonicalCommercialRows: rows => rows,
    refreshWorkspaceInBackground: () => { backgroundStarted = true; return never(); },
  });
  await bounded(() => workspace()); assert.equal(workspaceError, '', 'local workspace must load without hidden errors'); assert.equal(state.loading, false); assert.ok(backgroundStarted);
  const { fixture } = require('./test-sync-recovery.cjs');
  let reads = 0, inFlight = 0, peak = 0;
  const f = fixture({ moduleOverrides: { '@/lib/offline/readRemotePages': { readRemotePages: async fetchPage => {
    reads += 1; peak = Math.max(peak, ++inFlight);
    try { await new Promise(resolve => setTimeout(resolve, 10)); const result = await fetchPage(0, 499); if (result.error) throw result.error; return result.data; }
    finally { inFlight -= 1; }
  } } } });
  f.remote.set('sales:remote', { id: 'remote', seller_id: f.control.userId, total: 26 });
  const shared = f.load('@/lib/offline/sharedCommercialData');
  await Promise.all([shared.refreshSharedSellerActivity([f.control.userId]), shared.refreshSharedSellerActivity([f.control.userId]), shared.refreshSharedSellerActivity([f.control.userId])]);
  const coalescedReads = reads;
  assert.ok(peak > 1, 'independent history queries run concurrently');
  await shared.refreshSharedSellerActivity([f.control.userId]);
  assert.equal(reads, coalescedReads * 2, 'three simultaneous screens issue only one full download; later refresh still runs');
  console.log(`PASS: cached Mi dia, Ruta and Operation ready in ${Math.round(performance.now() - start)}ms with network permanently stalled; cached stock and active route retained.`);
}
run().catch(error => { console.error(error); process.exitCode = 1; });
