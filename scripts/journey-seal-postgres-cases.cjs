const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');

module.exports=async function journeySealCases({db,actor,admin,seller,operator,outsider,product}) {
  await actor(null,'postgres');
  const schema=JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/public-schema-20261010.json'),'utf8'));
  for(const name of ['visits','sales','sale_items','payments','change_headers','change_items','movements','operator_inventory_movements']) {
    const table=schema.find(t=>t.name===name);
    await db.exec(`create table public.${name}(${table.columns.map(c=>`${c.name} ${c.type}${c.name==='id'?' primary key':''}`).join(',')});
      grant select,insert,update,delete on public.${name} to authenticated;`);
  }
  await db.exec(`alter table public.seller_journeys add column started_at timestamptz,add column finished_at timestamptz,
    add column status text,add column updated_at timestamptz;
    alter table public.route_closures add column started_at timestamptz,add column closed_at timestamptz,
    add column sales_count integer,add column total_sold numeric,add column total_collected numeric,add column pieces_sold numeric;
    create function sync_private.can_sell(op uuid,person uuid) returns boolean language sql stable as
      $$ select auth.uid()=person or sync_private.can_supervise(op) $$;
    grant execute on function sync_private.can_sell(uuid,uuid) to authenticated;
    create function sync_private.can_warehouse(op uuid) returns boolean language sql stable as $$ select sync_private.can_supervise(op) $$;
    create table public.warehouse_movements(id uuid primary key,batch_id uuid,product_id uuid,operator_id uuid,
      delta numeric,actor_user_id uuid,reason text,created_at timestamptz default now());
    grant select on public.warehouse_movements to authenticated;
    alter table public.seller_loads add column status text,add column received_at timestamptz,add column started_at timestamptz,
      add column closed_at timestamptz,add column updated_at timestamptz;
    alter table public.seller_load_items add column current_quantity numeric,add column updated_at timestamptz;
    alter table public.visits enable row level security;
    create policy test_visit_read on public.visits for select to authenticated
      using(seller_id=auth.uid() or sync_private.can_supervise(operator_id));
    create policy test_visit_write on public.visits for all to authenticated
      using(seller_id=auth.uid()) with check(seller_id=auth.uid());
  `);
  const apply=async name=>db.exec(fs.readFileSync(path.join(__dirname,'../supabase/migrations',name),'utf8'));
  await apply('20261015052256_sync_visit_domain_contract.sql');
  await apply('20261011052214_sync_warehouse_movement_notes.sql');
  await apply('20261012205812_route_liquidation_inventory_return.sql');
  await apply('20261016221224_journey_completeness_seal.sql');
  const insert=async(table,row)=>{
    const keys=Object.keys(row);
    return db.query(`insert into public.${table}(${keys.join(',')}) values(${keys.map((_,i)=>'$'+(i+1)).join(',')})`,Object.values(row));
  };
  const start='2026-10-15T23:00:00.000Z',end='2026-10-16T02:30:00.000Z';
  const j=randomUUID(),c=randomUUID(),v=randomUUID(),s=randomUUID(),i=randomUUID(),p=randomUUID(),m=randomUUID();
  const change=randomUUID(),changeItem=randomUUID();
  await insert('seller_journeys',{id:j,seller_id:seller,operator_id:operator,started_at:start,finished_at:end,status:'completed'});
  await insert('visits',{id:v,seller_id:seller,operator_id:operator,store_id:randomUUID(),status:'en_curso',
    domain_state:'EN_PRIMER_INTENTO',arrival_at:'2026-10-16T01:00:00.123456Z',created_at:'2026-10-16T01:00:00.123456Z'});
  const visit=(await db.query('select * from public.visits where id=$1',[v])).rows[0];
  await insert('sales',{id:s,visit_id:v,seller_id:seller,seller_operator_id:operator,store_id:visit.store_id,
    status:'capturada',sale_type:'contado',subtotal:26,discount_total:0,total:26,sold_at:'2026-10-16T01:01:00Z'});
  await insert('sale_items',{id:i,sale_id:s,product_id:product,quantity:2,unit_price:13,discount_amount:0,subtotal:26});
  await insert('payments',{id:p,visit_id:v,seller_id:seller,store_id:visit.store_id,amount:26,status:'capturado',paid_at:'2026-10-16T01:02:00Z',
    seller_payment_method:'EFECTIVO',seller_cash_received:26,seller_cash_change:0});
  await insert('movements',{id:m,visit_id:v,seller_id:seller,store_id:visit.store_id,product_id:product,quantity:-2,reason:'SALIDA_VENTA_VENDEDOR'});
  await insert('change_headers',{id:change,visit_id:v,seller_id:seller,store_id:visit.store_id,change_type:'CAMBIO'});
  await insert('change_items',{id:changeItem,change_id:change,product_id:product,direction:'received',quantity:1});
  await db.query("update public.visits set status='cerrada',domain_state='FINALIZADA',final_outcome='VENTA_REALIZADA',departure_at='2026-10-16T01:03:00Z' where id=$1",[v]);
  await insert('route_closures',{id:c,journey_id:j,seller_id:seller,operator_id:operator,started_at:start,closed_at:end,
    sales_count:1,total_sold:26,total_collected:26,pieces_sold:2});
  await insert('route_closure_items',{id:randomUUID(),route_closure_id:c,product_id:product,expected_quantity:1,counted_quantity:null});
  const read=async()=> (await db.query('select public.read_journey_manifest($1) x',[c])).rows[0].x;
  await actor(seller);
  const expected=await read();
  assert.equal(expected.visits[0][5],'2026-10-16T01:00:00.123Z');
  // Compare the real IndexedDB manifest builder with the real PostgreSQL reader.
  require('fake-indexeddb/auto');
  const {makeDb}=require('./test-sync-durability.cjs');
  const {fixture}=require('./test-sync-recovery.cjs');
  const local=makeDb();await local.delete();await local.open();
  try {
    const f=fixture({realDb:local,online:false});f.control.userId=seller;
    f.load('@/lib/offline/syncIdentity').setSyncIdentity(seller);
    for(const [remote,cache] of [['visits','visits'],['sales','sales'],['sale_items','saleItems'],['payments','payments'],['change_headers','changes'],['change_items','changeItems']]) {
      for(const raw of (await db.query('select * from public.'+remote)).rows) {
        const row=JSON.parse(JSON.stringify(raw));
        await local[cache].put({...row,local_id:row.id,remote_id:row.id,sync_status:'synced'});
      }
    }
    const raw=(await db.query('select * from public.movements where id=$1',[m])).rows[0];
    await local.syncSourceRows.put({key:m,userId:seller,scope:'own',table:'movements',recordId:m,hash:'x',row:raw,available:true});
    const manifest=await f.load('@/lib/offline/journeyManifest').buildJourneyManifest({seller_id:seller,operator_id:operator,started_at:start,closed_at:end});
    assert.deepEqual(JSON.parse(JSON.stringify(manifest)),expected,'client/server agree on all seven collections and payment evidence');
  } finally {await local.delete();}
  await actor(outsider);
  await assert.rejects(read(),{code:'42501'});
  await actor(null,'anon');
  await assert.rejects(read(),{code:'42501'});
  await actor(admin);
  await assert.rejects(db.query("update public.route_closures set daily_closure_status='closed' where id=$1",[c]),{code:'PT409'},'missing original manifest blocks even direct REST update');
  await assert.rejects(db.query('update public.route_closures set sync_manifest=$2 where id=$1',[c,expected]),{code:'42501'},'supervisor cannot invent source manifest');
  await actor(seller);
  await db.query('update public.route_closures set sync_manifest=$2 where id=$1',[c,expected]);
  await assert.rejects(db.query('update public.route_closures set sync_manifest=$2 where id=$1',[c,{...expected,sales:[]}]),{code:'PT409'});
  await actor(null,'postgres');
  await assert.rejects(db.query('delete from public.route_closures where id=$1',[c]),{code:'PT409'});
  await assert.rejects(db.query("update public.seller_journeys set finished_at=finished_at+interval '1 hour' where id=$1",[j]),{code:'PT409'});
  await assert.rejects(db.query("update public.route_closures set started_at=started_at+interval '1 hour' where id=$1",[c]),{code:'PT409'});
  await actor(admin);
  const rid=randomUUID();
  const receipt={id:rid,route_closure_id:c,supervisor_id:admin,received_by:admin,received_at:'2026-10-16T03:00:00Z',
    total_expected_units:1,total_received_units:1,cash_expected:26,cash_received:26};
  const lines=[{id:randomUUID(),route_reception_id:rid,product_id:product,expected_quantity:1,received_quantity:1}];
  const close={daily_closure_status:'closed',daily_closure_closed_at:'2026-10-16T03:00:00Z',daily_closure_closed_by:admin,
    daily_closure_closed_by_name:'QA',daily_closure_received_cash:26,daily_closure_cash_difference:0,daily_closure_justification:null,
    daily_closure_snapshot:{inventoryContract:'physical-count-v2',journeyManifest:expected,receivedCash:26,
      merchandise:{finalStock:[{productId:product,quantity:1}],expectedFinalStock:[{productId:product,quantity:1}],differences:[]},
      money:{expectedCash:26,receivedCash:26,difference:0},totals:{inventoryDifferenceUnits:0},differences:[],justification:null}};
  const version=(await db.query('select updated_at from public.route_closures where id=$1',[c])).rows[0].updated_at;
  const confirm=async(packet=close)=> (await db.query('select public.confirm_route_liquidation($1,$2,$3,$4,$5) x',
    [c,receipt,lines,packet,version])).rows[0].x;
  const tableState=async()=> (await db.query(`select jsonb_build_object(
    'closure',(select to_jsonb(t) from public.route_closures t where id=$1),
    'receipts',(select jsonb_agg(to_jsonb(t)) from public.route_receptions t where route_closure_id=$1),
    'stock',(select current_stock from public.products where id=$2),
    'warehouse',(select jsonb_agg(to_jsonb(t) order by id) from public.warehouse_movements t)) x`,[c,product])).rows[0].x;
  const rejectUnchanged=async(label)=>{
    const before=await tableState(); await assert.rejects(confirm(),{code:'PT409'},label);
    assert.deepEqual(await tableState(),before,'no receipt/money/stock changes on '+label);
  };
  const badCash=structuredClone(close);badCash.daily_closure_snapshot.money.expectedCash=25;
  await assert.rejects(confirm(badCash),{code:'23514'});
  for(const key of ['visits','sales','saleItems','payments','changes','changeItems','movements']) {
    const wrong=structuredClone(close);wrong.daily_closure_snapshot.journeyManifest[key]=[];
    // Even empty collections cannot be replaced by a supervisor-authored different manifest.
    if(expected[key].length) await assert.rejects(confirm(wrong),{code:'PT409'},key);
  }
  for(const [table,id,field,value] of [['sales',s,'total',27],['sale_items',i,'quantity',3],['payments',p,'seller_payment_method','TARJETA'],['movements',m,'quantity',-1],
    ['change_headers',change,'change_type','OTHER'],['change_items',changeItem,'quantity',2],['visits',v,'departure_at','2026-10-16T01:04:00Z']]) {
    await actor(null,'postgres');
    const old=(await db.query(`select ${field} x from public.${table} where id=$1`,[id])).rows[0].x;
    await db.query(`update public.${table} set ${field}=$2 where id=$1`,[id,value]);
    await actor(admin);await rejectUnchanged(table+' mismatch');
    await actor(null,'postgres');await db.query(`update public.${table} set ${field}=$2 where id=$1`,[id,old]);
  }
  await actor(null,'postgres');
  await db.exec('alter table public.payments enable row level security');
  await actor(admin);await rejectUnchanged('missing or inaccessible payment');
  await actor(null,'postgres');
  await db.exec(`create policy test_payment_read on public.payments for select to authenticated using(seller_id=auth.uid() or sync_private.can_supervise('${operator}'::uuid))`);
  await actor(admin);
  const stockBefore=Number((await db.query('select current_stock from public.products where id=$1',[product])).rows[0].current_stock);
  const ack=await confirm();assert.equal(ack.id,c);
  assert.equal(Number((await db.query('select current_stock from public.products where id=$1',[product])).rows[0].current_stock),stockBefore+1,
    'warehouse return commits only with the verified seal');
  const sealed=(await db.query('select daily_closure_snapshot x from public.route_closures where id=$1',[c])).rows[0].x;
  assert.equal(sealed.serverSeal.contract,'journey-v1');assert.ok(sealed.serverSeal.hash);
  assert.deepEqual(ack.server_seal,sealed.serverSeal,'ACK contains the stored authoritative seal');
  assert.deepEqual(await confirm(),ack,'lost response replay keeps receipt and seal');
  assert.equal(Number((await db.query('select current_stock from public.products where id=$1',[product])).rows[0].current_stock),stockBefore+1,
    'seal retry never returns merchandise twice');
  await actor(null,'postgres');
  await assert.rejects(insert('payments',{id:randomUUID(),visit_id:v,seller_id:seller,store_id:visit.store_id,amount:1,status:'capturado',paid_at:'2026-10-16T01:05:00Z'}),{code:'PT409'},'late phantom cannot invalidate seal');
  await assert.rejects(db.query('delete from public.sale_items where id=$1',[i]),{code:'PT409'});
  await assert.rejects(db.query('update public.payments set seller_id=$2 where id=$1',[p,outsider]),{code:'PT409'});
  const laterVisit=randomUUID();
  await insert('visits',{id:laterVisit,seller_id:seller,operator_id:operator,store_id:visit.store_id,status:'en_curso',
    domain_state:'EN_PRIMER_INTENTO',arrival_at:'2026-10-17T01:00:00Z'});
  await insert('payments',{id:randomUUID(),visit_id:laterVisit,seller_id:seller,store_id:visit.store_id,amount:1,status:'capturado',paid_at:'2026-10-17T01:05:00Z'});
  console.log('PASS: complete journey seal with actual liquidation RPC, RLS/anonymous/source ownership, immutable period, missing/changed finance rollback, server seal, lost-response replay, late-write rejection and later-day collections.');
};
