const assert = require('node:assert/strict');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');

async function run() {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  const admin=randomUUID(), worker=randomUUID(), outsider=randomUUID(), seller=randomUUID();
  const operator=randomUUID(), other=randomUUID(), product=randomUUID(), second=randomUUID();
  try {
    await db.exec(`create role authenticated; create role anon; create schema auth; create schema sync_private;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      create table public.operators(id uuid primary key,active boolean default true,code text,name text);
      create table public.user_operator_memberships(user_id uuid,operator_id uuid,active boolean,is_primary boolean default true);
      create table public.routes(id uuid primary key,owner_operator_id uuid,deleted_at timestamptz);
      create table public.route_plans(id uuid primary key,route_id uuid,seller_id uuid);
      create table public.route_assignments(id uuid primary key,route_id uuid,user_id uuid,is_active boolean);
      create table public.user_profiles(user_id uuid,is_active boolean,deleted_at timestamptz);
      create table public.load_plans(id uuid primary key,route_id uuid,seller_id uuid,plan_date date,status text,
        suggested_by_system boolean,authorized_by uuid,authorized_at timestamptz,prepared_by uuid,prepared_at timestamptz,deleted_at timestamptz);
      create table public.load_plan_items(id uuid primary key,load_plan_id uuid,product_id uuid,suggested_quantity integer,authorized_quantity integer,prepared_quantity integer);
      create table public.seller_loads(id uuid primary key,load_plan_id uuid,seller_id uuid,operator_id uuid,route_plan_id uuid,status text,
        created_at timestamptz default now(),updated_at timestamptz default now(),received_at timestamptz,deleted_at timestamptz);
      create table public.seller_load_items(id uuid primary key,seller_load_id uuid,product_id uuid,expected_quantity integer,received_quantity integer,
        current_quantity integer,owner_operator_id uuid,custodian_operator_id uuid,updated_at timestamptz default now(),deleted_at timestamptz);
      create table public.test_roles(user_id uuid,name text);
      create table public.roles(id uuid primary key,name text,deleted_at timestamptz);
      create table public.user_roles(user_id uuid,role_id uuid,deleted_at timestamptz);
      create function sync_private.has_role(names text[]) returns boolean language sql stable security definer set search_path='' as
        $$ select exists(select 1 from public.test_roles where user_id=auth.uid() and name=any(names)) $$;
      grant usage on schema auth,sync_private to authenticated;
      create table public.products(id uuid primary key,owner_operator_id uuid,current_stock integer);
      create table public.operator_inventory_stock(product_id uuid,owner_operator_id uuid,custodian_operator_id uuid references public.operators,
        quantity numeric,updated_at timestamptz,primary key(product_id,owner_operator_id,custodian_operator_id));
      create table public.operator_inventory_movements(id uuid primary key,product_id uuid references public.products,owner_operator_id uuid,
        custodian_operator_id uuid,quantity numeric not null,direction text,movement_type text,reference_type text,reference_id uuid,
        source_operator_id uuid,target_operator_id uuid,actor_user_id uuid,occurred_at timestamptz,notes text,created_at timestamptz);
      create function public.apply_stock() returns trigger language plpgsql as $$ begin
        if new.direction='OUT' then
          update public.operator_inventory_stock set quantity=quantity-new.quantity where product_id=new.product_id
            and owner_operator_id=new.owner_operator_id and custodian_operator_id=new.custodian_operator_id and quantity>=new.quantity;
          if not found then raise exception 'Insufficient stock' using errcode='23514'; end if;
        else
          insert into public.operator_inventory_stock values(new.product_id,new.owner_operator_id,new.custodian_operator_id,new.quantity,now())
            on conflict(product_id,owner_operator_id,custodian_operator_id) do update set quantity=public.operator_inventory_stock.quantity+excluded.quantity;
        end if; return new; end $$;
      create trigger apply_stock after insert on public.operator_inventory_movements for each row execute function public.apply_stock();
      create table public.operator_inventory_transfers(id uuid primary key,product_id uuid,owner_operator_id uuid,source_operator_id uuid,
        target_operator_id uuid,quantity numeric,status text,requested_by uuid,confirmed_by uuid,confirmed_at timestamptz,notes text,created_at timestamptz,updated_at timestamptz);
      insert into auth.users values('${admin}'),('${worker}'),('${outsider}'),('${seller}');
      insert into public.operators(id) values('${operator}'),('${other}');
      insert into public.test_roles values('${admin}','Administrador'),('${worker}','Produccion'),('${seller}','Vendedor');
      insert into public.roles values('${seller}','Vendedor',null);
      insert into public.user_roles values('${seller}','${seller}',null);
      insert into public.user_operator_memberships(user_id,operator_id,active) values('${worker}','${operator}',true),('${seller}','${operator}',true);
      insert into public.products values('${product}','${operator}',10),('${second}','${operator}',20);
      insert into public.operator_inventory_stock values('${product}','${operator}','${operator}',10,now()),('${second}','${operator}','${operator}',20,now());`);
    await db.exec(fs.readFileSync('supabase/migrations/20261010081047_sync_operational_contract.sql','utf8'));
    await db.exec(fs.readFileSync('supabase/migrations/20261010212618_sync_inventory_precision.sql','utf8'));
    await db.exec(fs.readFileSync('supabase/migrations/20261010084835_sync_shared_planning.sql','utf8'));
    await db.exec(fs.readFileSync('supabase/migrations/20261010212410_sync_warehouse_offline_completion.sql','utf8'));
    await db.exec(fs.readFileSync('supabase/migrations/20261010212905_sync_atomic_smart_production.sql','utf8'));
    await db.exec(fs.readFileSync('supabase/migrations/20261010223530_sync_transfer_target_catalog.sql','utf8'));
    await db.exec(fs.readFileSync('supabase/migrations/20261011052110_sync_warehouse_movement_notes.sql','utf8'));
    await db.exec(fs.readFileSync('supabase/migrations/20261011053109_sync_purchase_amount_precision.sql','utf8'));
    await db.exec(fs.readFileSync('supabase/migrations/20261010140430_sync_atomic_seller_load.sql','utf8'));
    const guards=fs.readFileSync('supabase/migrations/20261010143943_sync_atomic_write_guards.sql','utf8');
    await db.exec('begin;\n'+guards.slice(guards.indexOf('create function sync_private.guard_load_receipt()')));
    await db.exec('grant select on public.products,public.routes to authenticated');
    await db.exec(fs.readFileSync('supabase/migrations/20261015012845_sync_bounded_business_conflicts.sql','utf8'));
    async function actor(id,role='authenticated') { await db.exec('reset role'); await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id||'']); await db.exec('set role '+role); }
    const batch=randomUUID();
    const movement={id:randomUUID(),batch_id:batch,product_id:product,operator_id:operator,delta:5,actor_user_id:worker,reason:'QA'};
    const apply=(rows=[movement])=>db.query('select public.apply_warehouse_batch($1) result',[JSON.stringify(rows)]);
    await actor(null,'anon'); await assert.rejects(apply(),{code:'42501'});
    await actor(outsider); await assert.rejects(apply([{...movement,actor_user_id:outsider}]),{code:'42501'});
    await assert.rejects(db.query('select * from public.list_inventory_transfer_targets($1)',[operator]),{code:'42501'});
    await actor(seller); await assert.rejects(apply([{...movement,actor_user_id:seller}]),{code:'42501'});
    await actor(worker);
    const targets=(await db.query('select * from public.list_inventory_transfer_targets($1)',[operator])).rows;
    assert.equal(targets.length,1);assert.equal(targets[0].id,other);
    assert.deepEqual(Object.keys(targets[0]).sort(),['active','code','id','name'],'target catalog exposes no private operator contact or finance fields');
    const smart=randomUUID();
    const packetOrder={id:randomUUID(),operator_id:operator,order_number:'ATOMIC-QA',date:'2026-10-10',status:'pending',responsible:'QA',created_by:'QA',observations:''};
    const packetItem={id:randomUUID(),production_order_id:packetOrder.id,product_id:second,product_name:'QA',product_sku:'',suggested_quantity:2,
      demand_suggested_quantity:2,stock_at_planning:20,produced_quantity:2,inventory_applied_at:null,inventory_movement_ids:[]};
    const smartCommit=(o=packetOrder,i=[packetItem],m=[],v={})=>db.query('select public.commit_smart_production($1,$2,$3,$4) result',
      [JSON.stringify(o),JSON.stringify(i),JSON.stringify(m),JSON.stringify(v)]);
    const smartCreated=(await smartCommit()).rows[0].result;
    assert.equal((await smartCommit()).rows[0].result.updated_at,smartCreated.updated_at,'whole production lost creation response replay');
    const smartMovement={...movement,id:randomUUID(),batch_id:packetOrder.id,product_id:second,delta:2,reason:'ENTRADA_PRODUCCION'};
    const completeItem={...packetItem,inventory_applied_at:'2026-10-10T01:00:00Z',inventory_movement_ids:[smartMovement.id]};
    const smartVersions={[packetOrder.id]:smartCreated.updated_at,[packetItem.id]:smartCreated.item_ids[0].updated_at};
    await assert.rejects(smartCommit({...packetOrder,status:'completed'},[completeItem],[],smartVersions),{code:'23514'});
    await assert.rejects(smartCommit({...packetOrder,status:'completed'},[completeItem],[smartMovement],{}),{code:'PT409'});
    await assert.rejects(smartCommit({...packetOrder,status:'completed'},[{...completeItem,product_name:null}],[smartMovement],smartVersions),{code:'23502'},'item write failure rolls back preceding inventory entry');
    await actor(admin,'postgres');
    assert.equal((await db.query('select current_stock from public.products where id=$1',[second])).rows[0].current_stock,'20');
    assert.equal((await db.query('select count(*)::int n from public.warehouse_movements where id=$1',[smartMovement.id])).rows[0].n,0);
    await actor(worker);
    const smartComplete=(await smartCommit({...packetOrder,status:'completed'},[completeItem],[smartMovement],smartVersions)).rows[0].result;
    assert.equal((await smartCommit({...packetOrder,status:'completed'},[completeItem],[smartMovement],smartVersions)).rows[0].result.updated_at,smartComplete.updated_at,'complete production replay does not increment stock twice');
    await assert.rejects(smartCommit(packetOrder,[packetItem],[],{[packetOrder.id]:smartComplete.updated_at,[packetItem.id]:smartComplete.item_ids[0].updated_at}),{code:'23514'});
    await actor(admin,'postgres');
    await db.query('update public.products set current_stock=20 where id=$1',[second]);
    await db.query('update public.operator_inventory_stock set quantity=20 where product_id=$1',[second]);
    await actor(worker);
    await assert.rejects(db.query("insert into public.smart_production_orders(id,order_number,date,status,responsible,created_by) values($1,'QA','2026-10-10','pending','QA','QA')",[smart]),{code:'42501'},'partial production header must use its packet');
    await actor(worker,'postgres');
    await db.query("insert into public.smart_production_orders(id,order_number,date,status,responsible,created_by) values($1,'QA','2026-10-10','pending','QA','QA')",[smart]);
    await actor(worker);
    assert.equal((await db.query('select operator_id from public.smart_production_orders where id=$1',[smart])).rows[0].operator_id,operator);
    await actor(seller);
    assert.equal((await db.query('select count(*)::int n from public.smart_production_orders')).rows[0].n,0);
    await assert.rejects(db.query("insert into public.smart_production_orders(id,operator_id,order_number,date,status,responsible,created_by) values($1,$2,'QA','2026-10-10','pending','QA','QA')",[randomUUID(),operator]),{code:'42501'});
    await actor(worker);
    await assert.rejects(apply([movement,{...movement,id:randomUUID(),product_id:second,delta:-21}]),{code:'23514'});
    await actor(admin,'postgres');
    assert.equal((await db.query('select current_stock from public.products where id=$1',[product])).rows[0].current_stock,'10','second movement failure rolls back the first');
    await actor(worker); await apply(); await apply();
    await assert.rejects(apply([{...movement,delta:6}]),{code:'23514'});
    const order={id:randomUUID(),kind:'purchase',operator_id:operator,created_by:worker,document:{id:null,status:'pending',items:[{productId:product,quantity:3,unitCost:2,subtotal:6}]}};
    order.document.id=order.id;
    const commit=(row=order,version=null,rows=[])=>db.query('select public.commit_warehouse_order($1,$2,$3) result',[JSON.stringify(row),JSON.stringify(rows),version]);
    const created=(await commit()).rows[0].result;
    assert.equal((await commit()).rows[0].result.id,order.id,'lost order response replay');
    const entry={...movement,id:randomUUID(),batch_id:order.id,delta:3,reason:'ENTRADA_COMPRA'};
    const received={...order,document:{...order.document,status:'received',inventoryMovementIds:[entry.id]}};
    await assert.rejects(commit(received,null,[entry]),{code:'PT409'});
    await assert.rejects(commit(received,created.updated_at,[]),{code:'23514'},'a missing movement cannot close the order');
    await assert.rejects(commit(received,created.updated_at,[{...entry,delta:4}]),{code:'23514'},'order quantity must match stock delta');
    const receipt=(await commit(received,created.updated_at,[entry])).rows[0].result;
    assert.equal((await commit(received,created.updated_at,[entry])).rows[0].result.id,order.id);
    await assert.rejects(commit({...order,document:{...order.document,status:'cancelled'}},receipt.updated_at),{code:'23514'});
    const decimalOrder={id:randomUUID(),kind:'purchase',operator_id:operator,created_by:worker,
      document:{status:'pending',items:[{productId:second,quantity:0.1,unitCost:0.2,subtotal:0.1*0.2}]}};
    decimalOrder.document.id=decimalOrder.id;
    await commit(decimalOrder);
    const badDecimalId=randomUUID();
    await assert.rejects(commit({...decimalOrder,id:badDecimalId,document:{...decimalOrder.document,id:badDecimalId,items:[{productId:second,quantity:0.1,unitCost:0.2,subtotal:1}]}}),{code:'23514'},'cent comparison still rejects a forged subtotal');
    const offlineProduction={id:randomUUID(),kind:'production',operator_id:operator,created_by:worker,
      document:{status:'pending',productId:second,quantity:3}};
    offlineProduction.document.id=offlineProduction.id;
    const productionCreated=(await commit(offlineProduction)).rows[0].result;
    const producedMovement={...movement,id:randomUUID(),batch_id:offlineProduction.id,product_id:second,delta:3,reason:'ENTRADA_PRODUCCION'};
    const completedProduction={...offlineProduction,document:{...offlineProduction.document,status:'completed',inventoryMovementIds:[producedMovement.id]}};
    await assert.rejects(commit(completedProduction,productionCreated.updated_at,[]),{code:'23514'},'coalescing never permits missing inventory');
    await commit(completedProduction,productionCreated.updated_at,[producedMovement]);
    await commit(completedProduction,productionCreated.updated_at,[producedMovement]);
    await actor(admin,'postgres');
    assert.equal((await db.query('select current_stock from public.products where id=$1',[second])).rows[0].current_stock,'23','offline completion and lost response apply inventory once');
    await actor(worker);
    const transfer={id:randomUUID(),product_id:product,owner_operator_id:operator,source_operator_id:operator,target_operator_id:other,
      quantity:4,status:'CONFIRMED',requested_by:worker,confirmed_by:worker,created_at:new Date().toISOString(),updated_at:new Date().toISOString()};
    const out={id:randomUUID(),product_id:product,owner_operator_id:operator,custodian_operator_id:operator,quantity:4,direction:'OUT',movement_type:'TRANSFER_OUT',
      reference_type:'operator_inventory_transfer',reference_id:transfer.id,source_operator_id:operator,target_operator_id:other,actor_user_id:worker};
    const incoming={...out,id:randomUUID(),custodian_operator_id:other,direction:'IN',movement_type:'TRANSFER_IN'};
    const confirm=(t=transfer,o=out,i=incoming)=>db.query('select public.confirm_operator_transfer($1,$2,$3) result',[JSON.stringify(t),JSON.stringify(o),JSON.stringify(i)]);
    await assert.rejects(confirm(transfer,out,{...incoming,quantity:3}),{code:'23514'});
    await confirm(); await confirm();
    await assert.rejects(confirm({...transfer,quantity:5},{...out,quantity:5},{...incoming,quantity:5}),{code:'23514'});
    await actor(admin,'postgres');
    assert.equal((await db.query('select current_stock from public.products where id=$1',[product])).rows[0].current_stock,'18');
    assert.equal((await db.query('select quantity from public.operator_inventory_stock where product_id=$1 and custodian_operator_id=$2',[product,operator])).rows[0].quantity,'14');
    assert.equal((await db.query('select quantity from public.operator_inventory_stock where product_id=$1 and custodian_operator_id=$2',[product,other])).rows[0].quantity,'4');
    const load=randomUUID(),route=randomUUID();
    await db.query('insert into public.routes values($1,$2,null)',[route,operator]);
    await db.query('insert into public.route_assignments values($1,$2,$3,true)',[randomUUID(),route,seller]);
    await db.query('insert into public.user_profiles values($1,true,null)',[seller]);
    await db.query('insert into public.user_profiles values($1,true,null)',[worker]);
    const header={id:load,seller_id:seller,operator_id:operator,created_at:'2026-10-10T01:00:00Z'};
    const loadItems=[product,second].map(id=>({id:randomUUID(),seller_load_id:load,product_id:id,expected_quantity:4}));
    const createLoad=()=>db.query('select public.create_seller_load_with_items($1,$2) result',[JSON.stringify(header),JSON.stringify(loadItems)]);
    await actor(seller);await assert.rejects(createLoad(),{code:'42501'},'seller cannot authorize a new warehouse allocation');
    await actor(worker);
    await assert.rejects(db.query('select public.create_seller_load_with_items($1,$2)',
      [JSON.stringify({...header,seller_id:worker}),JSON.stringify(loadItems)]),{code:'23514'},'membership alone does not make a production worker a seller');
    const preparedPlan=randomUUID(),differentLoad=randomUUID();
    await actor(admin,'postgres');
    await db.query("insert into public.load_plans(id,route_id,seller_id,plan_date,status) values($1,$2,$3,current_date,'preparado')",[preparedPlan,route,seller]);
    await db.query('insert into public.load_plan_items(id,load_plan_id,product_id,prepared_quantity) values($1,$2,$3,2)',[randomUUID(),preparedPlan,product]);
    await actor(worker);
    await assert.rejects(db.query('select public.create_seller_load_with_items($1,$2)',
      [JSON.stringify({...header,id:differentLoad,load_plan_id:preparedPlan}),JSON.stringify([{...loadItems[0],id:randomUUID(),seller_load_id:differentLoad}])]),
      {code:'23514'},'prepared plan quantity cannot silently become a larger assignment');
    const createdLoad=(await createLoad()).rows[0].result;
    assert.equal((await createLoad()).rows[0].result.id,load,'allocation replay creates one plan and load');
    const loadMoves=loadItems.map(item=>({id:randomUUID(),batch_id:load,product_id:item.product_id,operator_id:operator,
      delta:-4,actor_user_id:seller,reason:'SALIDA_ALMACEN_CARGA'}));
    const receive=(moves=loadMoves,version=createdLoad.updated_at)=>db.query('select public.receive_seller_load($1,$2,$3,$4) result',
      [load,JSON.stringify(moves),version,'2026-10-10T01:10:00Z']);
    await actor(outsider);await assert.rejects(receive(),{code:'42501'});
    await actor(seller);await assert.rejects(receive(loadMoves,null),{code:'PT409'});
    await assert.rejects(receive(loadMoves.slice(0,1)),{code:'23514'});
    await actor(admin,'postgres');
    await db.query('update public.operator_inventory_stock set quantity=1 where product_id=$1 and custodian_operator_id=$2',[second,operator]);
    await actor(seller);await assert.rejects(receive(),{code:'23514'});
    await actor(admin,'postgres');
    assert.equal((await db.query('select current_stock from public.products where id=$1',[product])).rows[0].current_stock,'18','second stock failure rolls back the first debit');
    assert.equal((await db.query('select received_at from public.seller_loads where id=$1',[load])).rows[0].received_at,null);
    await db.query('update public.operator_inventory_stock set quantity=20 where product_id=$1 and custodian_operator_id=$2',[second,operator]);
    await actor(seller);await receive();await receive();
    await actor(admin,'postgres');
    await db.exec('grant select,update on public.seller_loads to authenticated; grant select,update,delete on public.operator_inventory_movements to authenticated;');
    await actor(seller);
    await assert.rejects(db.query('update public.seller_loads set received_at=now() where id=$1',[load]),{code:'42501'},'direct receipt cannot skip the stock transaction');
    await assert.rejects(db.query('delete from public.operator_inventory_movements where id=$1',[loadMoves[0].id]),{code:'42501'},'confirmed inventory cannot be erased');
    await actor(admin,'postgres');
    assert.equal((await db.query('select current_stock from public.products where id=$1',[product])).rows[0].current_stock,'14');
    assert.equal((await db.query('select sum(received_quantity)::int n from public.seller_load_items where seller_load_id=$1',[load])).rows[0].n,8);
    await actor(worker);
    const fractional={...movement,id:randomUUID(),batch_id:randomUUID(),product_id:second,delta:0.125,reason:'ENTRADA_PRODUCCION',notes:'QA observation'};
    await apply([fractional]);await apply([fractional]);
    await actor(admin,'postgres');
    assert.equal((await db.query('select current_stock from public.products where id=$1',[second])).rows[0].current_stock,'19.125','fractional quantity is exact and replays once');
    assert.equal((await db.query('select quantity from public.operator_inventory_stock where product_id=$1 and custodian_operator_id=$2',[second,operator])).rows[0].quantity,'16.125','both warehouse views retain the same fractional delta');
    const journal=(await db.query('select movement_type,notes from public.operator_inventory_movements where id=$1',[fractional.id])).rows[0];
    assert.equal(journal.movement_type,'FINISHED_GOODS_ENTRY');assert.equal(journal.notes,'QA observation');
    console.log('PASS: PostgreSQL warehouse rollback, delta replay, actor/role permissions, order versions and atomic two-sided transfer.');
  } finally { await db.close(); }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
