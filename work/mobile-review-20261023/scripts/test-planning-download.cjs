const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function fixture(mode) {
  const modules = new Map();
  const calls = [];
  let localReads = 0;
  const rows = Array.from({ length: 6001 }, (_, id) => ({ id: String(id) }));
  const supabase = { from(table) { return { select() { return this; }, order(field) {
    assert.equal(field, 'id'); return this;
  }, async range(from, to) {
    calls.push({ table, from, to });
    if (from === 500 && mode === 'account-change') load('@/lib/offline/syncIdentity').setSyncIdentity('other-user');
    if (from === 500 && mode === 'page-error') return { data: null, error: new Error('Offline') };
    return { data: rows.slice(from, to + 1), error: null };
  } }; } };
  function load(name) {
    if (name === '@/domain/products/productsApi') return {};
    if (name === '@/lib/offline/localWarehouseRepository') return {};
    if (name === '@/lib/supabase/client') return { supabase };
    if (name === '@/lib/offline/db') return { offlineDb: { table() { return { async toArray() {
      localReads++; return [{ id: 'complete-local-backup' }];
    } }; } } };
    if (modules.has(name)) return modules.get(name);
    const exports = {};
    modules.set(name, exports);
    const source = fs.readFileSync(path.join(__dirname, '..', 'src', name.slice(2) + '.ts'), 'utf8');
    const code = ts.transpileModule(source, { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    } }).outputText;
    vm.runInNewContext(code + (name.endsWith('/planningService') ? '\nexports.testFetchRows = fetchRows;' : ''), { exports, require: load });
    return exports;
  }
  load('@/lib/offline/syncIdentity').setSyncIdentity('qa-user');
  return { fetch: load('@/features/planning/planningService').testFetchRows, calls, localReads: () => localReads };
}

(async () => {
  const complete = fixture();
  const result = await complete.fetch('sales', 'sales');
  assert.equal(result.rows.length, 6001, 'planning includes data beyond the former 5000 cap');
  assert.equal(result.source, 'supabase');
  assert.equal(complete.calls.length, 13);
  assert.equal(complete.calls[12].from, 6000);
  const failed = fixture('page-error');
  const fallback = await failed.fetch('sales', 'sales');
  assert.equal(fallback.source, 'indexeddb');
  assert.equal(fallback.rows.length, 1, 'partial remote pages must not contaminate the fallback');
  assert.equal(fallback.rows[0].id, 'complete-local-backup');
  const switched = fixture('account-change');
  await assert.rejects(switched.fetch('sales', 'sales'), error => error.code === 'SYNC_SESSION_CHANGED');
  assert.equal(switched.localReads(), 0, 'session change must not fall back to previous account data');
  console.log('PASS: planning complete 6001-row downloads, whole-cache fallback on page failure and session-change rejection. No remote writes.');
})().catch(error => { console.error(error); process.exitCode = 1; });
