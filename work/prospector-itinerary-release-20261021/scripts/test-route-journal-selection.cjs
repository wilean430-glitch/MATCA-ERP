const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
function compile(file, requireModule = () => ({}), globals = {}) {
  const module = { exports: {} };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports: module.exports, require: requireModule, Date, Intl, Map, Set, console, ...globals });
  return module.exports;
}
async function run() {
  const period = compile('src/domain/seller-operation/journeyPeriod.ts');
  const navigator = { onLine: false };
  let cached = { id: 'september', seller_id: 'seller', operator_id: 'operator', route_id: 'old-route',
    started_at: '2026-09-23T00:35:01Z', status: 'active', sync_status: 'pending' };
  let journeys = [{ id: 'today', seller_id: 'seller', operator_id: 'operator', route_id: null,
    started_at: '2026-10-12T20:44:11Z', status: 'active' }];
  let remote = [];
  const chain = new Proxy({}, { get: (_, key) => key === 'then'
    ? resolve => Promise.resolve({ data: remote, error: null }).then(resolve)
    : () => chain });
  const modules = {
    '@/lib/supabase/client': { supabase: { from: () => chain } },
    '@/lib/gps/distance': {},
    '@/domain/routes/fixedRoutePlanning': { ROUTE_VISIT_DAYS: [], normalizeVisitDay: () => null },
    '@/lib/offline/localRouteRepository': {
      getCachedActiveRouteExecution: async () => cached,
      getCachedRouteExecution: async () => cached,
      getCachedRouteExecutionForAssignment: async () => cached,
      cacheRouteExecution: async () => {},
    },
    '@/lib/offline/localVisitRepository': {},
    '@/lib/offline/db': {},
    '@/lib/offline/syncProcessor': {},
    '@/lib/offline/localJourneyRepository': { getSellerJourneys: async () => journeys },
    '@/domain/seller-operation/journeyPeriod': period,
    '@/features/seller/operation/sellerRouteProgress': compile('src/features/seller/operation/sellerRouteProgress.ts'),
  };
  const routes = compile('src/domain/routes/routeExecution.ts', name => modules[name] ?? {}, { navigator });
  const assignments = [
    { id: 'old', user_id: 'seller', assigned_date: '2026-09-23', updated_at: '2026-10-12T22:00:00Z', operator_id: 'operator' },
    { id: 'monday', user_id: 'seller', assigned_date: '2026-10-12', updated_at: '2026-10-12T21:00:00Z', operator_id: 'operator' },
  ];
  const repository = compile('src/lib/offline/localRouteRepository.ts', name => name === '@/lib/offline/db'
    ? { offlineDb: { routeAssignments: { where: () => ({ equals: () => ({ toArray: async () => assignments }) }) } } }
    : {});
  assert.equal((await repository.getCachedRouteAssignment('seller', ['operator'], '2026-10-12')).id, 'monday', 'fresh download timestamps cannot make a historical assignment current');
  assert.equal(await routes.getActiveSellerRouteExecutionOfflineFirst('seller', 'operator'), null);
  assert.equal(await routes.getActiveRouteExecutionOfflineFirst('old-route', 'seller', 'operator'), null);
  assert.equal(await routes.getRouteExecutionForAssignmentOfflineFirst('old-assignment', 'seller', 'operator'), null);
  assert.equal(await routes.getCachedRouteExecutionForCurrentJourney('seller', 'old-route', 'operator'), null);
  assert.equal(cached.sync_status, 'pending', 'historical outbox is preserved, not deleted or falsely acknowledged');
  navigator.onLine = true;
  assert.equal(await routes.getActiveSellerRouteExecutionOfflineFirst('seller', 'operator'), null, 'reconnecting cannot resurrect September');
  remote = [{ ...cached, routes: { owner_operator_id: 'operator' } }];
  assert.equal(await routes.getActiveSellerRouteExecutionOfflineFirst('seller', 'operator'), null, 'stale server execution also rejected');
  remote = [];
  cached = { ...cached, id: 'today-route', started_at: '2026-10-12T21:00:00Z', route_id: 'monday', sync_status: 'error' };
  assert.equal((await routes.getActiveSellerRouteExecutionOfflineFirst('seller', 'operator')).id, 'today-route', 'current unsynced execution survives empty server result');
  navigator.onLine = false;
  journeys = [{ ...journeys[0], started_at: '2026-10-11T23:00:00Z', route_id: 'monday' }];
  cached.started_at = '2026-10-11T23:01:00Z';
  assert.equal((await routes.getActiveSellerRouteExecutionOfflineFirst('seller', 'operator')).id, 'today-route', 'active journeys survive midnight');
  journeys[0] = { ...journeys[0], status: 'completed', finished_at: '2026-10-12T01:00:00Z' };
  assert.equal(await routes.getActiveSellerRouteExecutionOfflineFirst('seller', 'operator'), null, 'a closed journey cannot appear active');
  assert.equal(routes.calculateRouteProgress([], [{ store_id: 'old', status: 'cerrada' }]).completedStores, 0);
  assert.equal(routes.calculateRouteProgress([{ store_id: 'today' }], [{ store_id: 'old', status: 'cerrada' }]).pendingStores, 1);
  console.log('PASS: current journey selects route online/offline, reconnection rejects stale cache, pending data preserved, midnight continuation and bounded progress.');
}
run().catch(error => { console.error(error); process.exitCode = 1; });
