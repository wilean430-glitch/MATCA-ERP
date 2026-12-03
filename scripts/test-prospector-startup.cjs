const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const vm = require('node:vm');
function extract(name) {
  const file = name === 'withWorkspaceDeadline' ? 'src/lib/offline/localReadDeadline.ts' : 'src/pages/ProspectorWorkspacePage.tsx';
  const source = ts.createSourceFile('page.tsx', fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  if (name === 'withWorkspaceDeadline') name = 'withLocalReadDeadline';
  let text;
  const visit = node => { if (ts.isFunctionDeclaration(node) && node.name?.text === name) text = node.getText(source); ts.forEachChild(node, visit); };
  visit(source); assert.ok(text);
  return ts.transpileModule(text.replace(/^export /, '') + '\n' + name + ';', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
}
const never = () => new Promise(() => {});
async function scenario(failure) {
  const state = { loading: true, error: '', writes: 0, journeys: null };
  let release;
  const read = failure === 'hang' ? new Promise(resolve => { release = resolve; }) : Promise.resolve([]);
  const epoch = { current: 0 };
  const setters = Object.fromEntries(['Prospects','Followups','Stores','Sales','SaleItems','Changes','ChangeItems','Products','Inventory','ProspectistRule','CommissionPayments','AssignedRoutes','AssignedRouteStores','RouteVisits','TrialVisits'].map(name => ['set' + name, () => { state.writes++; }]));
  const globals = { ...setters, user: { id: 'seller' }, navigator: { onLine: true }, workspaceLoad: epoch,
    workspaceEdited: { current: false }, setLoading: value => { state.loading = value; },
    setLoadError: error => { state.error = error; }, setMessage: () => {},
    setJourneys: rows => { state.journeys = rows; },
    getCachedProspects: () => failure === 'reject' ? Promise.reject(Error('Local read failed')) : read,
    getCachedProspectFollowups: async () => [], offlineDb: new Proxy({}, { get: () => ({ toArray: async () => [], where: () => ({equals: () => ({toArray: async () => []})}) }) }),
    loadCachedProspectistRouteData: async () => ({ routes: [], routeStores: [], visits: [] }),
    loadProspectistRules: () => ({ seller: {} }), getDefaultProspectistRule: () => ({}),
    loadProspectistCommissionPaymentsShared: async () => ({ data: [] }),
    getSellerJourneys: async () => [{ id: 'active-journey', status: 'active' }],
    canonicalCommercialRows: rows => rows, withCombinedTrialDates: async rows => rows,
    readRecoverySnapshot: async () => null, withRecoveryVisitDates: rows => rows, refreshWorkspaceInBackground: never,
    withWorkspaceDeadline: vm.runInNewContext(extract('withWorkspaceDeadline'), {
      Promise, setTimeout: callback => setTimeout(callback, 15), clearTimeout,
    }),
  };
  const load = vm.runInNewContext(extract('loadWorkspace'), globals);
  // A silent refresh may supersede an initial load before it publishes its data.
  await load(failure === 'reject');
  assert.equal(state.loading, false, 'every current load releases its spinner, including silent failures');
  if (failure) {
    assert.ok(state.error, 'failure is visible rather than interpreted as zero sales/no journey');
    assert.equal(state.writes, 0);
    assert.equal(state.journeys, null);
    if (release) { release([]); await new Promise(resolve => setTimeout(resolve, 25)); assert.equal(state.writes, 0, 'late cache result cannot publish after timeout'); }
  } else {
    assert.equal(state.error, '');
    assert.equal(state.journeys[0].id, 'active-journey');
  }
}
(async () => {
  await scenario(); await scenario('hang'); await scenario('reject');
  console.log('PASS: cached prospectist startup, bounded stalled reads, visible failures, silent-refresh cleanup and rejected late results.');
})().catch(error => { console.error(error); process.exitCode = 1; });
