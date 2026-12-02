const assert=require('node:assert/strict'),{fixture}=require('./test-sync-recovery.cjs');
const f=fixture(),{adjustedLiquidationLedger}=f.load('@/domain/routes/liquidationLedger');
const close={id:'today',seller_id:'seller',operator_id:'op',started_at:'2026-11-30T09:00:00Z',closed_at:'2026-11-30T17:00:00Z'};
const reviewed={contract:'vehicle-delivery-v1',state:'received',revision:1};
const data={products:[{id:'p',owner_operator_id:'op'},{id:'foreign-p',owner_operator_id:'other'}],
 seller_loads:[
  {id:'old',seller_id:'seller',operator_id:'op',received_at:'2026-11-28T08:00:00Z'},
  {id:'initial',seller_id:'seller',operator_id:'op',received_at:'2026-11-30T08:00:00Z',delivery_review:reviewed},
  {id:'reload',seller_id:'seller',operator_id:'op',received_at:'2026-11-30T12:00:00Z',delivery_review:reviewed},
  {id:'pending',seller_id:'seller',operator_id:'op',received_at:null,delivery_review:{...reviewed,state:'pending'}},
  {id:'later',seller_id:'seller',operator_id:'op',received_at:'2026-11-30T18:00:00Z',delivery_review:reviewed},
  {id:'foreign',seller_id:'seller',operator_id:'other',received_at:'2026-11-30T08:00:00Z',delivery_review:reviewed},
 ],seller_load_items:[['old',150],['initial',100],['reload',30],['pending',90],['later',200],['foreign',500]].map(([load,q])=>({id:'item-'+load,seller_load_id:load,product_id:'p',received_quantity:q})),
 movements:[{id:'sale',seller_id:'seller',product_id:'p',quantity:-90,visit_id:'sale-visit',created_at:'2026-11-30T10:00:00Z'}],
 route_closures:[{id:'prior',seller_id:'seller',operator_id:'op'},close],
 route_receptions:[{id:'receipt-prior',route_closure_id:'prior',inventory_closed_through_at:'2026-11-29T17:00:00Z',inventory_returned_at:'2026-11-29T18:00:00Z'}],
 route_reception_items:[{route_reception_id:'receipt-prior',product_id:'p'}]};
const original=JSON.stringify(data);let result=adjustedLiquidationLedger(close,new Set(['sale-visit']),data);
assert.equal(result.basis,'vehicle-deliveries-v1');assert.equal(result.available[0].quantity,130);assert.equal(result.expected[0].quantity,40);
assert.deepEqual(Array.from(result.deliveries,d=>[d.id,d.kind,d.pieces]),[['initial','initial',100],['reload','reload',30]]);
assert.equal(JSON.stringify(data),original,'ledger inspection makes no writes');
const duplicated={...data,movements:[...data.movements,{id:'legacy-load-movement',seller_id:'seller',product_id:'p',quantity:100,created_at:'2026-11-30T08:00:00Z',notes:'carga_id=initial'}]};
assert.equal(adjustedLiquidationLedger(close,new Set(['sale-visit']),duplicated).expected[0].quantity,40,'legacy entry plus received load is not two deliveries');
const carried={...data,movements:[...data.movements,{id:'earlier-sale',seller_id:'seller',product_id:'p',quantity:-20,visit_id:'earlier-visit',created_at:'2026-11-30T08:30:00Z'}]};
result=adjustedLiquidationLedger(close,new Set(['sale-visit']),carried);
assert.equal(result.available[0].quantity,110);assert.equal(result.expected[0].quantity,20,'earlier sales reduce the opening balance instead of charging stock again');
assert.equal(adjustedLiquidationLedger({...close,closed_at:'2026-11-29T17:00:00Z'},new Set(),data),null,'old closures keep their earlier calculation contract');
const next={...data,route_receptions:[...data.route_receptions,{id:'receipt-today',route_closure_id:'today',inventory_closed_through_at:close.closed_at,inventory_returned_at:'2026-11-30T17:30:00Z'}],route_reception_items:[...data.route_reception_items,{route_reception_id:'receipt-today',product_id:'p'}]};
result=adjustedLiquidationLedger({...close,id:'tomorrow',started_at:'2026-12-01T09:00:00Z',closed_at:'2026-12-01T17:00:00Z'},new Set(),next);
assert.equal(result.expected[0].quantity,200);assert.deepEqual(Array.from(result.deliveries,d=>d.id),['later'],'settled initial/reload never enter the following period');
console.log('PASS: vehicle ledger includes initial + reload, excludes pending/future/foreign/settled receipts, preserves carryover and historical closures, and never double-counts legacy entry movements');
