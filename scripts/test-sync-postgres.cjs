const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

async function run() {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  const admin = randomUUID(), seller = randomUUID(), outsider = randomUUID(), operator = randomUUID();
  const supervisor = randomUUID(), otherOperator = randomUUID();
  const closure = randomUUID(), second = randomUUID(), product = randomUUID(), receipt = randomUUID();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      grant usage on schema auth to authenticated;
      grant execute on function auth.uid() to authenticated;
      create table auth.users(id uuid primary key);
      create table public.roles(id uuid primary key,name text,deleted_at timestamptz);
      create table public.user_roles(user_id uuid,role_id uuid references public.roles,deleted_at timestamptz);
      create table public.user_operator_memberships(user_id uuid,operator_id uuid,active boolean);
      create table public.products(id uuid primary key,current_stock numeric,owner_operator_id uuid);
      create table public.seller_loads(id uuid primary key,seller_id uuid,operator_id uuid,deleted_at timestamptz);
      create table public.seller_load_items(id uuid primary key,seller_load_id uuid,product_id uuid,deleted_at timestamptz);
      create table public.seller_journeys(id uuid primary key,seller_id uuid,operator_id uuid,deleted_at timestamptz);
      create table public.route_closures(id uuid primary key,seller_id uuid,operator_id uuid,updated_at timestamptz default now(),
        reception_id uuid,reception_status text,sync_status text,seller_load_id uuid,journey_id uuid,route_execution_id uuid,deleted_at timestamptz,route_id uuid);
      create table public.route_closure_items(id uuid primary key,route_closure_id uuid references public.route_closures,
        product_id uuid references public.products,expected_quantity integer not null,counted_quantity integer not null,deleted_at timestamptz);
      create table public.route_receptions(id uuid primary key,reception_number text unique not null,
        route_closure_id uuid not null references public.route_closures,supervisor_id uuid references auth.users,
        received_at timestamptz not null,total_expected_units numeric default 0,total_received_units numeric default 0,
        has_discrepancies boolean,notes text,created_at timestamptz default now(),updated_at timestamptz default now());
      create table public.route_reception_items(id uuid primary key,route_reception_id uuid references public.route_receptions,
        product_id uuid references public.products,expected_quantity numeric,received_quantity numeric,
        discrepancy_quantity numeric,discrepancy_reason text);
      create function public.set_updated_at() returns trigger language plpgsql as $$ begin new.updated_at=clock_timestamp(); return new; end $$;
      create trigger updated before update on public.route_closures for each row execute function public.set_updated_at();
      create function public.process_matured_prospect_trials(uuid) returns void language plpgsql as $$ begin return; end $$;
      create function public.get_commercial_store_map() returns jsonb language sql as $$ select '{}'::jsonb $$;
      create function public.review_store_edit_permission_request(uuid,boolean,text) returns jsonb language sql as $$ select '{}'::jsonb $$;
      create function public.update_store_with_permission(uuid,jsonb,numeric,numeric) returns jsonb language sql as $$ select '{}'::jsonb $$;
      grant all on all tables in schema public to authenticated, anon;
      insert into auth.users values('${admin}'),('${seller}'),('${outsider}'),('${supervisor}');
      insert into public.roles values(gen_random_uuid(),'Administrador',null),(gen_random_uuid(),'Prospector',null),
        (gen_random_uuid(),'Supervisor',null);
      insert into public.user_roles select '${admin}',id,null from public.roles where name='Administrador';
      insert into public.user_roles select '${seller}',id,null from public.roles where name='Prospector';
      insert into public.user_roles select '${supervisor}',id,null from public.roles where name='Supervisor';
      insert into public.user_operator_memberships values('${admin}','${operator}',true),('${seller}','${operator}',true),
        ('${supervisor}','${operator}',true),('${supervisor}','${otherOperator}',false);
      insert into public.products values('${product}',43,'${operator}');
      insert into public.route_closures(id,seller_id,operator_id) values('${closure}','${seller}','${operator}'),('${second}','${seller}','${operator}');
    `);
    await db.exec(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261010071616_sync_reception_contract.sql'),'utf8'));
    await db.exec(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261014232733_liquidation_physical_count_contract.sql'),'utf8'));
    await db.exec(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261015003643_liquidation_issue_categories.sql'),'utf8'));
    await db.exec(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261015003749_liquidation_immutable_confirmation.sql'),'utf8'));
    await db.exec(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261015013940_sync_bounded_business_conflicts.sql'),'utf8'));
    async function actor(id, role = 'authenticated') {
      await db.exec('reset role');
      await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id || '']);
      await db.exec('set role ' + role);
    }
    await actor(null,'anon');
    await assert.rejects(db.query('select * from public.products'), { code:'42501' });
    await assert.rejects(db.query('select public.get_commercial_store_map()'), { code:'42501' });
    await actor(seller);
    assert.equal((await db.query('select * from public.route_closures')).rows.length,2);
    assert.equal((await db.query('update public.user_roles set role_id=(select id from public.roles where name=$1) returning *',['Administrador'])).rows.length,0);
    // UPDATE can be silently filtered by RLS, so check the role remained unchanged too.
    assert.equal((await db.query("select sync_private.has_role(array['Administrador']) as allowed")).rows[0].allowed,false);
    await assert.rejects(db.query("update public.route_closures set daily_closure_status='closed' where id=$1",[closure]), { code:'42501' });
    await db.query('insert into public.route_closure_items(id,route_closure_id,product_id,expected_quantity,counted_quantity) values($1,$2,$3,43,null)',[randomUUID(),closure,product]);
    assert.equal((await db.query('select counted_quantity from public.route_closure_items')).rows[0].counted_quantity,null);
    await actor(outsider);
    assert.equal((await db.query('select * from public.route_closures')).rows.length,0);
    await actor(supervisor);
    assert.equal((await db.query('select sync_private.can_supervise($1) as allowed',[operator])).rows[0].allowed,true);
    assert.equal((await db.query('select sync_private.can_supervise($1) as allowed',[otherOperator])).rows[0].allowed,false,
      'inactive membership cannot authorize a supervisor');
    assert.equal((await db.query('select sync_private.can_supervise($1) as allowed',[randomUUID()])).rows[0].allowed,false,
      'supervisor authority is limited to their operator');
    assert.equal((await db.query('select * from public.route_closures')).rows.length,2);
    await actor(null,'postgres');
    await db.query("update public.roles set deleted_at=now() where name='Supervisor'");
    await actor(supervisor);
    assert.equal((await db.query('select sync_private.can_supervise($1) as allowed',[operator])).rows[0].allowed,false,
      'retired role cannot keep receiving permission');
    assert.equal((await db.query('select * from public.route_closures')).rows.length,0);
    await actor(admin);
    const version = (await db.query('select updated_at from public.route_closures where id=$1',[closure])).rows[0].updated_at;
    const received = { id:receipt,route_closure_id:closure,supervisor_id:admin,received_by:admin,received_at:'2026-10-10T05:00:00Z',
      total_expected_units:43,total_received_units:43,cash_expected:1863,cash_received:1863,notes:'Local QA' };
    const items = [{ id:randomUUID(),route_reception_id:receipt,product_id:product,expected_quantity:43,received_quantity:43 }];
    const close = { daily_closure_status:'closed',daily_closure_closed_at:'2026-10-10T05:00:00Z',daily_closure_closed_by:admin,
      daily_closure_closed_by_name:'QA Admin',daily_closure_received_cash:1863,daily_closure_cash_difference:0,
      daily_closure_snapshot:{ inventoryContract:'physical-count-v2', receivedCash:1863,
        merchandise:{finalStock:[{productId:product,quantity:43}],expectedFinalStock:[{productId:product,quantity:43}],differences:[]},
        money:{expectedCash:1863,receivedCash:1863,difference:0},totals:{inventoryDifferenceUnits:0},differences:[],justification:null },daily_closure_justification:null };
    const confirm = (receiptInput=received,itemInput=items,closeInput=close,versionInput=version,closureInput=closure) =>
      db.query('select public.confirm_route_liquidation($1,$2,$3,$4,$5) as result',
        [closureInput,JSON.stringify(receiptInput),JSON.stringify(itemInput),JSON.stringify(closeInput),versionInput]);
    await assert.rejects(confirm(received,[{...items[0],product_id:randomUUID()}]), { code:'23514' });
    await assert.rejects(confirm({...received,total_expected_units:0,total_received_units:0},[]), {code:'23514'},'empty products cannot silently return zero stock');
    await assert.rejects(confirm(received,[{...items[0],received_quantity:42.5}]), {code:'23514'});
    await assert.rejects(confirm(received,[items[0],items[0]]), {code:'23514'});
    await assert.rejects(confirm({...received,total_expected_units:42},[{...items[0],expected_quantity:42}]), {code:'23514'});
    await assert.rejects(confirm(received,items,{...close,daily_closure_snapshot:{receivedCash:1863}}), {code:'23514'},'old incomplete pending packets require review, not silent repair');
    await assert.rejects(confirm(received,items,{...close,daily_closure_snapshot:{...close.daily_closure_snapshot,
      merchandise:{...close.daily_closure_snapshot.merchandise,finalStock:[{productId:product,quantity:42}]}}}), {code:'23514'});
    const discrepancy={type:'inventory',productId:product,quantityDifference:-1};
    const shortReceipt={...received,total_received_units:42};
    const shortItems=[{...items[0],received_quantity:42}];
    const shortSnapshot={...close.daily_closure_snapshot,merchandise:{...close.daily_closure_snapshot.merchandise,
      finalStock:[{productId:product,quantity:42}],differences:[discrepancy]},differences:[discrepancy],totals:{inventoryDifferenceUnits:1}};
    await assert.rejects(confirm(shortReceipt,shortItems,{...close,daily_closure_snapshot:shortSnapshot}), {code:'23514'},'physical shortage requires justification');
    assert.equal((await db.query('select count(*)::int n from public.route_receptions')).rows[0].n,0,'failed product rolls back receipt');
    assert.equal((await db.query('select daily_closure_status from public.route_closures where id=$1',[closure])).rows[0].daily_closure_status,null);
    const legacyComplete=structuredClone(close);
    legacyComplete.daily_closure_snapshot.differences=[{type:'documents',code:'MISSING_REMISSIONS',quantityDifference:1}];
    delete legacyComplete.daily_closure_snapshot.inventoryContract;
    const accepted = (await confirm(received,items,legacyComplete)).rows[0].result;
    assert.equal(accepted.reception_id,receipt);
    assert.deepEqual((await confirm()).rows[0].result,accepted,'lost-response replay preserves original receipt and version');
    await assert.rejects(confirm({...received,cash_received:1900},items,{...close,daily_closure_received_cash:1900}), { code:'23514' });
    await assert.rejects(db.query('update public.route_closures set daily_closure_received_cash=0 where id=$1',[closure]), { code:'23514' });
    const secondReceipt={...received,id:randomUUID(),route_closure_id:second};
    await assert.rejects(confirm(secondReceipt,[{...items[0],id:randomUUID(),route_reception_id:secondReceipt.id}],close,'2000-01-01T00:00:00Z',second), { code:'PT409' });
    assert.equal((await db.query('select count(*)::int n from public.route_receptions')).rows[0].n,1,'stale version does not create a receipt');
    assert.equal(Number((await db.query('select current_stock from public.products')).rows[0].current_stock),43,'liquidation does not manufacture a stock transfer');
    await actor(seller);
    assert.equal((await db.query('select * from public.route_reception_items')).rows.length,1,'seller can read their receipt');
    await assert.rejects(confirm(), { code:'42501' });
    await actor(outsider);
    assert.equal((await db.query('select * from public.route_receptions')).rows.length,0);
    assert.equal((await db.query('select * from public.route_reception_items')).rows.length,0);
    await actor(admin);
    // A true zero-stock journey is valid; a loaded product must still be explicitly counted at zero.
    const zeroProduct=randomUUID(), zeroLoad=randomUUID();
    await actor(null,'postgres');
    await db.query('insert into public.products values($1,0,$2)',[zeroProduct,operator]);
    await db.query('insert into public.seller_loads values($1,$2,$3,null)',[zeroLoad,seller,operator]);
    await db.query('insert into public.seller_load_items values($1,$2,$3,null)',[randomUUID(),zeroLoad,zeroProduct]);
    await db.query('update public.route_closures set seller_load_id=$1 where id=$2',[zeroLoad,second]);
    await actor(admin);
    const zeroVersion=(await db.query('select updated_at from public.route_closures where id=$1',[second])).rows[0].updated_at;
    const zeroReceipt={...received,id:randomUUID(),route_closure_id:second,total_expected_units:0,total_received_units:0,cash_expected:0,cash_received:0};
    const zeroClose={...close,daily_closure_received_cash:0,daily_closure_snapshot:{...close.daily_closure_snapshot,receivedCash:0,
      money:{expectedCash:0,receivedCash:0,difference:0},merchandise:{finalStock:[{productId:zeroProduct,quantity:0}],expectedFinalStock:[{productId:zeroProduct,quantity:0}],differences:[]}}};
    await assert.rejects(confirm(zeroReceipt,[],zeroClose,zeroVersion,second),{code:'23514'},'zero is a count, not a missing product');
    const zeroItems=[{id:randomUUID(),route_reception_id:zeroReceipt.id,product_id:zeroProduct,expected_quantity:0,received_quantity:0}];
    await confirm(zeroReceipt,zeroItems,zeroClose,zeroVersion,second);
    const replay=await confirm(zeroReceipt,zeroItems,{...zeroClose,daily_closure_snapshot:{}},null,second);
    assert.equal(replay.rows[0].result.reception_id,zeroReceipt.id,'confirmed legacy replay bypasses only new snapshot checks');
    await actor(null,'postgres');
    await assert.rejects(db.query('update public.route_reception_items set received_quantity=0 where route_reception_id=$1',[receipt]),{code:'23514'});
    await assert.rejects(db.query('delete from public.route_receptions where id=$1',[receipt]),{code:'23514'});
    await assert.rejects(db.query('update public.route_closure_items set expected_quantity=0 where route_closure_id=$1',[closure]),{code:'23514'});
    await assert.rejects(db.query('delete from public.route_closures where id=$1',[closure]),{code:'23514'});
    const newJourney=randomUUID(),newExecution=randomUUID();
    await db.query('insert into public.seller_journeys values($1,$2,$3,null)',[newJourney,seller,operator]);
    const insertClosure=(id,j=newJourney,e=newExecution,s=seller)=>db.query('insert into public.route_closures(id,seller_id,operator_id,journey_id,route_execution_id) values($1,$2,$3,$4,$5)',[id,s,operator,j,e]);
    await insertClosure(randomUUID());
    await assert.rejects(insertClosure(randomUUID(),newJourney,randomUUID()),{code:'23505'},'one closure per journey');
    await assert.rejects(insertClosure(randomUUID(),null,newExecution),{code:'23505'},'one closure per execution');
    await assert.rejects(insertClosure(randomUUID(),newJourney,randomUUID(),outsider),{code:'23514'},'journey cannot be attributed to another seller');
    await require('./journey-seal-postgres-cases.cjs')({db,actor,admin,seller,operator,outsider,product});
    console.log('PASS: PostgreSQL permissions, complete/zero/integer physical packets, receipt/snapshot agreement, mandatory shortage justification, rollback, valid legacy packets, replay, immutable money and stale versions.');
  } finally { await db.close(); }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
