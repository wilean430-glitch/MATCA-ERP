const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const tick = () => new Promise(resolve => setImmediate(resolve));

function fixture() {
  const control = { identity: { userId: 'a', generation: 1 }, now: 100000, legacyBusy: false, pending: 0, errors: 0 };
  const navigator = { onLine: true }, uploads = [], pulls = [], intervals = new Map(), timers = new Map();
  const listeners = new Map(), docListeners = new Map();
  const events = map => ({
    addEventListener(type, fn) { if (!map.has(type)) map.set(type, new Set()); map.get(type).add(fn); },
    removeEventListener(type, fn) { map.get(type)?.delete(fn); },
    dispatchEvent(event) { for (const fn of map.get(event.type) ?? []) fn(event); },
  });
  let timerId = 0;
  const window = { ...events(listeners), setInterval(fn, ms) { const id = ++timerId; intervals.set(id, { fn, ms }); return id; },
    clearInterval(id) { intervals.delete(id); }, setTimeout(fn, ms) { const id = ++timerId; timers.set(id, { fn, ms }); return id; },
    clearTimeout(id) { timers.delete(id); } };
  const document = { ...events(docListeners), visibilityState: 'visible' };
  const cache = {};
  const overrides = {
    '@/lib/offline/deviceTelemetry': { recordSyncCycle() {}, healthErrorCategory: () => 'other' },
    '@/lib/offline/syncIdentity': {
      getSyncIdentity: () => ({ ...control.identity }),
      assertSyncIdentity: expected => { if (expected.generation !== control.identity.generation) throw new Error('stale account'); },
    },
    '@/lib/offline/syncProcessor': {
      getIsSyncRunning: () => control.legacyBusy,
      processSyncQueue: options => { const d = deferred(); uploads.push({ ...d, options }); return d.promise; },
    },
    '@/lib/offline/sync-engine': { getSyncQueueStats: async () => ({ pending: control.pending, errors: control.errors }) },
    '@/lib/offline/unifiedSyncStats': { getUnifiedSyncStats: async () => ({ pending: control.pending + (control.extraPending || 0), errors: control.errors }) },
    '@/lib/offline/supplementalSync': { flushSupplementalSync: async () => { if(control.extraFlush) await control.extraFlush(); } },
    '@/lib/offline/incrementalPull': { pullSharedSnapshot: (userId, options) => { const d = deferred(); pulls.push({ ...d, userId, options }); return d.promise; } },
  };
  function load(name) {
    if (overrides[name]) return overrides[name];
    if (cache[name]) return cache[name];
    const exports = {}; cache[name] = exports;
    const code = ts.transpileModule(fs.readFileSync('src/' + name.slice(2) + '.ts', 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    class Clock extends Date { static now() { return control.now; } }
    vm.runInNewContext(code, { exports, require: load, navigator, window, document, Date: Clock, console, crypto:require('node:crypto').webcrypto,
      CustomEvent: class { constructor(type) { this.type = type; } } });
    return exports;
  }
  const coordinator = load('@/lib/offline/syncCoordinator');
  const refresh = load('@/lib/offline/sharedRefresh');
  const emit = type => window.dispatchEvent({ type });
  async function upload(index = uploads.length - 1, result = { started: true, uploaded: 1 }) {
    // Match processor ordering: event, lease release, promise resolution.
    emit('offline-sync-finished'); uploads[index].resolve(result); await tick();
  }
  async function pull(index = pulls.length - 1) { pulls[index].resolve({ warnings: [], changed: 0, removed: 0, totalRows: 0, snapshotAt: new Date().toISOString() }); await tick(); }
  return { ...coordinator, refresh, control, navigator, document, uploads, pulls, intervals, timers, listeners, docListeners, emit, upload, pull };
}

async function run() {
  {
    const f = fixture();
    const first = f.runSyncCycle('a', { automatic: true, retryErrors: true, errorsOnly: true });
    const same = f.runSyncCycle('a', { automatic: true });
    await tick(); assert.equal(f.uploads.length, 1);
    assert.equal(f.uploads[0].options.retryErrors, false);
    assert.equal(f.uploads[0].options.errorsOnly, false);
    const manual = f.runSyncCycle('a', { retryErrors: true, includeTeam: true, includePlanning: true });
    await f.upload(); assert.equal(f.pulls.length, 1);
    assert.equal(f.getIsUnifiedSyncRunning(), true, 'busy spans upload and download');
    await f.pull(); await Promise.all([first, same]); await tick();
    assert.equal(f.uploads.length, 2, 'manual error retry is not swallowed by the automatic cycle');
    assert.equal(f.uploads[1].options.retryErrors, true);
    await f.upload(); assert.equal(f.pulls[1].options.includeTeam, true); assert.equal(f.pulls[1].options.includePlanning, true);
    await f.pull(); assert.equal((await manual).complete, true); assert.equal(f.getIsUnifiedSyncRunning(), false);
    const narrow = f.runSyncCycle('a'); await tick();
    const team = f.runSyncCycle('a', { includeTeam: true });
    const planning = f.runSyncCycle('a', { includeTeam: true, includePlanning: true });
    await f.upload(); await f.pull(); await narrow; await tick();
    await f.upload(); await f.pull(); await team;
    assert.equal((await planning).complete, true);
    assert.equal(f.uploads.length, 4, 'concurrent scope expansions share one expanded follow-up');
    assert.equal(f.pulls.at(-1).options.includePlanning, true, 'all requested scope expansions finish');
    const external = f.refresh.refreshSharedData('a');
    f.pulls.at(-1).reject(new Error('external download failed')); await external;
    const before = f.pulls.length;
    const automatic = f.runSyncCycle('a', { automatic: true }); await tick(); await f.upload();
    assert.equal(f.pulls.length, before + 1, 'a new download failure invalidates the healthy throttle');
    await f.pull(); await automatic;
  }
  {
    const f = fixture(); f.control.pending = 2; f.control.errors = 1;
    const cycle = f.runSyncCycle('a', { retryErrors: true }); await tick(); await f.upload();
    f.pulls[0].reject(new Error('RPC missing')); const result = await cycle;
    assert.equal(result.complete, false); assert.equal(result.remaining, 3); assert.match(result.download.error, /RPC missing/);
    assert.equal(f.control.pending, 2); assert.equal(f.control.errors, 1);
    assert.equal(f.getIsUnifiedSyncRunning(), false);
    const retry = f.runSyncCycle('a'); await tick(); await f.upload();
    f.pulls[1].reject(Object.assign(new Error('lease busy'), { code: 'SYNC_BUSY' }));
    assert.equal((await retry).reason, 'busy');
    assert.equal(f.getIsUnifiedSyncRunning(), false);
    const queued = f.runSyncCycle('a'); await tick(); await f.upload(); await f.pull();
    assert.equal((await queued).complete, false, 'a successful download cannot turn queued work green');
  }
  {
    const f = fixture(); const old = f.runSyncCycle('a'); await tick(); await f.upload();
    f.control.identity = { userId: 'b', generation: 2 };
    const current = f.runSyncCycle('b');
    await f.pull(); assert.equal((await old).reason, 'session'); await tick();
    assert.equal(f.refresh.getSharedRefreshState().lastSuccessAt, null);
    assert.equal(f.refresh.getSharedRefreshState().warnings.length, 0);
    await f.upload(); assert.equal(f.pulls[1].userId, 'b'); await f.pull(); assert.equal((await current).complete, true);
    assert.equal((await f.runSyncCycle('a')).reason, 'session');
    f.navigator.onLine = false; assert.equal((await f.runSyncCycle('b')).reason, 'offline');
    f.navigator.onLine = true; f.control.legacyBusy = true;
    assert.equal((await f.runSyncCycle('b')).reason, 'busy'); assert.equal(f.pulls.length, 2);
    f.control.legacyBusy = false;
    const blocked = f.runSyncCycle('b'); await tick(); await f.upload(f.uploads.length - 1, { started: false, reason: 'busy' });
    assert.equal((await blocked).started, false); assert.equal(f.pulls.length, 2);
  }
  {
    const f = fixture();
    const stale = f.runSyncCycle('a');
    const manual = f.runSyncCycle('a', { retryErrors: true }); await tick();
    f.control.identity = { userId: 'a', generation: 3 }; // Same account after signing out and back in.
    await f.upload();
    assert.equal((await stale).reason, 'session'); assert.equal((await manual).reason, 'session');
    assert.equal(f.uploads.length, 1); assert.equal(f.pulls.length, 0, 'stale upload never starts a download or retry');
    const offline = f.runSyncCycle('a'); await tick(); f.navigator.onLine = false; await f.upload();
    assert.equal((await offline).complete, false); assert.equal(f.pulls.length, 0);
    f.navigator.onLine = true;
    const failed = assert.rejects(f.runSyncCycle('a'), /upload network/); await tick();
    f.uploads.at(-1).reject(new Error('upload network')); await failed;
    assert.equal(f.getIsUnifiedSyncRunning(), false);
    const session = f.runSyncCycle('a'); await tick(); await f.upload(f.uploads.length - 1, { started: false, reason: 'session' });
    assert.equal((await session).reason, 'session'); assert.equal(f.pulls.length, 0);
  }
  {
    const f = fixture(); f.document.visibilityState = 'hidden'; const stop = f.startUnifiedSync('a', true, true);
    await tick(); assert.equal(f.uploads.length, 0);
    const timer = [...f.intervals.values()][0]; assert.equal(timer.ms, 15000);
    f.document.visibilityState = 'visible'; f.navigator.onLine = false; timer.fn(); await tick(); assert.equal(f.uploads.length, 0);
    f.navigator.onLine = true; f.emit('online'); f.emit('focus'); timer.fn(); await tick(); assert.equal(f.uploads.length, 1);
    await f.upload(); assert.equal(f.timers.size, 0, 'own completion never schedules a recursive cycle');
    await f.pull(); timer.fn(); await tick(); await f.upload(f.uploads.length - 1, { started: true, uploaded: 0 }); assert.equal(f.pulls.length, 1, 'healthy download throttled for 30 seconds');
    f.control.now += 30000; timer.fn(); await tick(); await f.upload(); assert.equal(f.pulls.length, 2);
    await f.pull(); f.emit('offline-sync-finished'); f.emit('offline-sync-finished');
    assert.equal(f.timers.size, 1); assert.equal([...f.timers.values()][0].ms, 50);
    assert.equal(f.uploads.length, 3, 'external event waits for lease release');
    const [id, delay] = [...f.timers.entries()][0]; f.timers.delete(id); delay.fn(); await tick();
    assert.equal(f.uploads.length, 4); await f.upload();
    f.pulls.at(-1).reject(new Error('network failed')); await tick();
    assert.equal(f.getIsUnifiedSyncRunning(), false);
    timer.fn(); await tick(); await f.upload(); assert.equal(f.pulls.length, 4, 'failed download is retried on the next tick');
    await f.pull(); stop();
    assert.equal(f.intervals.size, 0); assert.equal(f.timers.size, 0);
    assert.equal([...f.listeners.values(), ...f.docListeners.values()].every(set => set.size === 0), true);
    const before = f.uploads.length; timer.fn(); await tick(); assert.equal(f.uploads.length, before);
  }
  {
    const { fixture: processorFixture } = require('./test-sync-recovery.cjs');
    const { randomUUID } = require('node:crypto');
    const f = processorFixture({ deniedTable: 'prospects', moduleOverrides: {
      '@/lib/offline/incrementalPull': { pullSharedSnapshot: async () => { throw new Error('RPC unavailable'); } },
    } });
    const id = randomUUID();
    f.db.syncQueue.orderBy = () => ({ toArray: () => f.db.syncQueue.toArray() });
    await f.seed('prospect', 'prospects', 'prospects', { id, commercial_name: 'Retained local sale lead', prospectist_user_id: f.control.userId, status: 'EN_PRUEBA' });
    const cycle = f.load('@/lib/offline/syncCoordinator');
    const result = await cycle.runSyncCycle(f.control.userId, { retryErrors: true });
    assert.equal(result.complete, false); assert.equal(result.remaining, 1); assert.match(result.download.error, /RPC unavailable/);
    const records = await f.db.syncQueue.toArray();
    assert.equal(records.length, 1); assert.notEqual(records[0].status, 'synced');
    assert.equal(records[0].payload.commercial_name, 'Retained local sale lead');
    assert.ok(await f.db.prospects.get(id), 'local capture survives simultaneous upload and download failure');
    assert.equal(f.writes.length, 0);
  }
  {
    const f = fixture(); f.control.extraPending=1;
    const pending=f.runSyncCycle('a'); await tick(); await f.upload(); await f.pull();
    assert.equal((await pending).complete,false,'zero ordinary queue does not hide DENUE pending work');
    const ack=deferred();f.control.extraFlush=()=>ack.promise;
    const finishing=f.runSyncCycle('a');await tick();await f.upload();await f.pull();
    assert.equal(f.getIsUnifiedSyncRunning(),true,'cycle awaits supplemental acknowledgement');
    f.control.extraPending=0;ack.resolve();assert.equal((await finishing).complete,true);
  }
  console.log('PASS: unified cycle coalescing, manual retry intent, scope expansion, account isolation, retained queue, scheduler timing, supplemental acknowledgement and network/visibility guards.');
}
if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { fixture, deferred, tick };
