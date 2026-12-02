const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const beforeRoot = path.resolve('work/ui-refresh-review-20261107'), afterRoot = path.resolve('work/large-lists-review-20261107');
const before = require(beforeRoot + '/scripts/test-sync-recovery.cjs').fixture().load('@/features/reports/salesReportModel');
const after = require(afterRoot + '/scripts/test-sync-recovery.cjs').fixture().load('@/features/reports/salesReportModel');
function data(size) {
  const source = { sales: [], items: [], payments: [], stores: [{ id: 'store', name: 'Tienda de prueba' }], products: [{ id: 'p', name: 'Papa' }], profiles: [{ user_id: 'seller', display_name: 'Prueba' }], fetchedAt: '2026-11-07T00:00:00Z' };
  for (let i = 0; i < size; i++) {
    source.sales.push({ id: 's' + i, seller_id: 'seller', store_id: 'store', visit_id: 'v' + i, sold_at: '2026-10-20T18:00:00Z', status: i % 17 === 0 ? 'cancelada' : 'cobrada', subtotal: 39, discount_total: 0, total: 39 });
    for (let j = 0; j < 3; j++) source.items.push({ id: 'i' + i + '-' + j, sale_id: 's' + i, product_id: 'p', quantity: 1, unit_price: 13, subtotal: 13 });
    source.payments.push({ id: 'pay' + i, visit_id: 'v' + i, seller_id: 'seller', amount: 39, status: 'registrado' });
  }
  return source;
}
function measured(model, source) {
  let itemLookups = 0, paymentLookups = 0;
  const input = structuredClone(source);
  for (const row of input.items) { const value = row.sale_id; Object.defineProperty(row, 'sale_id', { enumerable: true, get() { itemLookups++; return value; } }); }
  for (const row of input.payments) { const value = row.sale_id; Object.defineProperty(row, 'sale_id', { enumerable: true, get() { paymentLookups++; return value; } }); }
  const result = structuredClone(model.buildSalesReport(input));
  return { result, itemLookups, paymentLookups };
}
const source = data(2000), original = JSON.stringify(source), baseline = measured(before, source), optimized = measured(after, source);
assert.deepEqual(optimized.result, baseline.result); assert.equal(JSON.stringify(source), original);
assert.ok(optimized.itemLookups < baseline.itemLookups / 100);
assert.ok(optimized.paymentLookups < baseline.paymentLookups / 100);
const edge = data(8);
edge.sales[0].remote_id = 'remote-s0'; edge.sales[0].local_id = 'local-s0'; edge.sales[0].client_uuid = 'client-s0';
edge.items[0].sale_id = 'client-s0'; edge.items[1].sale_id = 'remote-s0';
edge.payments.push({ id: 'explicit', sale_id: 'local-s0', visit_id: 'other', seller_id: 'different', amount: 1.23, status: 'registrado' });
edge.sales[1].visit_id = edge.sales[2].visit_id;
edge.payments.push({ id: 'ambiguous', visit_id: edge.sales[2].visit_id, seller_id: 'seller', amount: 999, status: 'registrado' });
edge.payments.push({ id: 'foreign', visit_id: edge.sales[3].visit_id, seller_id: 'other', amount: 888, status: 'registrado' });
edge.items[3].quantity = '0'; edge.items[4].quantity = -1; edge.items[5].quantity = '2.5';
edge.items[6].deleted_at = '2026-01-01'; edge.items[7].superseded_by = 'new';
edge.sales[4].deleted_at = '2026-01-01'; edge.sales[5].total = 'bad';
edge.payments[0].deleted_at = '2026-01-01'; edge.payments[1].status = 'cancelado';
assert.deepEqual(structuredClone(after.buildSalesReport(edge)), structuredClone(before.buildSalesReport(edge)));
for (let seed = 0; seed < 30; seed++) {
  const mixed = data(20);
  mixed.sales.forEach((s, i) => { if ((i + seed) % 3 === 0) s.visit_id = 'shared'; if ((i + seed) % 7 === 0) s.remote_id = 'alias' + i; });
  mixed.payments.forEach((p, i) => { if ((i + seed) % 2 === 0) p.sale_id = 's' + ((i + seed) % 20); if ((i + seed) % 5 === 0) p.visit_id = 'shared'; });
  mixed.items.reverse(); mixed.payments.reverse();
  assert.deepEqual(structuredClone(after.buildSalesReport(mixed)), structuredClone(before.buildSalesReport(mixed)), 'Mixed linking/order case ' + seed);
}
const result = { passed: true, fixtureSales: 2000, fixtureItems: 6000, before: { itemLookups: baseline.itemLookups, paymentLookups: baseline.paymentLookups }, after: { itemLookups: optimized.itemLookups, paymentLookups: optimized.paymentLookups }, checks: ['exact full output equivalence', 'ambiguous payments', 'explicit and legacy aliases', 'source ordering', 'cancelled/deleted/superseded rows', 'malformed quantities and totals', '30 mixed linking cases', 'immutable input'], businessWrites: 0 };
fs.writeFileSync('outputs/large-lists-review-20261107/report-model-results.json', JSON.stringify(result, null, 2)); console.log(JSON.stringify(result, null, 2));
