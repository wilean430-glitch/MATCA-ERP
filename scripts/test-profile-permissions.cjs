const assert=require('node:assert/strict');
const fs=require('node:fs');
const {randomUUID}=require('node:crypto');
async function run(){
  const {PGlite}=await import('@electric-sql/pglite'); const db=new PGlite();
  const op=randomUUID(), other=randomUUID(), seller=randomUUID(), colleague=randomUUID(), foreign=randomUUID(), admin=randomUUID(), supervisor=randomUUID(), partner=randomUUID(), worker=randomUUID();
  const store=randomUUID(), visit=randomUUID(), foreignVisit=randomUUID(), sale=randomUUID(), foreignSale=randomUUID();
  try{
    await db.exec(`create role authenticated; create role anon; create schema auth; create schema sync_private;
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;`);
    const schema=JSON.parse(fs.readFileSync('scripts/fixtures/public-schema-20261010.json','utf8'));
    for(const table of schema){
      await db.exec(`create table public."${table.name}"(${table.columns.map(c=>`"${c.name}" ${c.type}`).join(',')});`);
      if(table.rls) await db.exec(`alter table public."${table.name}" enable row level security;`);
    }
    await db.exec(`create function sync_private.has_role(allowed_names text[]) returns boolean language sql stable security definer set search_path='' as
      $$ select exists(select 1 from public.user_roles ur join public.roles r on r.id=ur.role_id where ur.user_id=auth.uid() and ur.deleted_at is null and r.deleted_at is null and r.name=any(allowed_names)) $$;
      create function sync_private.is_member(p_operator uuid) returns boolean language sql stable security definer set search_path='' as
      $$ select exists(select 1 from public.user_operator_memberships where user_id=auth.uid() and operator_id=p_operator and active) $$;
      create function sync_private.can_supervise(operator_uuid uuid) returns boolean language sql stable as
      $$ select sync_private.has_role(array['Administrador']) or (sync_private.has_role(array['Supervisor']) and sync_private.is_member(operator_uuid)) $$;
      create function sync_private.can_warehouse(op uuid) returns boolean language sql stable as
      $$ select sync_private.has_role(array['Administrador']) or (sync_private.is_member(op) and sync_private.has_role(array['Supervisor','Socio','Produccion'])) $$;
      grant usage on schema auth,sync_private to authenticated;
      grant all on all tables in schema public to authenticated,anon;`);
    for(const [user,role,operator] of [[admin,'Administrador',op],[supervisor,'Supervisor',op],[partner,'Socio',op],[worker,'Produccion',op],[seller,'Prospector',op],[colleague,'Vendedor',op],[foreign,'Vendedor',other]]){
      const roleId=randomUUID();
      await db.query('insert into public.roles(id,name) values($1,$2)',[roleId,role]);
      await db.query('insert into public.user_roles(user_id,role_id) values($1,$2)',[user,roleId]);
      await db.query('insert into public.user_operator_memberships(user_id,operator_id,active) values($1,$2,true)',[user,operator]);
      await db.query('insert into public.user_profiles(user_id,is_active) values($1,true)',[user]);
    }
    await db.query("insert into public.operators(id,code,active) values($1,'MATCA',true),($2,'OTHER',true)",[op,other]);
    await db.query('insert into public.visits(id,seller_id,store_id,operator_id) values($1,$2,$3,$4),($5,$6,$3,$7)',[visit,seller,store,op,foreignVisit,foreign,other]);
    await db.query('insert into public.sales(id,visit_id,seller_id,store_id,total) values($1,$2,$3,$4,13),($5,$6,$7,$4,26)',[sale,visit,seller,store,foreignSale,foreignVisit,foreign]);
    await db.query('insert into public.sale_items(id,sale_id,quantity) values($1,$2,1),($3,$4,2)',[randomUUID(),sale,randomUUID(),foreignSale]);
    await db.exec(fs.readFileSync('supabase/migrations/20261011051816_sync_profile_permissions.sql','utf8'));
    await db.exec(fs.readFileSync('supabase/migrations/20261011052603_sync_production_demand_projection.sql','utf8'));
    await db.query("update public.sales set status='cobrada',sold_at=now()");
    const actor=async user=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);await db.exec('set role authenticated');};
    for(const user of [seller,supervisor,partner]){
      await actor(user);assert.equal((await db.query('select count(*)::int n from public.sales')).rows[0].n,1);
      assert.equal((await db.query('select count(*)::int n from public.sale_items')).rows[0].n,1);
    }
    await actor(worker);assert.equal((await db.query('select count(*)::int n from public.sales')).rows[0].n,0);
    const demand=(await db.query('select * from public.get_production_demand($1,0,500)',[op])).rows;
    assert.equal(demand.length,1,'production receives its operator demand without direct sale access');
    assert.equal(demand[0].quantity,'1');
    assert.ok(!Object.keys(demand[0]).some(key=>['total','unit_price','seller_id','paid_amount'].includes(key)));
    await assert.rejects(db.query('select * from public.get_production_demand($1,0,500)',[other]),{code:'42501'});
    await actor(colleague);assert.equal((await db.query('select count(*)::int n from public.sales')).rows[0].n,0,'another seller cannot read colleague sales');
    await actor(admin);assert.equal((await db.query('select count(*)::int n from public.sales')).rows[0].n,2);
    await actor(seller);
    await assert.rejects(db.query('insert into public.sales(id,visit_id,seller_id,store_id) values($1,$2,$3,$4)',[randomUUID(),visit,foreign,store]),{code:'42501'});
    await assert.rejects(db.query('update public.sales set seller_id=$1 where id=$2',[foreign,sale]),{code:'42501'});
    await assert.rejects(db.query('insert into public.payments(id,visit_id,seller_id,store_id) values($1,$2,$3,$4)',[randomUUID(),foreignVisit,seller,store]),{code:'42501'},'own seller ID cannot authorize another visit');
    await actor(supervisor);
    await assert.rejects(db.query('insert into public.change_headers(id,visit_id,seller_id,store_id) values($1,$2,$3,$4)',[randomUUID(),foreignVisit,foreign,store]),{code:'42501'},'supervision is limited to its operator');
    await db.exec('reset role');
    await db.query('update public.user_profiles set is_active=false where user_id=$1',[seller]);
    await actor(seller);
    assert.equal((await db.query('select count(*)::int n from public.sales')).rows[0].n,0,'disabled profile cannot read its old sales');
    assert.equal((await db.query('select sync_private.can_read_user($1) permitted',[seller])).rows[0].permitted,false);
    await db.exec('reset role');await db.exec('set role anon');await assert.rejects(db.query('select * from public.sales'),{code:'42501'});
    await db.exec('reset role');
    assert.equal((await db.query("select count(*)::int n from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not c.relrowsecurity")).rows[0].n,0);
    console.log('PASS: production-shaped PostgreSQL RLS, all six profiles, operator separation, seller impersonation rejection and anonymous denial.');
  }finally{await db.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
