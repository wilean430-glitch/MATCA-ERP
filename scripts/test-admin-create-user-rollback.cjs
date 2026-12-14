const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const freshUser = '00000000-0000-4000-8000-000000000001';
const freshOperator = '00000000-0000-4000-8000-000000000002';
const existingUser = 'existing-user';
const existingOperator = 'existing-operator';
const password = 'synthetic-test-password';
const source = fs.readFileSync('supabase/functions/admin-create-user/index.ts', 'utf8');
// No native Deno is installed. Check the real handler with a minimal Deno declaration
// and the local Supabase SDK types; the handler itself also runs below with fake clients.
function checkHandlerTypes() {
  const path = require('node:path');
  const target = path.resolve('supabase/functions/admin-create-user/index.ts');
  const denoTypes = path.resolve('scripts/__admin_create_user_deno_test__.d.ts');
  const adminAuth = path.resolve('supabase/functions/_shared/adminAuth.ts');
  const virtual = new Map([
    [denoTypes, 'declare const Deno: {serve(handler: (req: Request) => Promise<Response>): void};'],
    [adminAuth, "import type {SupabaseClient} from '@supabase/supabase-js'; export declare function requireAdmin(req: Request): Promise<{supabase: SupabaseClient}>;"],
  ]);
  const options = { strict: true, noEmit: true, skipLibCheck: true, allowImportingTsExtensions: true,
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'] };
  const host = ts.createCompilerHost(options), read = host.readFile, exists = host.fileExists;
  host.readFile = file => virtual.get(path.resolve(file)) ?? read(file);
  host.fileExists = file => virtual.has(path.resolve(file)) || exists(file);
  const diagnostics = ts.getPreEmitDiagnostics(ts.createProgram([target, denoTypes], options, host));
  assert.equal(diagnostics.length, 0, ts.formatDiagnostics(diagnostics, {
    getCurrentDirectory: () => process.cwd(), getCanonicalFileName: file => file, getNewLine: () => '\n',
  }));
}
checkHandlerTypes();

const compiled = ts.transpileModule(source, { reportDiagnostics: true, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
assert.equal(compiled.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error).length ?? 0, 0, 'Edge handler syntax must compile');
const code = compiled.outputText;
const corsCode = ts.transpileModule(fs.readFileSync('supabase/functions/_shared/cors.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const corsModule = { exports: {} };
vm.runInNewContext(corsCode, { exports: corsModule.exports, Response });
let scenarios = 0;
async function scenario({ partner = true, fault, cleanupFault, denyAdmin = false, exhaustedCodes = false, method = 'POST', payload = {} } = {}) {
  const tables = {
    user_profiles: [{ user_id: existingUser }], user_roles: [{ user_id: existingUser, role_id: 'old' }],
    user_operator_memberships: [{ user_id: existingUser, operator_id: existingOperator, is_primary: true }],
    operators: [{ id: existingOperator, code: 'EXISTING' }], roles: [{ id: 'role', name: partner ? 'Socio' : 'Prospector', deleted_at: null }],
  };
  const auth = new Set([existingUser]); const calls = []; let faultUsed = false;
  const same = (row, filters) => filters.every(([key, value]) => row[key] === value);
  async function perform(table, action, filters, data, single) {
    const stage = table + '.' + action; calls.push(stage);
    const fail = action === 'delete' ? cleanupFault : !faultUsed && fault;
    const matches = fail && fail.stage === stage;
    function failure() { if (fail.throw) throw new Error('Injected ' + stage); return { data: null, error: { message: 'Injected ' + stage } }; }
    if (matches && !fail.after) { if (action !== 'delete') faultUsed = true; return failure(); }
    let result;
    if (action === 'select') result = table === 'operators' && exhaustedCodes ? [{id:existingOperator}] : tables[table].filter(row => same(row, filters));
    if (action === 'insert') { const row = { id: table === 'operators' ? freshOperator : 'generated', ...data }; tables[table].push(row); result = [row]; }
    if (action === 'update') { result = tables[table].filter(row => same(row, filters)); result.forEach(row => Object.assign(row, data)); }
    if (action === 'delete') { result = tables[table].filter(row => same(row, filters)); tables[table] = tables[table].filter(row => !same(row, filters)); }
    if (matches) { if (action !== 'delete') faultUsed = true; return failure(); }
    return { data: single ? result[0] ?? null : result, error: null };
  }
  const client = {
    from(table) {
      let action = 'select', data, single = false; const filters = [];
      const query = {
        select() { return query; }, eq(key, value) { filters.push([key, value]); return query; },
        is(key, value) { filters.push([key, value]); return query; }, limit() { return query; },
        insert(value) { action = 'insert'; data = value; return query; }, update(value) { action = 'update'; data = value; return query; },
        delete() { action = 'delete'; return query; }, maybeSingle() { single = true; return query; }, single() { single = true; return query; },
        then(resolve, reject) { return perform(table, action, filters, data, single).then(resolve, reject); },
      }; return query;
    },
    auth: { admin: {
      async createUser() { calls.push('auth.create'); if (fault?.stage === 'auth.create') return { data: { user: null }, error: { message: 'Auth create failed' } }; auth.add(freshUser); return { data: { user: { id: freshUser } }, error: null }; },
      async deleteUser(id) { calls.push('auth.delete'); assert.equal(id, freshUser); if (cleanupFault?.stage === 'auth.delete') { if (cleanupFault.throw) throw Error('Injected auth.delete'); return { error: { message: 'Injected auth.delete' } }; } auth.delete(id); return { error: null }; },
    } },
  };
  let handler; const exports = {};
  vm.runInNewContext(code, { exports, Response, Error, crypto: { randomUUID: () => freshOperator }, Deno: { serve(fn) { handler = fn; } }, require(name) {
    if (name.endsWith('/cors.ts')) return corsModule.exports;
    if (name.endsWith('/adminAuth.ts')) return { requireAdmin: async () => { if (denyAdmin) throw Error('Admin required'); return { supabase: client }; } };
    throw Error('Unexpected dependency ' + name);
  } });
  const body = { email: 'fake@example.invalid', password, full_name: 'Fake User', role_id: 'role', ...(partner ? { partner_operator: { name: 'Fake Partner', code: 'FAKE' } } : {}), ...payload };
  const response = await handler(new Request('https://test.invalid/admin-create-user', { method, ...(method === 'POST' ? { body: JSON.stringify(body) } : {}) }));
  const text = await response.text(); assert(!text.includes(password), 'Never expose password');
  const result = method === 'OPTIONS' ? text : JSON.parse(text);
  assert(auth.has(existingUser));
  for (const table of ['user_profiles', 'user_roles', 'user_operator_memberships']) assert(tables[table].some(row => row.user_id === existingUser), 'Existing ' + table + ' preserved');
  assert(tables.operators.some(row => row.id === existingOperator)); scenarios++;
  return { response, result, tables, auth, calls };
}
(async () => {
  for (const partner of [false, true]) { const r = await scenario({ partner }); assert.equal(r.response.status, 200); assert.equal(r.result.user_id, freshUser); assert.equal(r.result.operator_id, partner ? freshOperator : null); assert(r.auth.has(freshUser)); assert(!r.calls.includes('auth.delete')); }
  for (const options of [{ method: 'GET' }, { method: 'OPTIONS' }, { denyAdmin: true }, { payload: { email: '' } }, { payload: { partner_operator: null } }, { fault: { stage: 'roles.select', throw: true } }, { fault: { stage: 'auth.create' } }]) { const r = await scenario(options); assert(!r.calls.includes('auth.delete')); assert(!r.auth.has(freshUser)); }
  for (const stage of ['user_profiles.insert', 'user_roles.insert', 'operators.select', 'operators.insert', 'user_operator_memberships.update', 'user_operator_memberships.insert']) {
    for (const throwing of [false, true]) {
      const r = await scenario({ fault: { stage, throw: throwing, after: stage.endsWith('.insert') } });
      assert.equal(r.response.status, 400, stage); assert(!r.auth.has(freshUser), stage + ' auth cleaned');
      for (const table of ['user_profiles', 'user_roles', 'user_operator_memberships']) assert(!r.tables[table].some(row => row.user_id === freshUser), stage + ' orphan in ' + table);
      assert(!r.tables.operators.some(row => row.id === freshOperator), stage + ' operator cleaned');
      assert.deepEqual(r.calls.filter(call => call.endsWith('.delete')).slice(0, 3), ['user_operator_memberships.delete', 'user_roles.delete', 'user_profiles.delete']);
      assert.equal(r.calls.at(-1), 'auth.delete', 'Auth is deleted last');
    }
  }
  {
    const r = await scenario({ exhaustedCodes: true });
    assert.equal(r.response.status, 400); assert(r.result.error.includes('codigo unico'));
    assert(!r.auth.has(freshUser));
    for (const table of ['user_profiles', 'user_roles', 'user_operator_memberships']) assert(!r.tables[table].some(row => row.user_id === freshUser));
    assert.equal(r.calls.filter(call => call === 'operators.select').length, 100);
    assert(!r.calls.includes('operators.delete'), 'Never delete an existing operator after code exhaustion');
  }
  for (const stage of ['user_operator_memberships.delete', 'user_roles.delete', 'user_profiles.delete', 'operators.delete', 'auth.delete']) for (const throwing of [false, true]) {
    const r = await scenario({ fault: { stage: 'user_operator_memberships.insert', after: true }, cleanupFault: { stage, throw: throwing } });
    assert.equal(r.response.status, 400); assert(r.result.error.includes('Injected ' + stage), 'Cleanup error must be visible');
    assert(Array.isArray(r.result.rollback_errors) && r.result.rollback_errors.length === 1);
    assert.equal(r.calls.at(-1), 'auth.delete', 'Continue cleanup after errors');
  }
  console.log(`PASS admin-create-user: ${scenarios} isolated handler scenarios; partial writes, thrown errors, reverse cleanup, cleanup failures, success, existing rows preserved`);
})().catch(error => { console.error(error); process.exitCode = 1; });
