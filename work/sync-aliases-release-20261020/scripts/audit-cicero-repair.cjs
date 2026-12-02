const fs = require('node:fs');
const path = require('node:path');
const env = {};
for (const file of ['.env', '.env.local']) {
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^([A-Z_]+)=(.*)$/);
    if (match) env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
}
const seller = 'b414788b-c1a5-456a-8e85-ed1cff616d9c';
async function read(resource) {
  const res = await fetch(`${env.VITE_SUPABASE_URL}/rest/v1/${resource}`, {
    headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` },
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`${resource}: ${JSON.stringify(body)}`);
  return body;
}
async function main() {
  const schema = await read('');
  const tables = ['sales', 'visits', 'payments', 'seller_loads', 'route_executions', 'route_closures', 'prospectist_rules', 'prospectist_commission_payments', 'prospects', 'load_plans', 'route_assignments', 'route_plans'];
  const data = {};
  for (const table of tables) {
    const cols = schema.definitions[table].properties;
    const field = cols.seller_id ? 'seller_id' : cols.prospectist_user_id ? 'prospectist_user_id' : cols.user_id ? 'user_id' : null;
    data[table] = await read(`${table}?select=*&${field ? `${field}=eq.${seller}&` : ''}limit=10000`);
  }
  const sales = data.sales.map(row => row.id).join(',');
  data.sale_items = sales ? await read(`sale_items?select=*&sale_id=in.(${sales})&limit=10000`) : [];
  data.schema = Object.fromEntries(['sales', 'sale_items', 'payments', 'visits', 'prospects', 'route_assignments', 'route_executions', 'route_closures', 'route_plans', 'seller_loads'].map(table => [table, schema.definitions[table].properties]));
  const directory = path.resolve('backups');
  fs.mkdirSync(directory, { recursive: true });
  const filename = path.join(directory, `cicero-before-repair-${Date.now()}.json`);
  fs.writeFileSync(filename, JSON.stringify({ capturedAt: new Date().toISOString(), seller, data }, null, 2));
  console.log('Backup:', filename);
  console.log('Counts:', JSON.stringify(Object.fromEntries(Object.entries(data).filter(([, rows]) => Array.isArray(rows)).map(([table, rows]) => [table, rows.length]))));
  console.log('Schema:', JSON.stringify(Object.fromEntries(Object.entries(data.schema).map(([table, props]) => [table, Object.keys(props)]))));
  console.log('Commission payments:', JSON.stringify(data.prospectist_commission_payments));
}
main().catch(err => { console.error(err.message); process.exitCode = 1; });
