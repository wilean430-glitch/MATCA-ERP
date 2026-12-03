const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const { deferred, tick } = require('./test-sync-coordinator.cjs');

function pageFixture() {
  const hooks = []; let cursor = 0, busy = false;
  const requests = [], effects = [], events = new Map();
  const auth = { user: { id: 'a' }, roles: ['Supervisor'] };
  const stats = { pending: 0, errors: 0, synced: 0, records: [] };
  const download = { userId: 'a', running: false, lastSuccessAt: null, error: null, warnings: [] };
  const react = {
    useState(initial) { const index = cursor++; if (!(index in hooks)) hooks[index] = typeof initial === 'function' ? initial() : initial;
      return [hooks[index], value => { hooks[index] = typeof value === 'function' ? value(hooks[index]) : value; }]; },
    useRef(initial) { const index = cursor++; return hooks[index] ?? (hooks[index] = { current: initial }); },
    useMemo: fn => fn(), useCallback: fn => fn, useEffect: fn => { effects.push(fn); },
  };
  const jsx = (type, props) => ({ type, props: props ?? {} });
  const exports = {};
  const overrides = {
    '@/lib/offline/localReadDeadline': { withLocalReadDeadline: promise => promise },
    '@/lib/offline/syncIdentity': { getSyncIdentity: () => ({ userId: auth.user.id, generation: auth.user.id }), assertSyncIdentity: () => {} },
    '@/components/feedback/LocalDeviceHealth': { LocalDeviceHealth: () => null },
    react, 'react/jsx-runtime': { jsx, jsxs: jsx }, 'lucide-react': new Proxy({}, { get: (_, name) => name }),
    '@/lib/offline/syncCoordinator': { getIsUnifiedSyncRunning: () => busy,
      runSyncCycle: (userId, options) => { busy = true; const d = deferred(); requests.push({ ...d, userId, options }); return d.promise.finally(() => { busy = false; }); } },
    '@/lib/offline/sync-engine': { getSyncQueueStats: async () => stats, retrySyncRecord: async () => {} },
    '@/lib/offline/unifiedSyncStats': { getUnifiedSyncStats: async () => ({...stats,supplemental:stats.supplemental??{pending:0,errors:0,contacts:0,firstSales:0}}) },
    '@/lib/offline/sharedRefresh': { getSharedRefreshState: () => download },
    '@/app/providers/AuthProvider': { useAuth: () => auth },
    '@/lib/offline/syncHealth': { summarizeSyncHealth: () => ({ severity: 'ready', title: '', description: '', pending: 0, waiting: 0, syncing: 0, errors: 0 }) },
    '@/lib/offline/syncRunFeedback': { syncStartFeedback: result => result.reason },
    '@/lib/offline/localStorageHealth': { getLocalStorageHealth: async () => ({}) },
    '@/features/denue/DenueSyncBridge': { DenuePendingStatus: () => null }, '@/lib/pwa/registerPwa': { APP_RELEASE: 'test' }, '@/lib/offline/localRecovery': {},
  };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/pages/SyncPage.tsx', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, { exports, require: name => { assert.ok(overrides[name], name); return overrides[name]; }, navigator: { onLine: true },
    window: { location: { host: 'local.test' }, setInterval: () => 1, clearInterval() {},
      addEventListener: (name, fn) => events.set(name, fn), removeEventListener: name => events.delete(name) } });
  function render() { cursor = 0; effects.length = 0; return exports.SyncPage(); }
  function text(node) { if (node == null || typeof node === 'boolean') return ''; if (typeof node !== 'object') return String(node);
    if (Array.isArray(node)) return node.map(text).join(''); return text(node.props?.children); }
  function find(node, predicate) { if (!node || typeof node !== 'object') return null; if (predicate(node)) return node;
    for (const child of [node.props?.children].flat(Infinity)) { const found = find(child, predicate); if (found) return found; } return null; }
  const button = tree => find(tree, node => node.type === 'button' && /Sincronizar ahora|Sincronizando/.test(text(node)));
  return { render, button, text, requests, download, events, effects, auth, setBusy: value => { busy = value; } };
}

