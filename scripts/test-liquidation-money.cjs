const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const { randomUUID } = require('node:crypto');
const { fixture } = require('./test-sync-recovery.cjs');
require('fake-indexeddb/auto');
const { makeDb } = require('./test-sync-durability.cjs');

async function run() {
  const f = fixture();
  const { calculateLiquidationMoney: calc, selectLiquidationRows: select, liquidationCashDifference: difference } = f.load('@/domain/routes/liquidationMoney');
  const cash = { id: 'cash', visit_id: 'v-cash', total: 100, sale_type: 'contado' };
  const credit = { id: 'credit', visit_id: 'v-credit', total: 100, sale_type: 'credito' };
  const payment = (id, sale, amount, extra = {}) => ({ id, visit_id: sale.visit_id, amount, ...extra });
  let money = calc([cash], [payment('p', cash, 80)]);
  assert.equal(money.expectedCash, 100); assert.equal(money.credits, 0); assert.equal(money.pendingCashCollections, 20);
  assert.equal(difference(money.expectedCash, money.cashPayments), -20, 'uncollected cash cannot become credit');
  money = calc([credit], [payment('p', credit, 80)]);
  assert.equal(money.expectedCash, 80); assert.equal(money.credits, 20); assert.equal(money.creditPayments, 80);
  assert.equal(calc([credit], []).expectedCash, 0); assert.equal(calc([credit], []).credits, 100);
  assert.equal(calc([credit], [payment('p', credit, 100)]).expectedCash, 100);
  assert.equal(calc([cash], []).expectedCash, 100);
  assert.equal(calc([cash], [payment('p', cash, 120)]).expectedCash, 100, 'overpayment stays a surplus, not a larger sale');
  const previous = { ...credit, id: 'prior', visit_id: 'prior-visit' };
  money = calc([cash], [payment('now', cash, 80), payment('old', previous, 30)], [cash, previous]);
  assert.equal(money.salesAmount, 100); assert.equal(money.priorCollections, 30); assert.equal(money.expectedCash, 130);
  assert.equal(money.cashPayments, 110); assert.equal(money.pendingCashCollections, 20);
  money = calc([cash, credit], [payment('p', cash, 60), payment('p2', credit, 20)]);
  assert.equal(money.expectedCash, 120); assert.equal(money.credits, 80); assert.equal(money.pendingCashCollections, 40);
  assert.equal(calc([cash], [payment('card', cash, 80, { seller_payment_method: 'TARJETA' })]).expectedCash, 20);
  assert.equal(calc([credit], [payment('card', credit, 80, { seller_payment_method: 'TARJETA' })]).credits, 20);
  assert.equal(calc([credit], [payment('card', credit, 80, { seller_payment_method: 'TARJETA' })]).expectedCash, 0);
  assert.throws(() => calc([cash], [payment('mixed', cash, 80, { seller_payment_method: 'PAGO_MIXTO' })]), /forma de pago/);
  assert.throws(() => calc([cash], [payment('unknown', cash, 80, { payment_method_id: 'unknown' })]), /forma de pago/);
  assert.throws(() => calc([{ ...cash, total: -1 }], []), /importe invalido/);
  assert.throws(() => calc([{ ...cash, total: true }], []), /importe invalido/);
  assert.throws(() => calc([{ ...cash, total: ' ' }], []), /importe invalido/);
  assert.throws(() => calc([cash], [payment('bad', cash, Infinity)]), /importe invalido/);
  assert.throws(() => difference(100, 99.999), /importe invalido/);
  assert.equal(difference(0.3, 0.1 + 0.2), 0);
  assert.equal(calc([{ ...cash, total: 0.3 }], [payment('a', cash, 0.1), payment('b', cash, 0.2)]).pendingCashCollections, 0);
  assert.equal(calc([cash], [payment('p', cash, 80), payment('gone', cash, 20, { deleted_at: 'now' })]).cashPayments, 80);
  assert.equal(calc([cash], [payment('p', cash, 80), payment('void', cash, 20, { status: 'cancelada' })]).cashPayments, 80);
  assert.equal(calc([{ ...cash, id: 'local', remote_id: 'cash' }, cash], []).salesAmount, 100);
  assert.equal(calc([cash], [payment('local', cash, 80, { remote_id: 'remote' }), payment('remote', cash, 80)]).cashPayments, 80);
  const journey = { seller_id: 'seller', started_at: '2026-10-14T18:00:00Z', finished_at: '2026-10-15T03:00:00Z', status: 'completed' };
  const rows = select([cash, previous], [payment('old', previous, 30, { paid_at: '2026-10-15T01:00:00Z' }),
    payment('yesterday', previous, 30, { paid_at: '2026-10-13T18:00:00Z' }), payment('future', cash, 80, { paid_at: '2026-10-15T05:00:00Z' })], new Set([cash.visit_id]), journey);
  assert.equal(rows.sales.length, 1); assert.equal(rows.payments.length, 1, 'include old-sale collections only in the payment journey');
  assert.equal(calc(rows.sales, rows.payments, rows.knownSales).priorCollections, 30);
  const other = { ...previous, seller_operator_id: 'other' };
  assert.equal(select([other], [payment('foreign', other, 50, { paid_at: '2026-10-14T20:00:00Z' })], new Set(), journey, 'mine').payments.length, 0);
  await integration();
  testMoneyScreen(calc([cash], [payment('p', cash, 80)]));
  console.log('PASS: one money rule for cash, explicit credit, partial/old collections, cents, method safety, duplicates, period/operator scope, wizard/close parity and preserved confirmed amounts.');
}

