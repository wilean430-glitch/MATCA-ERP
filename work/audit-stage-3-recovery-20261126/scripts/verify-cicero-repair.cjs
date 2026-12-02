const fs = require('node:fs');
const assert = require('node:assert/strict');
const env = {};
for (const file of ['.env', '.env.local']) {
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^([A-Z_]+)=(.*)$/);
    if (match) env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
}
const before = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const seller = before.seller;
async function read(table, filter = '') {
  const response = await fetch(`${env.VITE_SUPABASE_URL}/rest/v1/${table}?select=*&${filter}&limit=10000`, {
    headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` },
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`${table}: ${JSON.stringify(data)}`);
  return data;
}
const sorted = rows => rows.slice().sort((a, b) => a.id.localeCompare(b.id));
const inPeriod = row => row.sold_at >= '2026-10-06T06:00:00.000Z' && row.sold_at < '2026-10-07T06:00:00.000Z';
async function main() {
  const sales = await read('sales', `seller_id=eq.${seller}`);
  const allIds = sales.map(row => row.id).join(',');
  const items = await read('sale_items', `sale_id=in.(${allIds})`);
  const live = sales.filter(row => inPeriod(row) && !row.deleted_at);
  const liveIds = new Set(live.map(row => row.id));
  const liveItems = items.filter(row => liveIds.has(row.sale_id) && !row.deleted_at);
  assert.equal(live.length, 11);
  assert.equal(new Set(live.map(row => row.visit_id)).size, 11);
  assert.equal(live.reduce((sum, row) => sum + Number(row.total), 0), 2106);
  assert.equal(liveItems.reduce((sum, row) => sum + Number(row.quantity), 0), 162);
  assert.equal(liveItems.reduce((sum, row) => sum + Number(row.subtotal), 0), 2106);
  for (const sale of live) {
    const lines = liveItems.filter(row => row.sale_id === sale.id);
    assert.ok(lines.length > 0, `No items: ${sale.id}`);
    assert.equal(lines.reduce((sum, row) => sum + Number(row.subtotal), 0), Number(sale.total));
    assert.equal(new Set(lines.map(row => row.product_id)).size, lines.length);
  }
  for (const table of ['payments', 'seller_loads', 'visits', 'prospectist_rules', 'prospectist_commission_payments']) {
    const field = table.startsWith('prospectist_') ? 'user_id' : 'seller_id';
    const rows = await read(table, `${field}=eq.${seller}`);
    assert.deepEqual(sorted(rows), sorted(before.data[table]), `${table} changed outside scope`);
  }
  const legacySales = sales.filter(row => !inPeriod(row)).map(({ superseded_by, ...row }) => row);
  assert.deepEqual(sorted(legacySales), sorted(before.data.sales.filter(row => !inPeriod(row))));
  const journeys = await read('seller_journeys', `seller_id=eq.${seller}`);
  const journey = journeys.find(row => row.id === '0d3b2287-818f-4d97-b461-ce4128f8bb22');
  assert.equal(journey.status, 'completed');
  assert.equal(new Date(journey.finished_at).toISOString(), '2026-10-07T03:30:00.000Z');
  const closures = await read('route_closures', `seller_id=eq.${seller}`);
  const closure = closures.find(row => row.journey_id === journey.id);
  assert.equal(closure.status, 'closed');
  assert.equal(Number(closure.pieces_sold), 162);
  assert.equal(Number(closure.total_sold), 2106);
  assert.equal(Number(closure.pending_stores), 0);
  const commission = await read('prospectist_commission_payments', `user_id=eq.${seller}`);
  assert.equal(commission.reduce((sum, row) => sum + Number(row.paid_amount ?? 0), 0), 191);
  console.log(JSON.stringify({ sales: live.length, pieces: 162, amount: 2106, commission: 243, salesMinusCommission: 1863,
    preservedCommissionPayment: 191, archivedSales: sales.filter(row => row.superseded_by).length,
    archivedItems: items.filter(row => row.superseded_by).length, closedAtMexico: '2026-10-06 21:30',
    unchanged: ['payments', 'seller_loads', 'visits', 'prospectist_rules', 'prospectist_commission_payments', 'September sales'] }, null, 2));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
