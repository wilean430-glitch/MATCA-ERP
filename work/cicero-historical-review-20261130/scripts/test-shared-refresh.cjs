const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const tick = () => new Promise(resolve => setImmediate(resolve));

async function run() {
  let identity = { userId: 'seller-a', generation: 1 };
  const calls = [], listeners = new Map(), navigator = { onLine: true };
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync('src/lib/offline/sharedRefresh.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  vm.runInNewContext(code, {
    exports: module.exports, navigator, CustomEvent: class { constructor(type) { this.type = type; } },
    window: { dispatchEvent() {}, setInterval() { return 1; }, clearInterval() {},
      addEventListener: (event, handler) => listeners.set(event, handler), removeEventListener: event => listeners.delete(event) },
    document: { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} },
    require: name => {
      if (name.endsWith('/syncIdentity')) return { getSyncIdentity: () => ({ ...identity }), assertSyncIdentity: expected => { if (expected.generation !== identity.generation) throw new Error('stale account'); } };
      if (name.endsWith('/incrementalPull')) return { pullSharedSnapshot: (userId, options) => { const request = deferred(); calls.push({ userId, options, ...request }); return request.promise; } };
      throw new Error(name);
    },
  });
  const refresh = module.exports;
  const initial = refresh.refreshSharedData('seller-a');
  const duplicate = refresh.refreshSharedData('seller-a');
  assert.equal(calls.length, 1);
  calls[0].resolve({ warnings: ['seller-a warning'] });
  await Promise.all([initial, duplicate]);
  assert.ok(refresh.getSharedRefreshState().lastSuccessAt);

  const oldRequest = assert.rejects(refresh.refreshSharedData('seller-a', true), /stale account/);
  identity = { userId: 'seller-b', generation: 2 };
  navigator.onLine = false;
  const offline = await refresh.refreshSharedData('seller-b');
  assert.equal(offline.userId, 'seller-b');
  assert.equal(offline.lastSuccessAt, null, 'new account must not inherit the prior successful refresh');
  assert.equal(offline.warnings.length, 0);
  calls[1].reject(new Error('old account failure'));
  await oldRequest;
  assert.equal(refresh.getSharedRefreshState().error, null, 'late failure cannot appear in the new account');

  navigator.onLine = true;
  const small = refresh.refreshSharedData('seller-b');
  const expanded = refresh.refreshSharedData('seller-b', true, true);
  calls[2].resolve({}); await small; await tick();
  assert.equal(calls.length, 4, 'a narrow in-flight refresh cannot satisfy a requested team/planning refresh');
  assert.equal(calls[3].options.includePlanning, true);
  assert.equal(calls[3].options.includeTeam, true);
  calls[3].resolve({}); await expanded;

  const stop = refresh.startSharedRefresh('seller-b', true, true);
  assert.equal(calls.length, 4, 'startup respects the recent successful download');
  listeners.get('offline-sync-finished')();
  assert.equal(calls.length, 5, 'finishing uploads refreshes shared data without waiting a minute');
  calls[4].resolve({}); await tick();
  stop(); assert.equal(listeners.size, 0);

  const pending = assert.rejects(refresh.refreshSharedData('seller-b', true), /stale account/);
  const queued = assert.rejects(refresh.refreshSharedData('seller-b', true, true), /stale account/);
  identity = { userId: 'seller-c', generation: 3 };
  calls[5].resolve({ warnings: ['private warning'] });
  await Promise.all([pending, queued]);
  assert.equal(calls.length, 6, 'a request queued by the previous account is abandoned');
  assert.equal(refresh.getSharedRefreshState().userId, 'seller-c');
  assert.equal(refresh.getSharedRefreshState().lastSuccessAt, null);
  console.log('PASS: refresh coalescing, role scope expansion, upload completion refresh and account-switch isolation online/offline.');
}
run().catch(error => { console.error(error); process.exitCode = 1; });
