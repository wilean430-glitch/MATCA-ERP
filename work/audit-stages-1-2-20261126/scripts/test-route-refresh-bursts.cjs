const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
function scenario(base) {
  const text = fs.readFileSync(base + '/src/pages/RouteExecutionPage.tsx', 'utf8');
  const source = ts.createSourceFile('page.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let callback;
  function visit(node) {
    if (ts.isCallExpression(node) && node.expression.getText(source) === 'useEffect'
      && node.arguments[0]?.getText(source).includes('const refreshRouteWhenOnline')) callback = node.arguments[0].getText(source);
    ts.forEachChild(node, visit);
  }
  visit(source); assert.ok(callback);
  const listeners = new Map(), docListeners = new Map(), timers = new Map(), intervals = new Map(), calls = [];
  let serial = 0;
  const events = map => ({ addEventListener: (name, fn) => map.set(name, fn), removeEventListener: name => map.delete(name) });
  const window = { ...events(listeners), setTimeout: (fn, delay) => { const id = ++serial; timers.set(id, { fn, delay }); return id; }, clearTimeout: id => timers.delete(id),
    setInterval: (fn, delay) => { const id = ++serial; intervals.set(id, { fn, delay }); return id; }, clearInterval: id => intervals.delete(id) };
  const document = { ...events(docListeners), visibilityState: 'visible' }, navigator = { onLine: true };
  const compiled = ts.transpileModule('const effect = ' + callback + '; effect;', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const effect = vm.runInNewContext(compiled, { window, document, navigator, loadRoute: value => { calls.push(value === undefined ? true : value); } });
  const stop = effect();
  const flush = () => { for (const [id, timer] of [...timers]) { timers.delete(id); timer.fn(); } };
  for (let i = 0; i < 15; i++) listeners.get('offline-data-refreshed')();
  flush(); const burst = calls.length;
  if (base.includes('ui-refresh')) {
    assert.equal(burst, 1); assert.equal(calls[0], true);
    listeners.get('focus')(); listeners.get('online')(); docListeners.get('visibilitychange')(); flush();
    assert.equal(calls.length, 2); assert.equal(calls[1], true, 'Mixed events retain the immediate local-first read');
    navigator.onLine = false; listeners.get('focus')(); flush(); assert.equal(calls.length, 2);
    navigator.onLine = true; document.visibilityState = 'hidden'; docListeners.get('visibilitychange')(); flush(); assert.equal(calls.length, 2);
    document.visibilityState = 'visible'; listeners.get('focus')(); stop(); flush(); assert.equal(calls.length, 2, 'Unmount discards a scheduled read');
  } else stop();
  assert.equal(listeners.size + docListeners.size + timers.size + intervals.size, 0);
  return burst;
}
const before = scenario('work/local-cache-review-20261106'), after = scenario('work/ui-refresh-review-20261107');
assert.equal(before, 15); assert.equal(after, 1);
fs.writeFileSync('outputs/ui-refresh-review-20261107/route-events.json', JSON.stringify({ passed: true, scenario: '15 consecutive data-refreshed events; actual route effect with controlled event loop', before, after, guards: ['local-first priority', 'online and visible remote refresh', 'unmount cleanup'], businessWrites: 0 }, null, 2));
console.log('PASS actual route refresh effect: 15 consecutive notifications become one local-first read; online/visibility/unmount guards retained');
