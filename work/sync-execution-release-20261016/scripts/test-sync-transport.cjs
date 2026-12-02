const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

async function run() {
  const module = { exports: {} }, timers = new Map();
  let timerId = 0, fetchCalls = 0, immediate = false;
  const context = {
    exports: module.exports, AbortController, DOMException, Request, Response, URL, Promise,
    setTimeout: (callback, delay) => { assert.equal(delay, 25000); timers.set(++timerId, callback); return timerId; },
    clearTimeout: id => timers.delete(id),
    fetch: async (_input, init) => {
      fetchCalls++;
      if (immediate) return new Response('ok');
      return new Promise((_resolve, reject) => {
        if (init.signal.aborted) reject(init.signal.reason);
        else init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
      });
    },
  };
  const code = ts.transpileModule(fs.readFileSync('src/lib/supabase/boundedFetch.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  vm.runInNewContext(code, context);
  const request = module.exports.boundedFetch('https://local.test', { method: 'POST', body: '{}' });
  [...timers.values()][0]();
  await assert.rejects(request, { name: 'TimeoutError' });
  assert.equal(fetchCalls, 1, 'transport never blindly retries a write after timeout');
  assert.equal(timers.size, 0);
  const controller = new AbortController();
  const cancelled = module.exports.boundedFetch('https://local.test', { signal: controller.signal });
  controller.abort();
  await assert.rejects(cancelled, { name: 'AbortError' });
  assert.equal(timers.size, 0);
  immediate = true;
  assert.equal(await (await module.exports.boundedFetch('https://local.test')).text(), 'ok');
  assert.equal(timers.size, 0, 'successful requests release their timeout too');
  console.log('PASS: bounded network timeout, caller cancellation, no blind POST retry and timer cleanup.');
}
run().catch(error => { console.error(error); process.exitCode = 1; });