function testMoneyScreen(money) {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const file = 'src/pages/RouteReceptionDetailPage.tsx';
  const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let fn;
  function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === 'StepTwo') fn = node.getText(source);
    ts.forEachChild(node, visit);
  }
  visit(source); assert.ok(fn);
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /const cashExpected = detail\?\.money.expectedCash/);
  const Metric = ({ label, value }) => React.createElement('span', null, `${label}: ${value}`);
  const StepTwo = vm.runInNewContext(ts.transpileModule(fn + '\nStepTwo;', {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText, { require, exports: {}, ...require('lucide-react'), cardStyle: {}, styles: {}, SectionTitle: () => null,
    Metric, MoneyCard: Metric, WizardActions: () => null, formatMoney: amount => `$${amount.toFixed(2)}`,
    formatSignedMoney: amount => `$${amount.toFixed(2)}`, getDifferenceColor: () => '', getDifferenceBackground: () => '', getDifferenceLabel: () => 'Falta' });
  const html = renderToStaticMarkup(React.createElement(StepTwo, { money, expected: money.expectedCash, received: '80', difference: -20, notes: '', onReceivedChange() {}, onNotesChange() {} }));
  assert.match(html, /Contado pendiente de cobro: \$20.00/);
  assert.match(html, /Credito pendiente registrado: \$0.00/);
  assert.match(html, /Efectivo esperado: \$100.00/);
  assert.match(html, /\$-20.00/);
}

async function integration() {
  const db = makeDb(); await db.delete(); await db.open();
  try {
    const officeOverrides = {}; const f = fixture({ realDb: db, moduleOverrides: officeOverrides });
    const actualPreflight = f.load('@/domain/routes/liquidationPreflight');
    officeOverrides['@/domain/routes/liquidationPreflight'] = {...require('./liquidation-office-fixture.cjs').officeFixture({...f,load:()=>actualPreflight}, () => f.load('@/domain/routes/routeClosure'))};
    const id = randomUUID(), route = randomUUID(), journey = randomUUID(), execution = randomUUID();
    const vCash = randomUUID(), vCredit = randomUUID(), vOld = randomUUID();
    const row = data => ({ ...data, local_id: data.id, sync_status: 'synced' });
    await db.sellerJourneys.put(row({ id: journey, seller_id: f.control.userId, operator_id: 'op', status: 'completed',
      started_at: '2026-10-14T18:00:00Z', finished_at: '2026-10-15T03:00:00Z' }));
    await db.routeClosures.put(row({ id, route_id: route, seller_id: f.control.userId, operator_id: 'op', journey_id: journey,
      route_execution_id: execution, closed_at: '2026-10-15T03:00:00Z', total_sold: 999, total_collected: 999 }));
    for (const visit of [vCash, vCredit]) await db.visits.put(row({ id: visit, route_id: route, seller_id: f.control.userId, status: 'cerrada', arrival_at: '2026-10-14T20:00:00Z' }));
    const saleRows = [vCash, vCredit, vOld].map((visit, i) => row({ id: randomUUID(), visit_id: visit, seller_id: f.control.userId,
      seller_operator_id: 'op', sale_type: i === 0 ? 'contado' : 'credito', total: 100,
      sold_at: i === 2 ? '2026-10-12T20:00:00Z' : '2026-10-14T20:00:00Z' }));
    await db.sales.bulkPut(saleRows);
    for (const [i, amount] of [80, 30, 40].entries()) await db.payments.put(row({ id: randomUUID(), visit_id: saleRows[i].visit_id,
      seller_id: f.control.userId, amount, paid_at: '2026-10-14T22:00:00Z' }));
    const mocks = {
      '@/domain/routes/routeExecution': { getRouteStopsOfflineFirst: async () => [], getRouteVisitsOfflineFirst: async () => [] },
      '@/lib/offline/localInventoryRepository': { getLocalInventoryForSeller: async () => [] },
      '@/lib/offline/syncProcessor': { processSyncQueue: async () => ({ started: false, reason: 'offline' }) },
      '@/lib/offline/sharedCommercialData': { refreshAccessibleSellerActivity: async () => {} },
    };
    function load(file) {
      const module = { exports: {} };
      vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
        { exports: module.exports, require: name => mocks[name] ?? f.load(name), console, Date, Map, Set, navigator: { onLine: false } });
      return module.exports;
    }
    const domain = load('src/domain/routes/routeClosure.ts'), view = load('src/pages/routeReceptionData.ts');
    const candidate = (await domain.getDailyClosureCandidatesForSupervisor(id, true))[0];
    const detail = await view.getRouteReceptionDetail(id);
    assert.equal(candidate.money.expectedCash, 170); assert.equal(detail.money.expectedCash, 170);
    assert.equal(detail.sales.totalSold, 200); assert.equal(detail.sales.totalCollected, 150);
    assert.equal(candidate.money.credits, 70); assert.equal(candidate.money.pendingCashCollections, 20);
    assert.equal(candidate.money.priorCollections, 40);
    assert.equal(candidate.differences.some(d => d.code === 'PAYMENT_WITHOUT_SALE'), false, 'old-sale collection is not an orphan');
    const receipt = { route_closure_id: id, supervisor_id: f.control.userId, supervisor_roles: ['Administrador'], cash_expected: 150,
      cash_received: 150, notes: 'Faltante de contado de 20 reconocido en prueba.', items: [] };
    const input = { closureId: id, supervisorId: f.control.userId, supervisorName: 'QA', receivedCash: 150,
      justification: { reason: 'Faltante de contado', observations: receipt.notes } };
    await assert.rejects(domain.closeDailyClosure(input, receipt), /efectivo esperado cambio/);
    assert.equal(await db.routeReceptions.count(), 0, 'stale displayed expected amount cannot be saved');
    receipt.cash_expected = 170;
    await domain.closeDailyClosure(input, receipt);
    const saved = await db.routeClosures.get(id);
    assert.equal(saved.daily_closure_cash_difference, -20); assert.equal(saved.daily_closure_snapshot.money.credits, 70);
    assert.equal((await db.routeReceptions.toArray())[0].cash_expected, 170);
    await db.sales.update(saleRows[0].id, { total: 120 });
    assert.equal((await view.getRouteReceptionDetail(id)).money.expectedCash, 170, 'confirmed expected cash stays frozen');
    assert.equal((await domain.getDailyClosureCandidatesForSupervisor(id, true))[0].money.expectedCash, 170);
    await db.routeClosures.update(id, { total_sold: 299, total_collected: 299, daily_closure_received_cash: 299,
      daily_closure_snapshot: { money: { expectedCash: 299, registeredPayments: 299, credits: 0 }, totals: { saleAmount: 299 } } });
    assert.equal((await view.getRouteReceptionDetail(id)).money.expectedCash, 299, 'old confirmed settlements are not recalculated by the new rule');
    assert.equal((await domain.getDailyClosureCandidatesForSupervisor(id, true))[0].money.expectedCash, 299);
  } finally { await db.delete(); }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
