import fs from 'node:fs';
import { parseEnv } from 'node:util';
import { createHash } from 'node:crypto';

const env = { ...parseEnv(fs.readFileSync('.env', 'utf8')), ...parseEnv(fs.readFileSync('.env.local', 'utf8')) };
const headers = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` };
async function read(path) {
  const response = await fetch(`${env.VITE_SUPABASE_URL}/rest/v1/${path}`, { method: 'GET', headers, signal: AbortSignal.timeout(25000) });
  if (!response.ok) throw new Error(`Read failed: ${path.split('?')[0]} ${response.status}`);
  return response.json();
}
async function rows(table) {
  const result = [];
  for (let offset = 0; ; offset += 500) {
    const page = await read(`${table}?select=*&order=id&limit=500&offset=${offset}`);
    result.push(...page);
    if (page.length < 500) return result;
  }
}
const schema = await read('');
const tables = ['products', 'sales', 'sale_items', 'payments', 'seller_loads', 'seller_load_items', 'seller_journeys', 'route_closures', 'route_receptions', 'movements', 'prospectist_commission_payments', 'operator_inventory_stock', 'operator_inventory_movements'];
const snapshot = {};
for (const table of tables) snapshot[table] = await rows(table);
const missing = ['smart_production_orders', 'smart_production_order_items', 'route_load_proposals', 'route_load_proposal_items'].filter(table => !schema.definitions[table]);
const active = rows => rows.filter(row => !row.deleted_at && !row.superseded_by);
const sales = active(snapshot.sales);
const items = active(snapshot.sale_items);
const noLines = sales.filter(sale => !items.some(item => item.sale_id === sale.id));
const byVisit = new Map();
for (const sale of sales) byVisit.set(sale.visit_id, [...(byVisit.get(sale.visit_id) ?? []), sale.id]);
const products = active(snapshot.products);
const report = {
  auditedAt: new Date().toISOString(), readOnly: true, missingTables: missing,
  tables: Object.fromEntries(tables.map(table => [table, { rows: snapshot[table].length, sha256: createHash('sha256').update(JSON.stringify(snapshot[table])).digest('hex') }])),
  salesWithoutLines: noLines.map(sale => ({ id: sale.id, total: sale.total })),
  duplicateVisitSales: [...byVisit].filter(([, ids]) => ids.length > 1),
  productQuantities: products.map(product => ({ id: product.id, sku: product.sku, quantity: product.current_stock,
    operatorQuantity: snapshot.operator_inventory_stock.filter(row => row.product_id === product.id && row.owner_operator_id === product.owner_operator_id && row.custodian_operator_id === product.owner_operator_id).reduce((sum, row) => sum + Number(row.quantity), 0) })),
  commissionPayments: snapshot.prospectist_commission_payments.map(row => ({ id: row.id, user_id: row.user_id, paid: row.paid_amount, requested: row.requested_amount })),
};
// Audit output contains business data, never access tokens. Keep it outside git.
if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ report, snapshot }, null, 2));
console.log(JSON.stringify(report, null, 2));
