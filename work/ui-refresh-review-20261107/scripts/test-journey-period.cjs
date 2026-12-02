const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const path = require('node:path');
const mod = { exports: {} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/domain/seller-operation/journeyPeriod.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: mod.exports, Date, Intl, Map });
const { businessDateKey, isInJourneyPeriod, latestJourney, canonicalCommercialRows } = mod.exports;
const active = { id: 'journey-1', seller_id: 'seller', started_at: '2026-10-06T21:07:57Z', finished_at: null, status: 'active' };
const { isPreviousBusinessDayActive } = mod.exports;
assert.equal(isPreviousBusinessDayActive(active, '2026-10-07T03:30:00Z'), false);
assert.equal(isPreviousBusinessDayActive(active, '2026-10-07T06:01:00Z'), true);
assert.equal(isPreviousBusinessDayActive(active, '2026-10-14T21:00:00Z'), true);
assert.equal(isPreviousBusinessDayActive({ ...active, status: 'completed' }, '2026-10-14T21:00:00Z'), false);
assert.equal(isPreviousBusinessDayActive({ ...active, started_at: 'invalid' }), false);
assert.equal(isPreviousBusinessDayActive(null), false);
assert.equal(isPreviousBusinessDayActive({ ...active, started_at: '2026-10-15T21:00:00Z' }, '2026-10-14T21:00:00Z'), false);
const noticeModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/components/feedback/PreviousJourneyNotice.tsx', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: noticeModule.exports, require, Date, Intl });
const { renderToStaticMarkup } = require('react-dom/server');
const React = require('react');
const noticeHtml = renderToStaticMarkup(React.createElement(noticeModule.exports.PreviousJourneyNotice, {
  startedAt: active.started_at, onReview: () => {},
}));
assert.match(noticeHtml, /role="alert"/);
assert.match(noticeHtml, /6 de octubre/);
assert.match(noticeHtml, /no la ruta de hoy/);
const routePage = fs.readFileSync('src/pages/RouteExecutionPage.tsx', 'utf8');
assert.match(routePage, /enabled: gpsEnabled && isRouteActive && !isPreviousJourney/);
assert.match(routePage, /if \(isPreviousJourney && !window.confirm/);
assert.equal(businessDateKey('2026-10-07T03:30:00Z'), '2026-10-06', '9:30 pm remains Tuesday in Mexico');
assert.equal(businessDateKey('2026-10-07T06:01:00Z'), '2026-10-07');
assert.ok(isInJourneyPeriod('2026-10-07T03:30:00Z', active), 'prospect sales after completing the route still belong to the journey');
assert.ok(isInJourneyPeriod('2026-10-08T07:00:00Z', active), 'midnight cannot finish an active journey');
const closed = { ...active, status: 'completed', finished_at: '2026-10-07T03:30:00Z' };
assert.ok(isInJourneyPeriod('2026-10-07T02:39:00Z', closed), 'yesterday sales remain visible after closure');
assert.equal(isInJourneyPeriod('2026-10-07T04:00:00Z', closed), false);
assert.equal(isInJourneyPeriod('2026-10-06T20:00:00Z', closed), false);
assert.equal(latestJourney([closed]).id, 'journey-1', 'closed summary remains until a new explicit journey');
assert.equal(latestJourney([closed, { ...active, id: 'journey-2', started_at: '2026-10-07T16:00:00Z' }]).id, 'journey-2');
assert.equal(canonicalCommercialRows([
  { id: 'server', remote_id: 'server', sync_status: 'synced' },
  { id: 'local', remote_id: 'server', sync_status: 'synced' },
  { id: 'duplicate', deleted_at: '2026-10-07T10:00:00Z', superseded_by: 'server' },
]).length, 1, 'aliases and tombstones cannot add pieces/commissions');
const modules = new Map();
function load(name) {
  if (modules.has(name)) return modules.get(name);
  let file = path.resolve('src', name.slice(2));
  file = fs.existsSync(file + '.ts') ? file + '.ts' : path.join(file, 'index.ts');
  const module = { exports: {} };
  modules.set(name, module.exports);
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports: module.exports, require: load, Date, Intl, Map, Set, console });
  return module.exports;
}
const { buildOperationState } = load('@/features/seller/operation/sellerOperationState');
const { mapLegacyLoadStatus } = load('@/domain/seller-operation/mappers');
assert.equal(mapLegacyLoadStatus('recibida_conforme'), 'RECIBIDA');
assert.equal(mapLegacyLoadStatus('recibida_con_diferencias'), 'RECIBIDA');
const assignment = { id: 'assignment', route_id: 'route' };
const stops = [{ id: 'stop', store_id: 'store', route_id: 'route' }];
const execution = { id: 'execution', seller_id: 'seller', route_id: 'route', status: 'completed',
  started_at: closed.started_at, completed_at: closed.finished_at };
const visits = [{ id: 'visit', seller_id: 'seller', route_id: 'route', store_id: 'store', status: 'cerrada', arrival_at: '2026-10-06T22:00:00Z' }];
for (const loadRow of [null, { id: 'load', status: 'pendiente_recepcion' }, { id: 'load', status: 'recibida_conforme' }]) {
  const state = buildOperationState('seller', assignment, stops, visits, execution, loadRow, [], []);
  assert.equal(state.viewState, 'READY', 'confirmed closure cannot require a new load');
  assert.equal(state.nextAction, 'IR_LIQUIDACION', 'confirmed closure has priority over load status');
}
const partial = buildOperationState('seller', assignment, stops, [], execution, null, [], []);
assert.equal(partial.nextAction, 'IR_LIQUIDACION', 'explicit closure with unvisited stores stays closed');
console.log('Journey tests passed: Mexico dates, midnight continuation, persistent closed summary and repair aliases.');
