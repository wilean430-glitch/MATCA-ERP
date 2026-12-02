import fs from 'node:fs';
import { parseEnv } from 'node:util';

const env = { ...parseEnv(fs.readFileSync('.env', 'utf8')), ...parseEnv(fs.readFileSync('.env.local', 'utf8')) };
async function read(path, key) {
  const response = await fetch(`${env.VITE_SUPABASE_URL}/rest/v1/${path}`, {
    method: 'GET', headers: { apikey: key, ...(key.split('.').length === 3 ? { Authorization: `Bearer ${key}` } : {}) }, signal: AbortSignal.timeout(25000),
  });
  const body = await response.json();
  return { status: response.status, body };
}
const { status, body: schema } = await read('', env.SUPABASE_SERVICE_ROLE_KEY);
if (status !== 200) throw new Error(`Schema GET failed (${status})`);
const names = ['production_orders', 'production_order_items', 'recipes', 'recipe_items', 'recipe_ingredients',
  'purchase_orders', 'purchase_order_items', 'smart_production_orders', 'smart_production_order_items',
  'route_load_proposals', 'route_load_proposal_items', 'sales', 'sale_items', 'payments', 'movements',
  'seller_loads', 'seller_journeys', 'route_executions', 'route_closures', 'route_closure_items',
  'route_receptions', 'route_reception_items', 'prospectist_commission_payments'];
const tables = Object.fromEntries(names.map(name => [name, schema.definitions?.[name] ? {
  required: schema.definitions[name].required ?? [],
  columns: Object.fromEntries(Object.entries(schema.definitions[name].properties ?? {}).map(([column, spec]) => [column, {
    type: spec.type, format: spec.format, default: spec.default, enum: spec.enum,
  }])),
} : null]));
const anonymousReads = [];
for (const table of ['sales', 'payments', 'seller_journeys', 'prospectist_commission_payments']) {
  const result = await read(`${table}?select=id&limit=1`, env.VITE_SUPABASE_ANON_KEY);
  anonymousReads.push({ table, status: result.status, visibleRows: Array.isArray(result.body) ? result.body.length : null });
}
const requiredForSync = {
  smart_production_orders: ['id', 'status'], smart_production_order_items: ['id', 'production_order_id'],
  route_load_proposals: ['id', 'production_order_id'], route_load_proposal_items: ['id', 'proposal_id'],
  route_closures: ['daily_closure_status', 'daily_closure_closed_at', 'daily_closure_closed_by', 'daily_closure_received_cash',
    'daily_closure_cash_difference', 'daily_closure_justification', 'daily_closure_snapshot'],
  route_closure_items: ['quantity'],
  route_receptions: ['route_closure_id', 'supervisor_id', 'cash_expected', 'cash_received'],
  route_reception_items: ['route_reception_id', 'product_id', 'expected_quantity', 'received_quantity'],
};
const releaseBlockers = [
  ...anonymousReads.filter(result => result.visibleRows > 0).map(result => ({ code: 'ANONYMOUS_DATA_VISIBLE', table: result.table })),
  ...Object.entries(requiredForSync).flatMap(([table, required]) => {
    if (!tables[table]) return [{ code: 'MISSING_TABLE', table }];
    const missing = required.filter(column => !(column in tables[table].columns));
    return missing.length ? [{ code: 'MISSING_COLUMNS', table, columns: missing }] : [];
  }),
];
const report = { auditedAt: new Date().toISOString(), readOnly: true, tables, anonymousReads, releaseBlockers,
  rpcNames: Object.keys(schema.paths ?? {}).filter(path => path.startsWith('/rpc/')).map(path => path.slice(5)) };
if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(report, null, 2));
console.log(JSON.stringify({ ...report, tables: Object.fromEntries(Object.entries(tables).map(([name, spec]) => [name, spec ? { required: spec.required, columns: Object.keys(spec.columns) } : null])) }, null, 2));
