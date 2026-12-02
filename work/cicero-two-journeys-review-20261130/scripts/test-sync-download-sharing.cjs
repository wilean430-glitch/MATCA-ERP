const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { webcrypto } = require('node:crypto');
const root = path.resolve(process.env.MATCA_SOURCE_ROOT || 'work/sync-sharing-review-20261106');
const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
function fixture() {
  const control = { userId: 'a', generation: 1, now: 100000, pending: 0, errors: 0 };
  const navigator = { onLine: true }, uploads = [], pulls = [], emitted = [], cache = {};
  const identity = () => ({ userId: control.userId, generation: control.generation });
  const overrides = {
    '@/lib/offline/syncIdentity': { getSyncIdentity: identity, assertSyncIdentity: expected => assert.deepEqual(expected, identity(), 'stale account') },
    '@/lib/offline/syncProcessor': { getIsSyncRunning: () => false, processSyncQueue: options => { const d = deferred(); uploads.push({ ...d, options }); return d.promise; } },
    '@/lib/offline/sync-engine': { getSyncQueueStats: async () => ({ pending: control.pending, errors: control.errors }) },
    '@/lib/offline/incrementalPull': { pullSharedSnapshot: (userId, options) => { const d = deferred(); pulls.push({ ...d, userId, options }); return d.promise; } },
    '@/lib/offline/deviceTelemetry': { recordSyncCycle() {}, healthErrorCategory: () => 'other' },
    '@/lib/offline/db': { offlineDb: {} },
    '@/lib/offline/localProspectRepository': { cacheRemoteProspects: async () => {} },
    '@/lib/offline/remoteCache': { cacheRemoteRows: async () => {} },
    '@/lib/offline/readRemotePages': { readRemotePages: async () => { throw Error('Background screens must not use legacy full-table reads'); } },
    '@/lib/supabase/client': { supabase: { from() { throw Error('Background screen opened an independent table query'); } } },
  };
  const window = { dispatchEvent: event => emitted.push(event.type) };
  function load(name) {
    if (overrides[name]) return overrides[name];
    if (name === 'dexie') return require('dexie');
    if (cache[name]) return cache[name];
    const exports = {}; cache[name] = exports;
    const file = path.join(root, 'src', name.slice(2) + '.ts');
    const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    class Clock extends Date { static now() { return control.now; } }
    vm.runInNewContext(code, { exports, require: load, navigator, window, Date: Clock, crypto: webcrypto, console,
      CustomEvent: class { constructor(type) { this.type = type; } } });
    return exports;
  }
  const coordinator = load('@/lib/offline/syncCoordinator'), refresh = load('@/lib/offline/sharedRefresh'), shared = load('@/lib/offline/sharedCommercialData');
  const finishUpload = async (uploaded = 0) => { uploads.at(-1).resolve({ started: true, uploaded }); await tick(); };
  const finishPull = async (data = {}) => { pulls.at(-1).resolve({ warnings: [], ...data }); await tick(); };
  return { ...coordinator, ...refresh, ...shared, control, navigator, uploads, pulls, emitted, finishUpload, finishPull };
}
async function run() {
  const checks = [];
  {
    const f = fixture();
    const scheduled = f.runSyncCycle('a', { automatic: true });
    const screens = [f.refreshSellerActivityInBackground(['a']), f.refreshSellerActivityInBackground(['a']), f.refreshSellerActivityInBackground(['a'])];
    await tick(); assert.equal(f.uploads.length, 1); await f.finishUpload(); assert.equal(f.pulls.length, 1);
    await f.finishPull(); await Promise.all([scheduled, ...screens]);
    const events = f.emitted.filter(e => e === 'offline-data-refreshed').length;
    f.control.now += 15000;
    const next = f.refreshSellerActivityInBackground(['a']); await tick(); await f.finishUpload(); await next;
    assert.equal(f.pulls.length, 1, 'A second page uses the confirmed recent snapshot');
    assert.equal(f.emitted.filter(e => e === 'offline-data-refreshed').length, events, 'Reuse must not trigger a page-refresh loop');
    const manual = f.runSyncCycle('a', { retryErrors: true }); await tick(); await f.finishUpload();
    assert.equal(f.pulls.length, 2, 'Manual Sync always downloads even within the short freshness window');
    await f.finishPull(); assert.equal((await manual).complete, true);
    const sold = f.runSyncCycle('a', { automatic: true }); await tick(); await f.finishUpload(1);
    assert.equal(f.pulls.length, 3, 'A newly uploaded sale invalidates even a one-second-old confirmation');
    await f.finishPull(); await sold;
    checks.push('App scheduler plus three field screens share one upload/download; quiet page switch reuses it; manual sync and uploaded sales force a fresh download');
  }
  {
    const f = fixture(); const first = f.refreshSharedData('a'); await f.finishPull(); await first;
    const cycle = f.runSyncCycle('a', { automatic: true }); await tick(); await f.finishUpload(); await cycle;
    assert.equal(f.pulls.length, 1, 'External confirmed downloads count for the scheduler too');
    f.control.now += 30000;
    const expired = f.runSyncCycle('a', { automatic: true }); await tick(); await f.finishUpload(); assert.equal(f.pulls.length, 2);
    await f.finishPull(); await expired;
    const wide = f.refreshSharedData('a', true, true, { maxAgeMs: 30000 }); assert.equal(f.pulls.length, 3);
    await f.finishPull(); await wide;
    const narrow = f.refreshSharedData('a', false, false, { maxAgeMs: 30000 }); assert.equal(f.pulls.length, 4, 'Scope reductions revalidate; a broader old answer is not reused');
    await f.finishPull(); await narrow;
    f.control.now -= 1;
    const backwards = f.refreshSharedData('a', false, false, { maxAgeMs: 30000 }); assert.equal(f.pulls.length, 5, 'Clock rollback is not fresh');
    await f.finishPull(); await backwards;
    checks.push('Shared freshness expires at 30 seconds, is exact to role scope and is not reused after clock rollback');
  }
  {
    const f = fixture(); const old = f.refreshSharedData('a');
    f.invalidateSharedRefresh();
    const afterWrite = f.refreshSharedData('a', false, false, { maxAgeMs: 30000 });
    await f.finishPull(); await old; await tick(); assert.equal(f.pulls.length, 2, 'A download begun before invalidation cannot satisfy a post-write read');
    await f.finishPull(); await afterWrite;
    f.control.pending = 1; f.control.errors = 1;
    const error = f.runSyncCycle('a', { automatic: true }); await tick(); await f.finishUpload(1);
    f.pulls.at(-1).reject(Object.assign(Error('Network interrupted'), { code: 'NETWORK' }));
    const result = await error; assert.equal(result.complete, false); assert.equal(result.remaining, 2);
    const retry = f.refreshSellerActivityInBackground(['a']); await tick(); await f.finishUpload();
    assert.equal(f.pulls.length, 4, 'A failed confirmation cannot be reused'); await f.finishPull(); await retry;
    const warned = f.refreshSharedData('a'); await f.finishPull({ warnings: ['incomplete'] }); await warned;
    const afterWarning = f.refreshSharedData('a', false, false, { maxAgeMs: 30000 }); assert.equal(f.pulls.length, 6);
    await f.finishPull(); await afterWarning;
    checks.push('In-flight invalidation requires a later read; failures/warnings never become freshness; pending/error counts remain truthful');
  }
  {
    const f = fixture(); const old = f.refreshSellerActivityInBackground(['a']); await tick(); await f.finishUpload();
    const oldResult = assert.rejects(old, /stale account/);
    f.control.userId = 'b'; f.control.generation += 1;
    await f.finishPull(); await oldResult;
    assert.equal(f.getSharedRefreshState().lastSuccessAt, null);
    const next = f.refreshSellerActivityInBackground(['b']); await tick(); await f.finishUpload(); assert.equal(f.pulls.at(-1).userId, 'b');
    await f.finishPull(); await next;
    f.navigator.onLine = false; const count = f.uploads.length; await f.refreshSellerActivityInBackground(['b']); assert.equal(f.uploads.length, count);
    f.navigator.onLine = true;
    const team = f.refreshSellerActivityInBackground(['b', 'other']); await tick(); await f.finishUpload(); assert.equal(f.pulls.at(-1).options.includeTeam, true);
    await f.finishPull(); await team;
    const manager = f.refreshSellerActivityInBackground(['b'], { includeTeam: true, includePlanning: true });
    await tick(); await f.finishUpload(); assert.equal(f.pulls.at(-1).options.includeTeam, true);
    assert.equal(f.pulls.at(-1).options.includePlanning, true, 'Mixed-role field screens preserve the same planning/team scope as AppShell');
    await f.finishPull(); await manager;
    checks.push('Account switch abandons old work, offline screens make no requests, team reads keep an explicit team scope');
  }
  const output = path.resolve('outputs/sync-sharing-review-20261106'); fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(output + '/sharing-tests.json', JSON.stringify({ passed: true, source: root, checks, productionMutations: 0 }, null, 2));
  for (const check of checks) console.log('PASS ' + check);
}
if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { fixture, tick };
