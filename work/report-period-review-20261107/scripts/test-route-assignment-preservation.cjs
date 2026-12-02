const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const vm = require('node:vm');
function fixture(rpcError = { code: 'PGRST202', message: 'RPC not installed' }) {
  const tables = {
    routes: [
      { id: 'monday', owner_operator_id: 'operator', default_seller_id: 'seller' },
      { id: 'wednesday', owner_operator_id: 'operator', default_seller_id: 'seller' },
      { id: 'foreign', owner_operator_id: 'other', default_seller_id: 'seller' },
    ],
    route_assignments: [
      { id: 'old-monday', route_id: 'monday', user_id: 'seller', assigned_date: '2026-10-12', is_active: true },
      { id: 'old-wednesday', route_id: 'wednesday', user_id: 'seller', assigned_date: '2026-10-14', is_active: true },
      { id: 'today-other', route_id: 'wednesday', user_id: 'seller', assigned_date: '2026-10-16', is_active: true },
    ],
    user_operator_memberships: [{ id: 'membership', user_id: 'seller', operator_id: 'operator', active: true }],
    user_roles: [{ user_id: 'seller', deleted_at: null, roles: { name: 'Prospector' } }],
  };
  const writes = [];
  const supabase = { rpc: async () => ({ error: rpcError }), from(table) {
    const filters = []; let operation = 'select', values, single = false;
    const query = {
      select: () => query, eq: (key, value) => { filters.push(row => row[key] === value); return query; },
      is: (key, value) => { filters.push(row => (row[key] ?? null) === value); return query; },
      in: (key, values) => { filters.push(row => values.includes(row[key])); return query; },
      limit: () => query, maybeSingle: () => { single = true; return query; },
      update: value => { operation = 'update'; values = value; return query; },
      insert: value => { operation = 'insert'; values = value; return query; },
      then(resolve, reject) { return Promise.resolve().then(() => {
        const rows = tables[table].filter(row => filters.every(filter => filter(row)));
        if (operation === 'update') { for (const row of rows) Object.assign(row, values); writes.push({ table, values, ids: rows.map(row => row.id) }); }
        if (operation === 'insert') { tables[table].push({ id: 'insert-' + writes.length, ...values }); writes.push({ table, values }); }
        return { error: null, data: single ? rows[0] ?? null : rows };
      }).then(resolve, reject); },
    };
    return query;
  } };
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync('src/domain/routes/routeAssignments.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports: module.exports, require(name) {
    if (name.endsWith('/supabase/client')) return { supabase };
    if (name.endsWith('/routeExecution')) return { getTodayDateKey: () => '2026-10-16' };
    if (name.endsWith('/routeOwnership')) return { applyRouteOwnerScope: query => query };
    throw Error('Unexpected dependency: ' + name);
  } });
  return { ...module.exports, tables, writes };
}
async function run() {
  const f = fixture();
  const otherRoutes = JSON.stringify(f.tables.routes.filter(row => row.id !== 'monday'));
  const history = JSON.stringify(f.tables.route_assignments.filter(row => row.assigned_date !== '2026-10-16'));
  await f.assignSellerToRoute('monday', 'seller', '2026-10-16');
  assert.equal(JSON.stringify(f.tables.routes.filter(row => row.id !== 'monday')), otherRoutes, 'assigning Monday must not remove Wednesday or another operator fixed responsibility');
  assert.equal(JSON.stringify(f.tables.route_assignments.filter(row => row.assigned_date !== '2026-10-16')), history, 'historical assignments stay untouched');
  let active = f.tables.route_assignments.filter(row => row.is_active && row.assigned_date === '2026-10-16');
  assert.equal(active.length, 1); assert.equal(active[0].route_id, 'monday');
  await f.assignSellerToRoute('monday', 'seller', '2026-10-16');
  active = f.tables.route_assignments.filter(row => row.is_active && row.assigned_date === '2026-10-16');
  assert.equal(active.length, 1, 'explicit retry keeps just one active daily assignment');
  assert.ok(!f.writes.some(write => write.table === 'routes' && write.values.default_seller_id === null));
  const denied = fixture({ code: '42501', message: 'Denied' });
  await assert.rejects(denied.assignSellerToRoute('monday', 'seller'), error => error.code === '42501');
  assert.equal(denied.writes.length, 0, 'authorization failures never activate the legacy fallback');
  console.log('PASS: legacy assignment retains other fixed routes and dates, daily exclusivity and explicit retry; permission failures never fall back. No production writes.');
}
run().catch(error => { console.error(error); process.exitCode = 1; });
