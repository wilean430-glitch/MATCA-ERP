const assert=require('node:assert/strict');
const fs=require('node:fs');
const {randomUUID}=require('node:crypto');
async function run(){
  const {PGlite}=await import('@electric-sql/pglite');const db=new PGlite();
  const admin=randomUUID(),seller=randomUUID(),colleague=randomUUID(),supervisor=randomUUID(),op=randomUUID(),other=randomUUID(),route=randomUUID();
  const ids=[randomUUID(),randomUUID(),randomUUID()];
  try{
    await db.exec(`create role anon;create role authenticated;create schema auth;create schema sync_private;
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      create table auth.users(id uuid primary key);
      create table public.user_profiles(user_id uuid primary key,is_active boolean,deleted_at timestamptz);
      create table public.roles(id uuid primary key,name text,deleted_at timestamptz);
      create table public.user_roles(user_id uuid,role_id uuid,deleted_at timestamptz);
      create table public.user_operator_memberships(user_id uuid,operator_id uuid,active boolean);
      create table public.operators(id uuid primary key,active boolean);
      create table public.routes(id uuid primary key,owner_operator_id uuid,default_seller_id uuid,deleted_at timestamptz);
      create table public.route_stores(id uuid primary key,route_id uuid,is_active boolean,sequence integer);
      create table public.route_executions(id uuid primary key,route_id uuid,seller_id uuid,deleted_at timestamptz,status text,started_at timestamptz);
      create table public.visits(id uuid primary key,route_id uuid,seller_id uuid,deleted_at timestamptz,status text,arrival_at timestamptz,created_at timestamptz);
      create table public.financial_sentinel(id integer primary key,total numeric,stock numeric);
      insert into public.financial_sentinel values(1,468,49);
      create function sync_private.has_role(names text[]) returns boolean language sql stable security definer set search_path='' as $$
        select exists(select 1 from public.user_profiles p where p.user_id=auth.uid() and p.is_active and p.deleted_at is null)
          and exists(select 1 from public.user_roles u join public.roles r on r.id=u.role_id where u.user_id=auth.uid()
            and u.deleted_at is null and r.deleted_at is null and r.name=any(names)) $$;
      create function sync_private.is_member(op uuid) returns boolean language sql stable security definer set search_path='' as $$
        select exists(select 1 from public.user_operator_memberships m join public.operators o on o.id=m.operator_id
          where m.user_id=auth.uid() and m.operator_id=op and m.active and o.active) $$;
      create function sync_private.can_supervise(op uuid) returns boolean language sql stable security invoker set search_path='' as $$
        select sync_private.has_role(array['Administrador']) or sync_private.has_role(array['Supervisor']) and sync_private.is_member(op) $$;
      grant usage on schema auth,sync_private to authenticated;
      grant select on all tables in schema public to authenticated;
      grant insert on public.route_executions,public.visits to authenticated;
      alter table public.routes enable row level security;
      create policy route_read on public.routes for select to authenticated using(sync_private.can_supervise(owner_operator_id) or sync_private.is_member(owner_operator_id));
      insert into public.operators values('${op}',true),('${other}',true);
      insert into public.routes values('${route}','${op}','${seller}',null);
    `);
    for(const [user,role,operator] of [[admin,'Administrador',op],[seller,'Prospector',op],[colleague,'Vendedor',other],[supervisor,'Supervisor',other]]){
      const roleId=randomUUID();await db.query('insert into auth.users values($1)',[user]);
      await db.query('insert into public.user_profiles values($1,true,null)',[user]);
      await db.query('insert into public.roles values($1,$2,null)',[roleId,role]);
      await db.query('insert into public.user_roles values($1,$2,null)',[user,roleId]);
      await db.query('insert into public.user_operator_memberships values($1,$2,true)',[user,operator]);
    }
    for(let index=0;index<ids.length;index++)await db.query('insert into public.route_stores values($1,$2,true,$3)',[ids[index],route,index+1]);
    await db.exec(fs.readFileSync('supabase/migrations/20261017024303_route_daily_orders.sql','utf8'));
    const actor=async(user,role='authenticated')=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user??'']);await db.exec('set role '+role);};
    const date=(await db.query("select (clock_timestamp() at time zone 'America/Mexico_City')::date::text d")).rows[0].d;
    const order=[ids[2],ids[0],ids[1]];
    const insert=()=>db.query('insert into public.route_daily_orders(route_id,work_date,operator_id,seller_id,stop_ids) values($1,$2,$3,$4,$5) returning *',[route,date,op,seller,order]);
    await actor(null,'anon');await assert.rejects(db.query('select * from public.route_daily_orders'),{code:'42501'});
    await actor(seller);await assert.rejects(insert(),{code:'42501'});
    await actor(supervisor);await assert.rejects(insert(),{code:'42501'});
    await actor(admin);const first=(await insert()).rows[0];assert.equal(first.revision,1);assert.equal(first.updated_by,admin);
    await actor(seller);assert.equal((await db.query('select * from public.route_daily_orders')).rows.length,1);
    await actor(colleague);assert.equal((await db.query('select * from public.route_daily_orders')).rows.length,0);
    await actor(supervisor);assert.equal((await db.query('select * from public.route_daily_orders')).rows.length,0);
    await actor(admin);
    const update=(stopIds,revision,enabled=true)=>db.query('update public.route_daily_orders set stop_ids=$1,expected_revision=$2,enabled=$3 where route_id=$4 returning *',[stopIds,revision,enabled,route]);
    for(const bad of [[ids[0],ids[0],ids[1]],[ids[0]],ids.map(()=>randomUUID())])await assert.rejects(update(bad,1),{code:'PT409'});
    await assert.rejects(update(ids,0),{code:'PT409'});
    const second=(await update(ids,1)).rows[0];assert.equal(second.revision,2);
    assert.equal((await update(ids,1)).rows[0].revision,2,'lost response replay keeps the same confirmed version');
    await assert.rejects(update(order,1),{code:'PT409'});
    assert.equal((await update(ids,2,false)).rows[0].revision,3);
    assert.equal((await update(order,3,true)).rows[0].revision,4);
    await assert.rejects(db.query("update public.route_daily_orders set work_date=work_date+1"),{code:'PT409'});
    await assert.rejects(db.query('delete from public.route_daily_orders'),{code:'42501'});
    await actor(seller);await db.query("insert into public.route_executions(id,route_id,seller_id,status,started_at) values($1,$2,$3,'active',clock_timestamp())",[randomUUID(),route,seller]);
    await actor(admin);await assert.rejects(update(ids,4),{code:'PT409'});
    assert.equal((await update(order,3,true)).rows[0].revision,4,'an exact confirmation replay remains safe after departure');
    await db.exec('reset role');await db.exec('delete from public.route_executions');
    await actor(seller);await db.query("insert into public.visits(id,route_id,seller_id,status,arrival_at,created_at) values($1,$2,$3,'en_curso',clock_timestamp(),clock_timestamp())",[randomUUID(),route,seller]);
    await actor(admin);await assert.rejects(update(ids,4),{code:'PT409'});
    await db.exec('reset role');await db.exec('delete from public.visits');
    await db.query('update public.route_stores set is_active=false where id=$1',[ids[0]]);
    await actor(seller);assert.equal((await db.query('select * from public.route_daily_orders')).rows.length,0,'changed stop membership hides a stale plan');
    await db.exec('reset role');await db.query('update public.route_stores set is_active=true where id=$1',[ids[0]]);
    await db.exec('reset role');await db.query('update public.user_profiles set is_active=false where user_id=$1',[seller]);
    await actor(seller);assert.equal((await db.query('select * from public.route_daily_orders')).rows.length,0);
    await actor(admin);await assert.rejects(update(ids,4),{code:'PT409'},'disabled target cannot receive a new proposal');
    await db.exec('reset role');
    assert.deepEqual((await db.query('select total::text,stock::text from public.financial_sentinel')).rows,[{total:'468',stock:'49'}]);
    assert.deepEqual((await db.query('select sequence from public.route_stores order by sequence')).rows.map(row=>row.sequence),[1,2,3]);
    const columns=(await db.query("select column_name from information_schema.columns where table_name='route_daily_orders'")).rows.map(row=>row.column_name);
    assert.ok(!columns.some(name=>/latitude|longitude|accuracy|position/.test(name)),'GPS is never part of the shared order');
    assert.equal((await db.query("select count(*)::int n from pg_proc where proname in ('guard_daily_route_order','lock_daily_route_departure') and prosecdef")).rows[0].n,0);
    console.log('PASS: day-order RLS, source membership, duplicates/foreign/missing stops, CAS, replay, reset, departure guard, disabled accounts, immutable fixed order and GPS-free shared payload.');
  }finally{await db.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
