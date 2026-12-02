const assert=require('node:assert/strict'),{fixture}=require('./test-sync-recovery.cjs');
const f=fixture(),{adjustedLiquidationLedger}=f.load('@/domain/routes/liquidationLedger');
const closure={seller_id:'seller',operator_id:'operator',started_at:'2026-11-04T21:55:00Z',closed_at:'2026-11-05T04:33:00Z'};
const tables={products:[{id:'p',owner_operator_id:'operator'}],seller_loads:[{id:'old',seller_id:'seller',operator_id:'operator',received_at:'2026-10-14T12:00:00Z'}],seller_load_items:[{seller_load_id:'old',product_id:'p',received_quantity:150}],movements:[
 {id:'prior',seller_id:'seller',product_id:'p',quantity:-132,created_at:'2026-11-03T12:00:00Z',visit_id:'old-visit'},
 {id:'adjust',seller_id:'seller',product_id:'p',quantity:147,created_at:'2026-11-04T22:22:00Z',reason:'AJUSTE_SALDO_VENDEDOR'},
 {id:'sale',seller_id:'seller',product_id:'p',quantity:-125,created_at:'2026-11-05T02:00:00Z',visit_id:'today'},
 {id:'later',seller_id:'seller',product_id:'p',quantity:180,created_at:'2026-11-17T12:00:00Z',reason:'AJUSTE_SALDO_VENDEDOR'},
],route_closures:[{...closure,id:'c'}],route_receptions:[{id:'r',route_closure_id:'c',inventory_closed_through_at:closure.closed_at,inventory_returned_at:'2026-11-17T12:00:00Z'}],route_reception_items:[{route_reception_id:'r',product_id:'p'}]};
const original=JSON.stringify(tables),r=adjustedLiquidationLedger(closure,new Set(['today']),tables);
assert.equal(r.available[0].quantity,165);assert.equal(r.expected[0].quantity,40);assert.equal(JSON.stringify(tables),original);
assert.equal(adjustedLiquidationLedger(closure,new Set(['today']),{...tables,movements:[]}),null);
assert.equal(adjustedLiquidationLedger({...closure,operator_id:'foreign'},new Set(['today']),tables),null);
assert.throws(()=>adjustedLiquidationLedger(closure,new Set(['today']),{...tables,movements:[...tables.movements,{seller_id:'seller',product_id:'p',quantity:-1000,created_at:'2026-11-05T03:00:00Z'}]}),/no cuadra/);
console.log('PASS: historical 150-piece stale receipt reconciles to actual 165 available/40 remaining, later adjustment/return excluded, operator scope and negative evidence blocked; no writes.');
const {liquidationJourneyPeriod,liquidationPeriodVisits}=f.load('@/domain/routes/liquidationLedger');
const period=liquidationJourneyPeriod(closure,{started_at:'2026-10-14T12:00:00Z'},null);
assert.equal(period.started_at,closure.started_at);
const visits=[{id:'old',seller_id:'seller',operator_id:'operator',arrival_at:'2026-10-14T14:00:00Z'},{id:'now',seller_id:'seller',operator_id:'operator',arrival_at:'2026-11-04T23:00:00Z'},{id:'foreign',seller_id:'seller',operator_id:'another',arrival_at:'2026-11-04T23:00:00Z'}];
assert.deepEqual(Array.from(liquidationPeriodVisits(visits,closure,period,'operator'),r=>r.id),['now']);
console.log('PASS: closure timestamps override stale execution; previous days and other operators cannot contribute visits or changes.');
