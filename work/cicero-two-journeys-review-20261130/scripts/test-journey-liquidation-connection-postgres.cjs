// Offline only: in-memory PostgreSQL via existing root PGlite. No network/client/env credentials.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{randomUUID:uuid}=require('node:crypto');
const stage=path.resolve(__dirname,'..'),root=path.resolve(stage,'../..');
const {createRequire}=require('node:module'),rootRequire=createRequire(path.join(root,'package.json'));
const patch=fs.readFileSync(path.join(stage,'supabase/patches/journey_liquidation_connection.sql'),'utf8');
let checks=0;
async function fixture(){
 const {PGlite}=await import(require('node:url').pathToFileURL(rootRequire.resolve('@electric-sql/pglite')).href);
 const db=new PGlite();const admin=uuid(),seller=uuid(),op=uuid(),other=uuid(),product=uuid(),second=uuid();
 const q=async(sql,args=[])=>(await db.query(sql,args)).rows;
 await db.exec(`create role authenticated;create role anon;create schema auth;create schema sync_private;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
 create function sync_private.can_supervise(uuid) returns boolean language sql stable as $$select auth.uid()='${admin}'::uuid and $1='${op}'::uuid$$;
 create function sync_private.can_warehouse(uuid) returns boolean language sql stable as $$select sync_private.can_supervise($1)$$;
 create function sync_private.manifest_time(timestamptz) returns text language sql immutable as $$select to_char($1 at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')$$;`);
 await db.exec(fs.readFileSync(path.join(__dirname,'liquidation-test-schema.sql'),'utf8'));
 // Visit business validation is outside this patch; manifest/totals/seal functions are the exact live definitions.
 await db.exec('create function sync_private.validate_visit_completion(public.visits,jsonb) returns void language sql as $$select$$;');
 await db.exec(fs.readFileSync(path.join(__dirname,'liquidation-live-baseline.sql'),'utf8'));
 let warehouse=fs.readFileSync(path.join(stage,'supabase/migrations/20261011052110_sync_warehouse_movement_notes.sql'),'utf8');
 warehouse=warehouse.slice(warehouse.indexOf('create or replace function'));warehouse=warehouse.slice(0,warehouse.lastIndexOf('commit;'));
 await db.exec(warehouse);
 await db.exec(`create function public.return_route_inventory(uuid) returns jsonb language sql security invoker as $$select sync_private.return_liquidated_inventory($1)$$;
 create function sync_private.return_inventory_on_close() returns trigger language plpgsql as $$begin if new.daily_closure_status='closed' then perform sync_private.return_liquidated_inventory(new.id);end if;return new;end$$;
 create trigger sync_return_inventory_on_close after insert or update on route_closures for each row execute function sync_private.return_inventory_on_close();
 create trigger guard_journey_liquidation_seal before insert or update or delete on route_closures for each row execute function sync_private.guard_journey_liquidation_seal();
 create trigger guard_liquidation_physical_packet before insert or update on route_closures for each row execute function sync_private.guard_liquidation_physical_packet();
 grant usage on schema public,auth,sync_private to authenticated;grant all on all tables in schema public to authenticated;
 grant execute on all functions in schema public,sync_private to authenticated;`);
 await db.exec(fs.readFileSync(path.join(stage,'supabase/migrations/20261015001749_liquidation_immutable_confirmation.sql'),'utf8'));
 await db.exec(patch);
 await q('insert into products(id,owner_operator_id,current_stock) values($1,$2,100),($3,$2,50)',[product,op,second]);
 const actor=async id=>{await db.exec('reset role');await q("select set_config('test.actor',$1,false)",[id??'']);await db.exec('set role authenticated');};
 const load=async(quantity,at='2026-01-01T10:00:00Z',p=product)=>{const id=uuid();await q("insert into seller_loads(id,seller_id,operator_id,status,received_at,created_at) values($1,$2,$3,'recibida_conforme',$4,$4)",[id,seller,op,at]);await q('insert into seller_load_items(id,seller_load_id,product_id,expected_quantity,received_quantity,current_quantity) values($1,$2,$3,$4,$4,$4)',[uuid(),id,p,quantity]);return id;};
 const movement=async(quantity,reason='SALIDA_VENTA_VENDEDOR',at='2026-01-02T12:00:00Z',p=product,notes=null)=>{const id=uuid();await q('insert into movements(id,seller_id,product_id,quantity,reason,created_at,notes) values($1,$2,$3,$4,$5,$6,$7)',[id,seller,p,quantity,reason,at,notes]);return id;};
 const closure=async(expected,loadId=null,start='2026-01-02T10:00:00Z',end='2026-01-02T18:00:00Z')=>{
   const id=uuid(),journey=uuid();await q("insert into seller_journeys(id,seller_id,operator_id,started_at,finished_at,status) values($1,$2,$3,$4,$5,'completed')",[journey,seller,op,start,end]);
   await q('insert into route_closures(id,journey_id,seller_id,operator_id,seller_load_id,started_at,closed_at,updated_at,sales_count,total_sold,pieces_sold,total_collected) values($1,$2,$3,$4,$5,$6,$7,clock_timestamp(),0,0,0,0)',[id,journey,seller,op,loadId,start,end]);
   for(const [p,n] of Array.isArray(expected)?expected:[[product,expected]])await q('insert into route_closure_items(id,route_closure_id,product_id,expected_quantity) values($1,$2,$3,$4)',[uuid(),id,p,n]);
   await actor(seller);const manifest=(await q('select read_journey_manifest($1) m',[id]))[0].m;await q('update route_closures set sync_manifest=$2 where id=$1',[id,JSON.stringify(manifest)]);await actor(admin);return id;
 };
 const preview=async id=>(await q('select preview_route_liquidation($1) p',[id]))[0].p;
 const packet=async(id,contract='physical-count-v3')=>{
   const c=(await q('select * from route_closures where id=$1',[id]))[0],items=await q('select product_id,expected_quantity from route_closure_items where route_closure_id=$1',[id]);const rid=uuid();
   const stock=items.map(i=>({productId:i.product_id,quantity:i.expected_quantity})),units=items.reduce((a,i)=>a+i.expected_quantity,0);
   const receipt={id:rid,route_closure_id:id,supervisor_id:admin,received_by:admin,received_at:new Date().toISOString(),cash_expected:0,cash_received:0,total_expected_units:units,total_received_units:units};
   const detail=items.map(i=>({id:uuid(),route_reception_id:rid,...i,received_quantity:i.expected_quantity}));
   const snapshot={inventoryContract:contract,journeyManifest:c.sync_manifest,reconciliationContract:'journey-reconciliation-v1',merchandise:{finalStock:stock,expectedFinalStock:stock,differences:[]},differences:[],totals:{inventoryDifferenceUnits:0},receivedCash:0,money:{expectedCash:0,receivedCash:0,difference:0},justification:null};
   const close={daily_closure_status:'closed',daily_closure_closed_at:new Date().toISOString(),daily_closure_closed_by:admin,daily_closure_received_cash:0,daily_closure_cash_difference:0,daily_closure_snapshot:snapshot,daily_closure_justification:null};
   return {receipt,detail,close,version:c.updated_at};
 };
 const confirm=async(id,p)=>q('select confirm_route_liquidation($1,$2,$3,$4,$5) r',[id,JSON.stringify(p.receipt),JSON.stringify(p.detail),JSON.stringify(p.close),p.version]);
 const seedReturn=async({at='2026-01-01T18:00:00Z',through='2026-01-01T17:00:00Z',p=product}={})=>{
   // Synthetic historical evidence only; no calls against live Supabase.
   await db.exec('reset role;alter table route_receptions disable trigger guard_liquidation_return_marker');
   const id=uuid(),r=uuid();await q('insert into route_closures(id,seller_id,operator_id,closed_at) values($1,$2,$3,$4)',[id,seller,op,through]);
   await q('insert into route_receptions(id,route_closure_id,inventory_returned_at,inventory_closed_through_at) values($1,$2,$3,$4)',[r,id,at,through]);
   await q('insert into route_reception_items(id,route_reception_id,product_id,expected_quantity,received_quantity) values($1,$2,$3,0,0)',[uuid(),r,p]);
   await db.exec('alter table route_receptions enable trigger guard_liquidation_return_marker');await actor(admin);return id;
 };
 const snapshot=async()=>JSON.stringify(await q("select jsonb_build_object('c',(select jsonb_agg(to_jsonb(x)) from route_closures x),'r',(select jsonb_agg(to_jsonb(x)) from route_receptions x),'i',(select jsonb_agg(to_jsonb(x)) from route_reception_items x),'p',(select jsonb_agg(to_jsonb(x)) from products x),'w',(select jsonb_agg(to_jsonb(x)) from warehouse_movements x),'l',(select jsonb_agg(to_jsonb(x)) from seller_loads x),'li',(select jsonb_agg(to_jsonb(x)) from seller_load_items x)) v"));
 await actor(admin);return {db,q,admin,seller,op,other,product,second,actor,load,movement,closure,preview,packet,confirm,seedReturn,snapshot};
}
async function test(name,fn){if(process.env.LIQUIDATION_TEST_FILTER&&!name.includes(process.env.LIQUIDATION_TEST_FILTER))return;const f=await fixture();try{await fn(f);checks++;console.log('PASS '+name);}finally{await f.db.close();}}
async function run(){
 await test('all received loads + recargas + adjustments; later stock preserved; atomic close and replay',async f=>{
   const old=await f.load(10),reload=await f.load(7,'2026-01-02T11:00:00Z'),later=await f.load(99,'2026-01-03T10:00:00Z');
   await f.movement(-4);await f.movement(2,'AJUSTE_SALDO_VENDEDOR');await f.movement(10,'ENTRADA_VENDEDOR_CARGA','2026-01-01T10:00:00Z',f.product,'carga_id='+old);
   const id=await f.closure(15,old);
   const legacy=await f.movement(7,'ENTRADA_CARGA_LEGACY','2026-01-02T11:00:00Z',f.product,'carga_id='+reload);
   const blocked=await f.preview(id);assert.equal(blocked.ready,false);assert.ok(blocked.issues.some(x=>x.code==='LEGACY_LOAD_ENTRY_REVIEW'&&x.message.includes('revision manual')));
   const legacyBefore=await f.snapshot();await assert.rejects(f.confirm(id,await f.packet(id)),{code:'PT409'});assert.equal(await f.snapshot(),legacyBefore);
   await f.q('delete from movements where id=$1',[legacy]);
   const before=await f.snapshot();await f.db.exec('begin read only');const p=await f.preview(id);await f.db.exec('commit');assert.equal(await f.snapshot(),before);assert.equal(p.ready,true);assert.deepEqual(p.expectedStock,[{productId:f.product,quantity:15}]);
   const version=(await f.q('select updated_at::text v from route_closures where id=$1',[id]))[0].v;assert.equal(new Date(p.version).getTime(),new Date(version).getTime());
   const pkt=await f.packet(id),ack=(await f.confirm(id,pkt))[0].r;assert.ok(ack.inventory_returned_at);assert.equal(new Date(ack.inventory_closed_through_at).toISOString(),'2026-01-02T18:00:00.000Z');assert.equal((await f.q('select current_stock from products where id=$1',[f.product]))[0].current_stock,'115.00');
   for(const l of [old,reload])assert.equal((await f.q('select current_quantity from seller_load_items where seller_load_id=$1',[l]))[0].current_quantity,0);
   assert.equal((await f.q('select current_quantity from seller_load_items where seller_load_id=$1',[later]))[0].current_quantity,99);
   const after=await f.snapshot(),replay=(await f.confirm(id,pkt))[0].r;assert.equal(replay.inventory_returned_at,ack.inventory_returned_at);assert.equal(replay.inventory_closed_through_at,ack.inventory_closed_through_at);await f.q('select return_route_inventory($1)',[id]);assert.equal(await f.snapshot(),after);
   const done=await f.preview(id);assert.equal(done.alreadyConfirmed,true);assert.equal(done.ready,false);assert.equal(done.returnRange.status,'already_returned');
   await assert.rejects(f.movement(5,'AJUSTE_SALDO_VENDEDOR'),{code:'PT409'});
 });
 await test('ledger mismatch exposes exact submitted and audited quantities and changes no records',async f=>{
   const l=await f.load(10);await f.load(7,'2026-01-02T11:00:00Z');const id=await f.closure([[f.product,10],[f.second,1]],l);
   await f.q('update products set name=$2 where id=$1',[f.product,'Papa natural']);
   const p=await f.preview(id);assert.equal(p.ready,false);const issue=p.issues.find(x=>x.code==='STOCK_LEDGER_MISMATCH');
   assert.equal(issue.products.length,2);assert.deepEqual(issue.products.find(x=>x.productId===f.product),{productId:f.product,submittedQuantity:10,ledgerQuantity:17});
   assert.ok(issue.message.includes('Papa natural: cierre 10 piezas, historial 17 piezas.'));
   assert.ok(issue.message.includes('Producto sin nombre: cierre 1 piezas, historial 0 piezas.'));
   assert.ok(!issue.message.includes(f.product));assert.ok(!issue.message.includes(f.second));assert.ok(!issue.message.includes('productId'));assert.ok(!issue.message.includes('{'));
   assert.deepEqual(p.expectedStock,[]);const before=await f.snapshot();await assert.rejects(f.confirm(id,await f.packet(id)),{code:'PT409'});assert.equal(await f.snapshot(),before);
 });
 await test('v2 receives identical protections and is still accepted',async f=>{const l=await f.load(6);const id=await f.closure(6,l);await f.confirm(id,await f.packet(id,'physical-count-v2'));assert.equal((await f.preview(id)).alreadyConfirmed,true);});
 await test('stale exact version rolls back receipt and warehouse together',async f=>{const l=await f.load(5),id=await f.closure(5,l),pkt=await f.packet(id);pkt.version='2000-01-01T00:00:00Z';const before=await f.snapshot();await assert.rejects(f.confirm(id,pkt),{code:'PT409'});assert.equal(await f.snapshot(),before);});
 await test('later returned-through blocks a backwards historical closure',async f=>{const l=await f.load(4);const id=await f.closure(4,l);await f.seedReturn({through:'2026-01-04T17:00:00Z',at:'2026-01-04T18:00:00Z'});const p=await f.preview(id);assert.equal(p.ready,false);assert.equal(p.returnRange.status,'overlap');assert.ok(p.issues.some(x=>x.code==='RETURN_RANGE_REVIEW'));const before=await f.snapshot();await assert.rejects(f.confirm(id,await f.packet(id)),{code:'PT409'});assert.equal(await f.snapshot(),before);});
 await test('older period returned AFTER this cutoff requires manual review',async f=>{const l=await f.load(4);const id=await f.closure(4,l);await f.seedReturn({at:'2026-01-03T18:00:00Z'});const p=await f.preview(id);assert.equal(p.returnRange.status,'overlap');assert.ok(p.issues.some(x=>x.code==='RETURN_RANGE_REVIEW'));});
 await test('overlapping earlier journey is not a second return',async f=>{const l=await f.load(4);const id=await f.closure(4,l);await f.seedReturn({through:'2026-01-02T12:00:00Z',at:'2026-01-02T13:00:00Z'});assert.equal((await f.preview(id)).returnRange.status,'overlap');});
 await test('previous disjoint return resets only returned products, retains other stock',async f=>{await f.load(8,'2026-01-01T10:00:00Z',f.second);await f.load(10);await f.seedReturn();const l=await f.load(4,'2026-01-02T11:00:00Z');const id=await f.closure([[f.product,4],[f.second,8]],l);assert.equal((await f.preview(id)).ready,true);await f.confirm(id,await f.packet(id));});
 await test('unreturned historical closures require review; no replay or auto reconciliation',async f=>{const l=await f.load(4);await f.closure(4,l,'2026-01-01T11:00:00Z','2026-01-01T15:00:00Z');const id=await f.closure(4,l);assert.ok((await f.preview(id)).issues.some(x=>x.code==='PENDING_HISTORICAL_RETURN'));});
 await test('partial original manifest returns structured issues and finite cash',async f=>{const id=await f.closure(0);await f.db.exec('reset role;alter table route_closures disable trigger guard_journey_liquidation_seal');await f.q('update route_closures set sync_manifest=$2 where id=$1',[id,JSON.stringify({contract:'journey-v1'})]);await f.db.exec('alter table route_closures enable trigger guard_journey_liquidation_seal');await f.actor(f.admin);const p=await f.preview(id);assert.equal(p.ready,false);assert.equal(p.manifest.contract,'journey-v1');assert.ok(Number.isFinite(p.cashExpected));assert.ok(p.issues.some(x=>x.code==='MANIFEST_INVALID'));});
 await test('multiplicity, original totals and actor/operator authorization',async f=>{const id=await f.closure(0);await f.q('update route_closures set sales_count=1 where id=$1',[id]);assert.ok((await f.preview(id)).issues.some(x=>x.code==='ORIGINAL_TOTALS_MISMATCH'));await f.actor(f.seller);await assert.rejects(f.preview(id),{code:'42501'});await f.actor(f.other);await assert.rejects(f.preview(id),{code:'42501'});await f.actor(null);await assert.rejects(f.preview(id),{code:'42501'});await f.db.exec('reset role;set role anon');await assert.rejects(f.preview(id),{code:'42501'});});
 await test('payment cash rule matches uppercase and legacy sealed manifest exactly',async f=>{
   const id=await f.closure(0),visit=uuid();await f.q("insert into visits(id,seller_id,operator_id,status,domain_state,arrival_at) values($1,$2,$3,'cerrada','FINALIZADA','2026-01-02T11:00:00Z')",[visit,f.seller,f.op]);
   const methods=['EFECTIVO','CASH','TRANSFERENCIA','TRANSFER','TARJETA','CARD',null];for(let i=0;i<methods.length;i++)await f.q("insert into payments(id,seller_id,visit_id,status,amount,paid_at,seller_payment_method,reference) values($1,$2,$3,'capturado',$4,'2026-01-02T12:00:00Z',$5,$6)",[uuid(),f.seller,visit,(i+1)*10,methods[i],methods[i]===null?'EFECTIVO':null]);
   await f.db.exec('reset role;alter table route_closures disable trigger guard_journey_liquidation_seal');await f.actor(f.admin);
   await f.q('update route_closures set total_collected=280,sync_manifest=read_journey_manifest(id) where id=$1',[id]);
   await f.db.exec('reset role;alter table route_closures enable trigger guard_journey_liquidation_seal');await f.actor(f.admin);
   const p=await f.preview(id);assert.equal(p.ready,true);assert.equal(p.cashExpected,100);
   // Test the preflight's business-validation failure path in isolation. The
   // broad fixture uses a no-op validator; this does not retest production's
   // complete sale/payment rules, only delegation, friendly errors and reads.
   const store=uuid();await f.q('insert into stores(id,name) values($1,$2)',[store,'Abarrotes La Esperanza']);
   await f.q("update visits set store_id=$2,final_outcome='VENTA_REALIZADA' where id=$1",[visit,store]);
   await f.db.exec('reset role;alter table route_closures disable trigger guard_journey_liquidation_seal');await f.actor(f.admin);
   await f.q('update route_closures set sync_manifest=read_journey_manifest(id) where id=$1',[id]);
   await f.db.exec(`reset role;alter table route_closures enable trigger guard_journey_liquidation_seal;
     create or replace function sync_private.validate_visit_completion(v public.visits,movement_ids jsonb) returns void language plpgsql set search_path='' as $$begin
       if v.id='${visit}'::uuid then raise exception 'INTERNAL_SQL_PRIVATE_DETAIL unpaid cash sale' using errcode='23514';end if;end$$;`);
   await f.actor(f.admin);await f.db.exec('begin read only');const blocked=await f.preview(id);await f.db.exec('commit');
   assert.equal(blocked.ready,false);const issue=blocked.issues.find(x=>x.code==='VISIT_EVIDENCE_INCOMPLETE');assert.ok(issue);
   assert.equal(issue.storeName,'Abarrotes La Esperanza');assert.ok(issue.message.includes('venta de contado'));assert.ok(!issue.message.includes('INTERNAL_SQL_PRIVATE_DETAIL'));
 });
 await test('all seven collections compare exact bags, including duplicate multiplicity',async f=>{
   const id=await f.closure(0);await f.db.exec('reset role;alter table route_closures disable trigger guard_journey_liquidation_seal');await f.actor(f.admin);
   const actual=(await f.preview(id)).manifest;
   for(const key of ['visits','sales','saleItems','payments','changes','changeItems','movements']){
     const bad={...actual,[key]:[['duplicate'],['duplicate']]};await f.q('update route_closures set sync_manifest=$2 where id=$1',[id,JSON.stringify(bad)]);
     const issue=(await f.preview(id)).issues.find(x=>x.code==='MANIFEST_MISMATCH'&&x.collection===key);assert.equal(issue.expectedCount,2);assert.equal(issue.actualCount,0);
     assert.ok(issue.message.includes('original: 2, servidor: 0'));assert.ok(!issue.message.includes('changeItems'));assert.ok(!issue.message.includes('movements'));
   }
   await f.db.exec('reset role;alter table route_closures enable trigger guard_journey_liquidation_seal');
 });
 await test('failure after warehouse credit rolls back financial close, receipt, marker and load projection',async f=>{
   const l=await f.load(5),id=await f.closure(5,l),pkt=await f.packet(id);
   await f.db.exec("reset role;create function test_return_failure() returns trigger language plpgsql as $$begin if new.current_quantity=0 then raise exception 'injected projection failure' using errcode='23514';end if;return new;end$$;create trigger test_return_failure before update on seller_load_items for each row execute function test_return_failure();");await f.actor(f.admin);
   const before=await f.snapshot();await assert.rejects(f.confirm(id,pkt),{code:'23514'});assert.equal(await f.snapshot(),before);
 });
 await test('return markers cannot be forged, deleted, rewound or reopened by clients',async f=>{
   const l=await f.load(5),id=await f.closure(5,l),rid=uuid();await assert.rejects(f.q('insert into route_receptions(id,route_closure_id,inventory_returned_at,inventory_closed_through_at) values($1,$2,now(),now())',[rid,id]),{code:'42501'});
   const pkt=await f.packet(id);await f.confirm(id,pkt);const before=await f.snapshot();
   await assert.rejects(f.q('update route_closures set daily_closure_status=null where id=$1',[id]),{code:'PT409'});
   await assert.rejects(f.q('update route_receptions set inventory_closed_through_at=now() where id=$1',[pkt.receipt.id]));
   await assert.rejects(f.q('delete from route_receptions where id=$1',[pkt.receipt.id]));assert.equal(await f.snapshot(),before);
   await assert.rejects(f.q('update seller_load_items set received_quantity=999 where seller_load_id=$1',[l]),{code:'PT409'});
 });
 await test('changed ledger after a ready preview is rechecked with unchanged closure version',async f=>{
   const l=await f.load(5),id=await f.closure(5,l);assert.equal((await f.preview(id)).ready,true);const pkt=await f.packet(id);
   await f.load(2,'2026-01-02T13:00:00Z');const before=await f.snapshot();await assert.rejects(f.confirm(id,pkt),{code:'PT409'});assert.equal(await f.snapshot(),before);
 });
 await test('changed commercial manifest after preview cannot close even when original totals remain zero',async f=>{
   const id=await f.closure(0);assert.equal((await f.preview(id)).ready,true);const pkt=await f.packet(id);
   await f.q("insert into visits(id,seller_id,operator_id,status,domain_state,arrival_at) values($1,$2,$3,'cerrada','FINALIZADA','2026-01-02T11:00:00Z')",[uuid(),f.seller,f.op]);
   const before=await f.snapshot();await assert.rejects(f.confirm(id,pkt),{code:'PT409'});assert.equal(await f.snapshot(),before);
 });
 await test('missing completed journey is a valid blocked response, not an exception',async f=>{
   const id=await f.closure(0);await f.db.exec('reset role');await f.q("update seller_journeys set status='active' where id=(select journey_id from route_closures where id=$1)",[id]);await f.actor(f.admin);
   await f.db.exec('begin read only');const p=await f.preview(id);await f.db.exec('commit');assert.equal(p.ready,false);assert.equal(p.manifest,null);assert.equal(p.cashExpected,0);assert.deepEqual(p.expectedStock,[]);assert.ok(p.issues.some(x=>x.code==='INVALID_PERIOD'));
 });
 await test('related returned blockers are exact, scoped, complete and include archived receipts',async f=>{
   const id=await f.closure(0),a=await f.seedReturn({through:'2026-01-03T17:00:00Z',at:'2026-01-03T18:00:00Z'}),b=await f.seedReturn({through:'2026-01-04T17:00:00Z',at:'2026-01-04T18:00:00Z'});
   const route=uuid();await f.q('insert into routes(id,name,owner_operator_id) values($1,$2,$3)',[route,'Ruta Centro',f.op]);
   const foreignRoute=uuid();await f.q('insert into routes(id,name,owner_operator_id) values($1,$2,$3)',[foreignRoute,'Nombre privado de ruta ajena',f.other]);
   await f.q('update route_closures set route_id=$2 where id=$1',[b,foreignRoute]);
   await f.q('update route_closures set route_id=$2,started_at=$3,deleted_at=now() where id=$1',[a,route,'2026-01-03T10:00:00Z']);
   await f.q('update products set name=$2 where id=$1',[f.product,'Papa natural']);
   await f.q("update route_receptions set cash_expected=13,cash_received=12,received_at='2026-01-03T18:00:00Z' where route_closure_id=$1",[a]);
   await f.q('update route_reception_items set expected_quantity=3,received_quantity=2 where route_reception_id=(select id from route_receptions where route_closure_id=$1)',[a]);
   // Foreign operator and foreign seller have otherwise identical blocking dates.
   const foreignOp=await f.seedReturn({through:'2026-01-05T17:00:00Z',at:'2026-01-05T18:00:00Z'}),foreignSeller=await f.seedReturn({through:'2026-01-06T17:00:00Z',at:'2026-01-06T18:00:00Z'});
   await f.q('update route_closures set operator_id=$2 where id=$1',[foreignOp,f.other]);await f.q('update route_closures set seller_id=$2 where id=$1',[foreignSeller,f.other]);
   const before=await f.snapshot();await f.db.exec('begin read only');const p=await f.preview(id);await f.db.exec('commit');assert.equal(await f.snapshot(),before);
   assert.deepEqual(p.relatedLiquidations.map(x=>x.closureId).sort(),[a,b].sort());assert.equal(p.ready,false);
   const archived=p.relatedLiquidations.find(x=>x.closureId===a),plain=p.relatedLiquidations.find(x=>x.closureId===b);
   assert.equal(archived.archived,true);assert.equal(archived.routeName,'Ruta Centro');assert.equal(archived.journeyId,null);assert.equal(archived.cashExpected,13);assert.equal(archived.cashReceived,12);
   assert.equal(archived.receiptId,(await f.q('select id from route_receptions where route_closure_id=$1',[a]))[0].id);
   assert.deepEqual(archived.products,[{productId:f.product,productName:'Papa natural',expectedQuantity:3,receivedQuantity:2}]);
   assert.equal(plain.archived,false);assert.equal(plain.routeName,'Jornada sin ruta fija');assert.ok(!JSON.stringify(p.relatedLiquidations).includes('Nombre privado de ruta ajena'));assert.equal(plain.cashExpected,null);assert.equal(plain.cashReceived,null);
   for(const x of p.relatedLiquidations){assert.equal(x.confirmed,true);assert.equal(x.reason,'RETURN_RANGE_REVIEW');assert.equal(x.sellerId,f.seller);assert.equal(x.operatorId,f.op);assert.ok(!x.routeName.includes(x.closureId));}
   // Frontend may construct regular links only for these non-archived returned IDs.
   assert.deepEqual(p.relatedLiquidations.filter(x=>!x.archived).map(x=>'/liq/'+x.closureId),['/liq/'+b]);
   await f.actor(f.other);await assert.rejects(f.preview(id),{code:'42501'});
 });
 await test('related pending blockers preserve submitted stock and unknown receipts without inferring shared money',async f=>{
   const a=await f.closure(2,null,'2026-01-01T10:00:00Z','2026-01-01T12:00:00Z');
   const b=await f.closure(3,null,'2026-01-01T13:00:00Z','2026-01-01T15:00:00Z');
   const omitted=await f.closure(0,null,'2026-01-01T16:00:00Z','2026-01-01T17:00:00Z');
   await f.db.exec('reset role;alter table route_closures disable trigger guard_journey_liquidation_seal');
   await f.q('update route_closures set sync_manifest=null,total_collected=99 where id=$1',[a]);
   await f.q('update route_closures set sync_manifest=$2,total_collected=25 where id=$1',[b,JSON.stringify({payments:[[null,null,null,10,null,null,null,'EFECTIVO'],[null,null,null,15,null,null,null,'TARJETA']]})]);
   await f.q('update route_closures set sync_manifest=null,deleted_at=now() where id=$1',[omitted]);
   await f.db.exec('alter table route_closures enable trigger guard_journey_liquidation_seal');await f.actor(f.admin);
   const id=await f.closure(0),before=await f.snapshot();await f.db.exec('begin read only');const p=await f.preview(id);await f.db.exec('commit');assert.equal(await f.snapshot(),before);
   assert.deepEqual(p.relatedLiquidations.map(x=>x.closureId).sort(),[a,b].sort());assert.ok(p.issues.some(x=>x.code==='PENDING_HISTORICAL_RETURN'));
   const unknown=p.relatedLiquidations.find(x=>x.closureId===a),known=p.relatedLiquidations.find(x=>x.closureId===b);
   assert.equal(unknown.cashExpected,null);assert.equal(unknown.cashReceived,null);assert.equal(unknown.receiptId,null);assert.equal(unknown.receivedAt,null);
   assert.equal(known.cashExpected,10);assert.equal(known.cashReceived,null);assert.equal(known.confirmed,false);
   for(const x of p.relatedLiquidations){assert.equal(x.confirmed,false);assert.equal(x.reason,'PENDING_HISTORICAL_RETURN');assert.equal(x.products.length,1);assert.equal(x.products[0].receivedQuantity,null);assert.equal(x.products[0].productName,'Producto sin nombre');}
   assert.equal(unknown.products[0].expectedQuantity,2);assert.equal(known.products[0].expectedQuantity,3);
   // Malformed historical payment evidence also stays unknown instead of throwing.
   await f.db.exec('reset role;alter table route_closures disable trigger guard_journey_liquidation_seal');await f.q('update route_closures set sync_manifest=$2 where id=$1',[b,JSON.stringify({payments:{partial:true}})]);await f.db.exec('alter table route_closures enable trigger guard_journey_liquidation_seal');await f.actor(f.admin);
   assert.equal((await f.preview(id)).relatedLiquidations.find(x=>x.closureId===b).cashExpected,null);
 });
 console.log(`PASS ${checks} isolated PostgreSQL/PGlite scenarios. No remote writes or migrations.`);
}
module.exports={fixture};
if(require.main===module)run().catch(e=>{console.error(e.message,e.code??'',e.detail??'');process.exitCode=1});
