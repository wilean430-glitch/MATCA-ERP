const assert=require('node:assert/strict');
const fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const migration=fs.readFileSync('supabase/migrations/20261015161914_sync_device_health.sql','utf8');
async function run(){
  const {PGlite}=await import('@electric-sql/pglite');const db=new PGlite();
  const seller=randomUUID(),other=randomUUID(),foreign=randomUUID(),admin=randomUUID(),supervisor=randomUUID(),partner=randomUUID(),inactive=randomUUID();
  const op=randomUUID(),op2=randomUUID(),device=randomUUID();
  const status={protocol:1,release:'2026.10.15-sync.telemetry.5',platform:'android',visibility:'visible',online:true,pending:1,syncing:0,waiting:0,errors:0,unknown_owner:0,
    oldest_pending_at:null,last_download_at:null,storage_persistent:true,storage_warning:false,cycle_id:null,cycle_state:'unknown',cycle_duration_ms:null,error_categories:[]};
  let actorId;
  const actor=async(id,role='authenticated')=>{actorId=id;await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);await db.exec('set role '+role);};
  const report=async(seq,p=status,d=device)=>(await db.query('select public.report_sync_health($1,$2,$3,$4::jsonb) result',[actorId||seller,d,seq,JSON.stringify(p)])).rows[0].result;
  const list=async()=>(await db.query('select public.list_sync_device_health() result')).rows[0].result;
  try{
    await db.exec(`create role authenticated;create role anon;create schema auth;create schema sync_private;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      create table public.user_profiles(user_id uuid primary key,is_active boolean,deleted_at timestamptz,full_name text,display_name text);
      create table public.roles(id uuid primary key,name text,deleted_at timestamptz);
      create table public.user_roles(user_id uuid,role_id uuid,deleted_at timestamptz);
      create table public.operators(id uuid primary key,active boolean);
      create table public.user_operator_memberships(user_id uuid,operator_id uuid,active boolean);
      grant usage on schema auth,sync_private to authenticated;
      grant select on all tables in schema public to authenticated;`);
    const helper=fs.readFileSync('supabase/migrations/20261010082229_sync_profile_permissions.sql','utf8');
    await db.exec(helper.slice(helper.indexOf('create or replace function sync_private.has_role'),helper.indexOf('create or replace function sync_private.can_supervise')));
    for(const [id,role] of [[seller,'Vendedor'],[other,'Prospector'],[foreign,'Vendedor'],[admin,'Administrador'],[supervisor,'Supervisor'],[partner,'Socio'],[inactive,'Vendedor']]){
      const rid=randomUUID();await db.query('insert into auth.users values($1)',[id]);
      await db.query('insert into public.user_profiles values($1,$2,null,$3,null)',[id,id!==inactive,role]);
      await db.query('insert into public.roles values($1,$2,null)',[rid,role]);await db.query('insert into public.user_roles values($1,$2,null)',[id,rid]);
    }
    await db.query('insert into public.operators values($1,true),($2,true)',[op,op2]);
    for(const id of [seller,other,admin,supervisor,partner,inactive]) await db.query('insert into public.user_operator_memberships values($1,$2,true)',[id,op]);
    await db.query('insert into public.user_operator_memberships values($1,$2,true)',[foreign,op2]);
    await db.exec(`alter table public.user_operator_memberships enable row level security;
      create policy memberships_read on public.user_operator_memberships for select to authenticated using(user_id=auth.uid() or (sync_private.has_role(array['Administrador','Supervisor']) and sync_private.is_member(operator_id)));
      alter table public.operators enable row level security;create policy operators_read on public.operators for select to authenticated using(sync_private.is_member(id));
      alter table public.user_profiles enable row level security;create policy profiles_read on public.user_profiles for select to authenticated using(user_id=auth.uid() or sync_private.has_role(array['Administrador','Supervisor']));`);
    await db.exec(migration);
    await actor(seller);const first=await report(1);assert.equal(first.accepted,true);
    await assert.rejects(db.query('select public.report_sync_health($1,$2,2,$3::jsonb)',[other,device,JSON.stringify(status)]),'expected actor prevents a session-token switch from misattributing metrics');
    assert.equal(first.userId,seller);assert.equal((await list()).userId,seller);
    assert.equal((await list()).devices.length,1);
    const cycle=randomUUID();await report(2,{...status,cycle_id:cycle,cycle_state:'running'});
    await report(3,{...status,pending:0,cycle_id:cycle,cycle_state:'success',cycle_duration_ms:1200});
    const complete=(await list()).devices[0];assert.ok(complete.last_success_at);assert.ok(complete.last_attempt_at);
    await report(4,{...status,pending:0,cycle_id:cycle,cycle_state:'success',cycle_duration_ms:1200});
    assert.equal((await list()).devices[0].last_success_at,complete.last_success_at,'heartbeats cannot move the last successful cycle forward');
    assert.equal((await report(2)).accepted,false);assert.equal((await list()).devices[0].sequence,4);
    await actor(other);await report(1);assert.equal((await list()).devices.length,1,'seller/prospector only sees own report');
    await actor(foreign);await report(1);
    for(const id of [admin,supervisor]){await actor(id);assert.equal((await list()).devices.length,2,'team scoped to common active operator');}
    await actor(partner);assert.equal((await list()).devices.length,0,'partner cannot monitor colleagues');
    await actor(admin);
    const update=await db.query('update public.sync_device_health set sequence=100 where user_id=$1 returning *',[seller]);assert.equal(update.rows.length,0,'admin cannot forge seller telemetry');
    await assert.rejects(db.query('insert into public.sync_device_health(user_id,device_id,sequence,status) values($1,$2,1,$3::jsonb)',[seller,randomUUID(),JSON.stringify(status)]));
    await actor(seller);
    for(const bad of [{...status,payload:{amount:123}},{...status,error_categories:['secret']},{...status,release:'token secret'},
      {...status,pending:-1},{...status,pending:1.5},{...status,online:'yes'},{...status,platform:null},{...status,visibility:null},{...status,cycle_state:null},
      {...status,cycle_state:'success'},{...status,last_download_at:'not a date'},{...status,storage_persistent:'yes'},{...status,cycle_duration_ms:999999999}]) await assert.rejects(report(5,bad));
    await assert.rejects(db.query('update public.sync_device_health set device_id=$1,sequence=5 where user_id=$2',[randomUUID(),seller]));
    await assert.rejects(db.query('delete from public.sync_device_health where user_id=$1',[seller]));
    await db.query("update public.sync_device_health set sequence=5,status=$1::jsonb,received_at='2099-01-01',last_success_at='2099-01-01' where user_id=$2",[JSON.stringify(status),seller]);
    const direct=(await list()).devices[0];assert.ok(Date.parse(direct.received_at)<Date.parse('2099-01-01'));assert.equal(direct.last_success_at,complete.last_success_at);
    await actor(inactive);await assert.rejects(report(1));await assert.rejects(list());
    await actor('', 'anon');await assert.rejects(list());await assert.rejects(report(1));
    await actor(admin);await db.exec('reset role');await db.query('update public.user_operator_memberships set active=false where user_id=$1',[seller]);await actor(admin);
    assert.equal((await list()).devices.length,1,'membership revocation immediately removes team visibility');
    const meta=await db.query("select prosecdef from pg_proc where proname in ('report_sync_health','list_sync_device_health','can_read_device_health','validate_device_health')");assert.ok(meta.rows.every(row=>!row.prosecdef));
    await db.exec('reset role'); await db.query('update public.user_operator_memberships set active=true where user_id=$1',[seller]);
    await db.exec(fs.readFileSync('supabase/migrations/20261016031729_field_location_monitoring.sql','utf8'));
    const gps=async(seq,state='active',point=[20.967,-89.61,12,500])=>(await db.query('select public.report_field_location($1,$2,$3,$4,$5,$6,$7,$8) result',[actorId,device,seq,state,...point])).rows[0].result;
    const gpsRows=async()=>(await db.query('select * from public.field_location_state')).rows;
    await actor(seller);assert.equal((await gps(1)).accepted,true);
    const firstGps=(await gpsRows())[0];assert.ok(Math.abs(new Date(firstGps.received_at).getTime()-new Date(firstGps.located_at).getTime()-500)<5);
    assert.equal((await gps(1)).accepted,false);assert.equal(new Date((await gpsRows())[0].received_at).getTime(),new Date(firstGps.received_at).getTime(),'replay cannot refresh freshness');
    await assert.rejects(db.query('select public.report_field_location($1,$2,2,$3,20,-89,10,0)',[other,device,'active']));
    for(const point of [[91,-89,10,0],[20,181,10,0],[20,-89,-1,0],[20,-89,10,60001],[null,-89,10,0],['NaN',-89,10,0],[20,-89,'Infinity',0]])await assert.rejects(gps(2,'active',point));
    await gps(2,'paused',[null,null,null,null]);assert.equal((await gpsRows())[0].latitude,null,'pause erases point');
    await gps(3);await db.query("update public.field_location_state set sequence=4,received_at='2099-01-01',located_at='2099-01-01' where user_id=$1",[seller]);
    assert.ok(Date.parse((await gpsRows())[0].located_at)<Date.parse('2099-01-01'),'direct REST cannot forge server time');
    await assert.rejects(db.query('update public.field_location_state set device_id=$1,sequence=5',[randomUUID()]));
    await assert.rejects(db.query('delete from public.field_location_state'));
    await actor(other);await gps(1);assert.equal((await gpsRows()).length,1);
    await actor(foreign);await gps(1);
    for(const id of [admin,supervisor]){await actor(id);assert.equal((await gpsRows()).length,2,'GPS common-operator boundary');await assert.rejects(gps(1));}
    await actor(partner);assert.equal((await gpsRows()).length,0);await assert.rejects(gps(1));
    await actor(inactive);await assert.rejects(gps(1));await actor('', 'anon');await assert.rejects(gpsRows());
    await db.exec('reset role');await db.query('update public.user_profiles set is_active=false where user_id=$1',[seller]);await actor(admin);
    assert.equal((await gpsRows()).length,1,'inactive worker immediately hidden');
    await db.exec('reset role');await db.query('update public.user_profiles set is_active=true where user_id=$1',[seller]);await db.query('update public.user_operator_memberships set active=false where user_id=$1',[seller]);await actor(admin);
    assert.equal((await gpsRows()).length,1,'membership revocation hides coordinates');
    assert.ok((await db.query("select prosecdef from pg_proc where proname in ('report_field_location','operational_monitor_live','validate_field_location','can_share_location')")).rows.every(row=>!row.prosecdef));
    console.log('PASS: GPS permissions, cross-operator RLS, invalid/old/NaN positions, server-owned time, replay, pause coordinate erasure, direct REST guards and immediate account/membership revocation.');
    console.log('PASS: telemetry RPC/RLS, own and team scope, six roles, stale replay, server time, immutable device identity, strict privacy fields, disabled accounts, revocation and anonymous denial.');
  }finally{await db.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
