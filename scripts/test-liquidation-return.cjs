const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const vm=require('node:vm');
const {randomUUID}=require('node:crypto');
const root=path.resolve(__dirname,'..');

async function run() {
  const {PGlite}=await import('@electric-sql/pglite');
  const db=new PGlite();
  const admin=randomUUID(),seller=randomUUID(),op=randomUUID(),other=randomUUID();
  const product=randomUUID(),second=randomUUID(),load=randomUUID(),journey=randomUUID(),closure=randomUUID(),receipt=randomUUID();
  try {
    await db.exec(`create role anon; create role authenticated; create schema auth; create schema sync_private;
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      create function sync_private.can_supervise(uuid) returns boolean language sql as $$select auth.uid()='${admin}'::uuid and $1='${op}'::uuid$$;
      create function sync_private.can_warehouse(uuid) returns boolean language sql as $$select sync_private.can_supervise($1)$$;
      create table products(id uuid primary key,owner_operator_id uuid,current_stock numeric);
      create table seller_journeys(id uuid primary key,finished_at timestamptz);
      create table seller_loads(id uuid primary key,seller_id uuid,operator_id uuid,status text,received_at timestamptz,started_at timestamptz,closed_at timestamptz,updated_at timestamptz);
      create table seller_load_items(id uuid primary key,seller_load_id uuid,current_quantity numeric,updated_at timestamptz);
      create table route_closures(id uuid primary key,seller_id uuid,operator_id uuid,seller_load_id uuid,journey_id uuid,closed_at timestamptz,
        daily_closure_status text,daily_closure_closed_at timestamptz,reception_id uuid);
      create table route_receptions(id uuid primary key,route_closure_id uuid,total_expected_units numeric,total_received_units numeric);
      create table route_reception_items(id uuid primary key,route_reception_id uuid,product_id uuid,expected_quantity numeric,received_quantity numeric);
      create table warehouse_movements(id uuid primary key,batch_id uuid,product_id uuid,operator_id uuid,delta numeric,actor_user_id uuid,reason text);
      create table operator_inventory_movements(id uuid primary key,product_id uuid,owner_operator_id uuid,custodian_operator_id uuid,quantity numeric,direction text,
        movement_type text,reference_type text,reference_id uuid,actor_user_id uuid,notes text);
      grant usage on schema auth,sync_private to authenticated;
      grant all on all tables in schema public to authenticated;
      insert into products values('${product}','${op}',20),('${second}','${op}',30);
      insert into seller_journeys values('${journey}','2026-10-07T03:30:00Z');
      insert into seller_loads values('${load}','${seller}','${op}','recibida_conforme','2026-10-06T21:00:00Z',null,null,now());
      insert into seller_load_items values(gen_random_uuid(),'${load}',43,now());
      insert into route_closures values('${closure}','${seller}','${op}','${load}','${journey}','2026-10-07T03:30:00Z',null,null,'${receipt}');
      insert into route_receptions values('${receipt}','${closure}',43,43);
      insert into route_reception_items values(gen_random_uuid(),'${receipt}','${product}',22,22),(gen_random_uuid(),'${receipt}','${second}',21,21);`);
    await db.exec(fs.readFileSync(path.join(root,'supabase/migrations/20261011052214_sync_warehouse_movement_notes.sql'),'utf8'));
    await db.exec(fs.readFileSync(path.join(root,'supabase/migrations/20261012205812_route_liquidation_inventory_return.sql'),'utf8'));
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[admin]);
    await db.exec('set role authenticated');
    await db.query("update route_closures set daily_closure_status='closed',daily_closure_closed_at=now() where id=$1",[closure]);
    assert.equal(Number((await db.query('select sum(current_stock) n from products')).rows[0].n),93);
    assert.equal(Number((await db.query('select current_quantity from seller_load_items')).rows[0].current_quantity),0);
    assert.equal((await db.query('select status from seller_loads')).rows[0].status,'cerrada');
    assert.equal(new Date((await db.query('select inventory_closed_through_at from route_receptions')).rows[0].inventory_closed_through_at).toISOString(),'2026-10-07T03:30:00.000Z');
    await db.query('select public.return_route_inventory($1)',[closure]);
    assert.equal(Number((await db.query('select sum(current_stock) n from products')).rows[0].n),93,'retry never adds stock twice');
    assert.equal(Number((await db.query('select count(*) n from warehouse_movements')).rows[0].n),2);
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[other]);
    await assert.rejects(db.query('select public.return_route_inventory($1)',[closure]),{code:'42501'});
    await db.exec('reset role; set role anon');
    await assert.rejects(db.query('select public.return_route_inventory($1)',[closure]),{code:'42501'});
    await db.exec('reset role');
    const bad=randomUUID(),badReceipt=randomUUID();
    await db.query('insert into route_closures select $1,seller_id,operator_id,seller_load_id,journey_id,closed_at,null,null,$2 from route_closures where id=$3',[bad,badReceipt,closure]);
    await db.query('insert into route_receptions(id,route_closure_id,total_expected_units,total_received_units) values($1,$2,1,1)',[badReceipt,bad]);
    await db.query('insert into route_reception_items values($1,$2,$3,1,1)',[randomUUID(),badReceipt,randomUUID()]);
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[admin]);
    await db.exec('set role authenticated');
    await assert.rejects(db.query("update route_closures set daily_closure_status='closed',daily_closure_closed_at=now() where id=$1",[bad]),{code:'23514'});
    assert.equal((await db.query('select daily_closure_status from route_closures where id=$1',[bad])).rows[0].daily_closure_status,null,'failed return rolls back financial close');
    await db.exec('reset role');
    await db.query('update route_reception_items set product_id=$1 where route_reception_id=$2',[product,badReceipt]);
    await db.exec('set role authenticated');
    await assert.rejects(db.query("update route_closures set daily_closure_status='closed',daily_closure_closed_at=now() where id=$1",[bad]),{code:'23514'},'a second closure cannot return the same load again');
    assert.equal(Number((await db.query('select sum(current_stock) n from products')).rows[0].n),93);
    await db.exec('reset role');
    await db.exec(`alter table seller_loads add column deleted_at timestamptz;
      alter table seller_load_items add column product_id uuid,add column deleted_at timestamptz;
      alter table route_closures add column updated_at timestamptz default now(),add column reception_status text,
        add column deleted_at timestamptz,add column route_execution_id uuid,add column route_id uuid,
        add column operational_closure_status text,add column daily_closure_closed_by uuid,add column daily_closure_closed_by_name text,
        add column daily_closure_received_cash numeric,add column daily_closure_cash_difference numeric,
        add column daily_closure_justification jsonb,add column daily_closure_snapshot jsonb;
      alter table route_receptions add column reception_number text,add column supervisor_id uuid,add column received_by uuid,
        add column received_at timestamptz,add column cash_expected numeric,add column cash_received numeric,
        add column cash_difference numeric,add column has_discrepancies boolean,add column notes text;
      alter table route_reception_items add column discrepancy_quantity numeric,add column discrepancy_reason text;
      create table route_closure_items(id uuid primary key,route_closure_id uuid,product_id uuid,expected_quantity numeric,deleted_at timestamptz);
      grant all on route_closure_items to authenticated;`);
    await db.exec('alter table seller_journeys add column seller_id uuid,add column operator_id uuid,add column deleted_at timestamptz');
    await db.query('update seller_journeys set seller_id=$1,operator_id=$2',[seller,op]);
    await db.query('update route_closures set journey_id=null where id=$1',[bad]);
    await db.exec(fs.readFileSync(path.join(root,'supabase/migrations/20261014232733_liquidation_physical_count_contract.sql'),'utf8'));
    await db.exec(fs.readFileSync(path.join(root,'supabase/migrations/20261015003643_liquidation_issue_categories.sql'),'utf8'));
    await db.exec(fs.readFileSync(path.join(root,'supabase/migrations/20261015003749_liquidation_immutable_confirmation.sql'),'utf8'));
    await db.exec(fs.readFileSync(path.join(root,'supabase/migrations/20261015013940_sync_bounded_business_conflicts.sql'),'utf8'));
    const physicalClosure=randomUUID(),physicalLoad=randomUUID(),physicalReceipt=randomUUID(),physicalJourney=randomUUID();
    await db.query("insert into seller_journeys(id,seller_id,operator_id,finished_at) values($1,$2,$3,'2026-10-14T22:59:00Z')",[physicalJourney,seller,op]);
    await db.query("insert into seller_loads(id,seller_id,operator_id,status,received_at) values($1,$2,$3,'recibida_conforme','2026-10-06T21:00:00Z')",[physicalLoad,seller,op]);
    await db.query('insert into seller_load_items(id,seller_load_id,product_id,current_quantity) values($1,$2,$3,3)',[randomUUID(),physicalLoad,product]);
    await db.query("insert into route_closures(id,seller_id,operator_id,seller_load_id,journey_id,closed_at) values($1,$2,$3,$4,$5,'2026-10-14T22:59:00Z')",[physicalClosure,seller,op,physicalLoad,physicalJourney]);
    await db.query('insert into route_closure_items values($1,$2,$3,3,null)',[randomUUID(),physicalClosure,product]);
    await db.exec('set role authenticated');
    const version=(await db.query('select updated_at from route_closures where id=$1',[physicalClosure])).rows[0].updated_at;
    const packet={id:physicalReceipt,route_closure_id:physicalClosure,supervisor_id:admin,received_by:admin,
      received_at:'2026-10-14T23:00:00Z',cash_expected:0,cash_received:0,total_expected_units:3,total_received_units:2};
    const packetItems=[{id:randomUUID(),route_reception_id:physicalReceipt,product_id:product,expected_quantity:3,received_quantity:2}];
    const justification={reason:'Faltante confirmado',observations:'Prueba aislada',userId:admin,quantityDifference:1,amountDifference:0};
    const difference={type:'inventory',productId:product,quantityDifference:-1};
    const close={daily_closure_status:'closed',daily_closure_closed_at:'2026-10-14T23:00:00Z',daily_closure_closed_by:admin,
      daily_closure_received_cash:0,daily_closure_cash_difference:0,daily_closure_justification:justification,
      daily_closure_snapshot:{inventoryContract:'physical-count-v2',receivedCash:0,money:{expectedCash:0,receivedCash:0,difference:0},
        merchandise:{expectedFinalStock:[{productId:product,quantity:3}],finalStock:[{productId:product,quantity:2}],differences:[difference]},
        differences:[difference],totals:{inventoryDifferenceUnits:1},justification}};
    const confirm=()=>db.query('select confirm_route_liquidation($1,$2,$3,$4,$5)',[physicalClosure,JSON.stringify(packet),JSON.stringify(packetItems),JSON.stringify(close),version]);
    await assert.rejects(db.query("update route_closures set daily_closure_status='closed' where id=$1",[physicalClosure]),{code:'23514'},'direct table writes cannot bypass packet validation');
    await db.exec('reset role');
    await db.exec('alter table warehouse_movements add constraint simulate_warehouse_failure check(delta<>2)');
    await db.exec('set role authenticated');
    await assert.rejects(confirm(),{code:'23514'},'warehouse failure must abort the whole financial confirmation');
    assert.equal((await db.query('select count(*)::int n from route_receptions where id=$1',[physicalReceipt])).rows[0].n,0);
    assert.equal((await db.query('select count(*)::int n from route_reception_items where route_reception_id=$1',[physicalReceipt])).rows[0].n,0);
    assert.equal(Number((await db.query('select current_quantity from seller_load_items where seller_load_id=$1',[physicalLoad])).rows[0].current_quantity),3);
    assert.equal((await db.query('select daily_closure_status from route_closures where id=$1',[physicalClosure])).rows[0].daily_closure_status,null);
    await db.exec('reset role');
    await db.exec('alter table warehouse_movements drop constraint simulate_warehouse_failure');
    await db.exec('set role authenticated');
    const accepted=(await confirm()).rows;
    assert.deepEqual((await confirm()).rows,accepted,'lost response replays without another warehouse return');
    assert.equal(Number((await db.query('select sum(current_stock) n from products')).rows[0].n),95,'warehouse receives two physically counted pieces, not three expected');
    assert.equal(Number((await db.query('select current_quantity from seller_load_items where seller_load_id=$1',[physicalLoad])).rows[0].current_quantity),0);
  } finally {await db.close();}
  const m={exports:{}};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root,'src/domain/seller-operation/rebuildInventory.ts'),'utf8'),
    {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:m.exports});
  const returns=[{seller_id:seller,closed_through_at:'2026-10-07T03:30:00Z',product_ids:[product]}];
  const loads=[{id:load,seller_id:seller,received_at:'2026-10-06T21:00:00Z',seller_load_items:[{product_id:product,received_quantity:205}]}];
  const movements=[{product_id:product,seller_id:seller,quantity:-164,created_at:'2026-10-07T03:00:00Z'}];
  assert.equal(m.exports.rebuildReceivedInventory(movements,loads,returns)[0].quantity,0,'confirmed receipt closes historical inventory even with legacy delta mismatch');
  loads.push({id:randomUUID(),seller_id:seller,received_at:'2026-10-08T15:00:00Z',seller_load_items:[{product_id:product,received_quantity:20}]});
  movements.push({product_id:product,seller_id:seller,quantity:-3,created_at:'2026-10-08T16:00:00Z'});
  assert.equal(m.exports.rebuildReceivedInventory(movements,loads,returns)[0].quantity,17,'return cannot erase a later day inventory');
  console.log('PASS: full confirmation/receipt/warehouse rollback, actual two-of-three physical return, exactly-once retry, direct-write guard, seller zero, permissions and later-day preservation.');
}
run().catch(error=>{console.error(error);process.exitCode=1;});
