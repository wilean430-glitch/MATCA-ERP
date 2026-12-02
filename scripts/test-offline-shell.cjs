const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

async function run() {
  const events = new Map(), workerEvents = new Map(), regEvents = new Map();
  const posts = [];
  let reloads = 0;
  const registration = { waiting: { postMessage: value => posts.push(value) }, update: async () => {}, addEventListener: (name, fn) => regEvents.set(name, fn) };
  const win = { addEventListener: (name, fn) => events.set(name, fn), removeEventListener() {}, dispatchEvent() {}, location: { reload: () => reloads++ } };
  const sw = { register: async () => registration, controller: {}, addEventListener: (name, fn) => workerEvents.set(name, fn) };
  const module = { exports: {} };
  const source = fs.readFileSync('src/lib/pwa/registerPwa.ts', 'utf8').replace('import.meta.env.DEV', 'false');
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText,
    { exports: module.exports, navigator: { serviceWorker: sw, onLine: true }, window: win, document: { visibilityState: 'visible', addEventListener() {} }, CustomEvent: class {} });
  module.exports.registerMatcaPwa();
  events.get('load')();
  for (let i = 0; i < 5; i++) await Promise.resolve();
  assert.equal(posts.length, 0, 'a discovered update never activates itself during capture');
  workerEvents.get('controllerchange')();
  assert.equal(reloads, 0, 'another tab updating does not reload this tab');
  module.exports.applyMatcaPwaUpdate(registration);
  assert.equal(posts[0].type, 'SKIP_WAITING');
  workerEvents.get('controllerchange')(); workerEvents.get('controllerchange')();
  assert.equal(reloads, 1, 'explicit update reloads once');

  const callbacks = new Map(), cached = [], removed = [];
  let skipWaiting = 0;
  const worker = { location: { origin: 'https://matca.test' }, addEventListener: (name, fn) => callbacks.set(name, fn), skipWaiting: () => skipWaiting++, clients: { claim: async () => {} } };
  const shell = fs.readFileSync('public/sw.js', 'utf8').replace('const BUILD_ASSETS = [];', 'const BUILD_ASSETS = ["/assets/app.js","/assets/app.css"];');
  const cache = { addAll: async urls => cached.push(...urls), match: async () => new Response('offline shell') };
  vm.runInNewContext(shell, { self: worker, caches: { open: async () => cache, keys: async () => ['matca-erp-ancient-static', 'matca-erp-previous-static'], delete: async name => removed.push(name), match: cache.match }, fetch: async () => { throw new Error('offline'); }, URL, Response, AbortController, setTimeout, clearTimeout });
  let waiting;
  callbacks.get('install')({ waitUntil: promise => { waiting = promise; } });
  await waiting;
  assert.ok(cached.includes('/assets/app.js') && cached.includes('/assets/app.css'), 'offline install includes JS and CSS, not only HTML');
  assert.equal(skipWaiting, 0);
  callbacks.get('activate')({ waitUntil: promise => { waiting = promise; } });
  await waiting;
  assert.deepEqual(removed, ['matca-erp-ancient-static'], 'previous open-tab assets are retained');
  let response;
  callbacks.get('fetch')({ request: { method: 'GET', url: 'https://matca.test/prospectos', mode: 'navigate', headers: new Headers() }, respondWith: promise => { response = promise; } });
  assert.equal(await (await response).text(), 'offline shell');
  const dist = fs.existsSync('dist/sw.js') ? fs.readFileSync('dist/sw.js', 'utf8') : '';
  assert.ok(dist.includes('const BUILD_ASSETS = ["'), 'run npm run build first: compiled offline shell must contain its asset list');
  {
    const builtAssets = JSON.parse(dist.match(/const BUILD_ASSETS = (\[[^;]+\]);/)[1]);
    assert.ok(builtAssets.some(file => file.endsWith('.js')) && builtAssets.some(file => file.endsWith('.css')));
    for (const file of builtAssets) assert.ok(fs.existsSync('dist' + file), `missing offline asset ${file}`);
  }
  console.log('PASS: explicit-only app updates, no reload of other tabs, complete offline assets and offline deep-link fallback.');
}
run().catch(error => { console.error(error); process.exitCode = 1; });