async function shellStartup() {
  const effects = [], calls = [], init = deferred(), storage = deferred();
  const exports = {};
  const jsx = (type, props) => ({ type, props });
  let shellRoles = ['Administrador'], shellLoading = false;
  const dependencies = {
    '@/features/commissions/CommissionSettlementNotice': { CommissionSettlementNotice: 'CommissionSettlementNotice' },
    '@/components/feedback/FieldLocationSharing': { FieldLocationSharing: 'FieldLocationSharing' },
    '@/features/denue/DenueSyncBridge': { DenueSyncBridge: 'DenueSyncBridge' },
    '@/lib/offline/deviceTelemetry': { startDeviceTelemetry: () => () => {} },
    react: { useEffect: fn => effects.push(fn) }, 'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-router-dom': { Outlet: 'Outlet' },
    '@/components/feedback/Day1DataEpochBanner': { Day1DataEpochBanner: 'Banner' },
    '@/components/layout/AppHeader': { AppHeader: 'Header' }, '@/components/layout/RoleNavigation': { RoleNavigation: 'Navigation' },
    '@/app/providers/AuthProvider': { useAuth: () => ({ user: { id: 'a' }, roles: shellRoles, isLoading: shellLoading }) },
    '@/lib/offline/localDataSafety': { initializeEmptyDeviceEpoch: () => { calls.push('epoch'); return init.promise; } },
    '@/lib/offline/localStorageHealth': { getLocalStorageHealth: persist => { assert.equal(persist, true); calls.push('persist'); return storage.promise; } },
    '@/lib/offline/syncCoordinator': { startUnifiedSync: (...args) => { calls.push(args); return () => calls.push('stop'); } },
  };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/components/layout/AppShell.tsx', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, { exports, console, require: name => { assert.ok(dependencies[name], name); return dependencies[name]; } });
  const tree = exports.AppShell(); assert.match(JSON.stringify(tree), /Outlet/, 'cached screen renders before any startup work completes');
  const stop = effects[0](); assert.deepEqual(calls, ['epoch']);
  init.resolve(); await tick();
  assert.equal(calls[1], 'persist'); assert.deepEqual(Array.from(calls[2]), ['a', true, true]);
  stop(); assert.equal(calls.at(-1), 'stop');
  assert.doesNotMatch(JSON.stringify(tree), /FieldLocationSharing/, 'admin never starts GPS collection');
  shellRoles = ['Vendedor']; assert.match(JSON.stringify(exports.AppShell()), /FieldLocationSharing/, 'field worker has a visible consent control');
  shellLoading = true; assert.doesNotMatch(JSON.stringify(exports.AppShell()), /FieldLocationSharing/, 'GPS cannot start during an auth transition');
}

async function run() {
  const f = pageFixture(); let tree = f.render();
  assert.match(f.text(tree), /Leyendo estado local/, 'unknown local state is not shown as an empty queue');
  assert.match(JSON.stringify(tree), /Por confirmar/, 'counters have no fabricated initial zero');
  // Install the real refresh/status effect with the lightweight hook fixture.
  f.effects[1](); await tick();
  const initial = f.button(tree); assert.equal(initial.props.disabled, false);
  initial.props.onClick(); initial.props.onClick(); await tick();
  assert.equal(f.requests.length, 1, 'synchronous double tap starts only one cycle');
  assert.equal(f.requests[0].options.includeTeam, true); assert.equal(f.requests[0].options.includePlanning, false);
  assert.equal(f.requests[0].options.retryErrors, true);
  tree = f.render(); assert.equal(f.button(tree).props.disabled, true); assert.match(f.text(f.button(tree)), /Sincronizando/);
  f.download.running = true; f.events.get('offline-refresh-status')(); await tick();
  tree = f.render(); assert.equal(f.button(tree).props.disabled, true, 'button remains disabled during pull');
  f.download.running = false; f.requests[0].resolve({ started: true, uploaded: 2, complete: true, download: f.download }); await tick();
  tree = f.render(); assert.equal(f.button(tree).props.disabled, false);
  assert.match(f.text(tree), /Envios confirmados y datos compartidos actualizados/);
  f.button(tree).props.onClick(); f.requests[1].reject(new Error('network failure')); await tick();
  tree = f.render(); assert.equal(f.button(tree).props.disabled, false, 'exception clears busy state'); assert.match(f.text(tree), /network failure/);
  f.setBusy(true); f.events.get('offline-cycle-status')(); await tick();
  assert.equal(f.button(f.render()).props.disabled, true, 'background cycle disables manual controls');
  f.download.lastSuccessAt = '2026-10-15T00:00:00Z'; f.download.error = 'Private old account error';
  f.auth.user = { id: 'b' };
  tree = f.render(); assert.doesNotMatch(f.text(tree), /Private old account error/);
  assert.match(f.text(tree), /Aun no confirmada/, 'new account never renders the previous download timestamp');
  await shellStartup();
  console.log('PASS: SyncPage single action covers upload and pull, blocks double taps, respects role scope and clears busy after failure.');
}
run().catch(error => { console.error(error); process.exitCode = 1; });
