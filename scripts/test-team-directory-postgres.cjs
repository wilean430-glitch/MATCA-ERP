const fs=require('node:fs'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
async function run(){const{PGlite}=await import('@electric-sql/pglite');const db=new PGlite();
const ids=Object.fromEntries(['admin','supervisor','pack','fry','label','unassigned','prospect','seller','external','inactive','op','op2'].map(k=>[k,randomUUID()]));
try{
await db.exec(`create role authenticated;create role anon;create schema auth;create schema sync_private;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
create table user_profiles(user_id uuid primary key,full_name text,display_name text,email text,is_active boolean,deleted_at timestamptz);
create table roles(id uuid primary key default gen_random_uuid(),name text,deleted_at timestamptz);
create table user_roles(id uuid default gen_random_uuid(),user_id uuid,role_id uuid,deleted_at timestamptz);
create table operators(id uuid primary key,name text,active boolean);
create table user_operator_memberships(id uuid default gen_random_uuid(),user_id uuid,operator_id uuid,is_primary boolean,active boolean,created_at timestamptz default now());
create table production_staff(user_id uuid primary key,operator_id uuid,area text);
create table production_staff_rates(worker_id uuid,week date,amount numeric);
create table prospectist_rules(user_id uuid primary key,weekly_support numeric,commission_mode text,commission_fixed_amount numeric,commission_percent numeric);
create table prospectist_compensation_rules(id uuid default gen_random_uuid(),user_id uuid,effective_at timestamptz,weekly_support numeric,commission_mode text,commission_fixed_amount numeric,commission_percent numeric);
create function sync_private.has_role(text[]) returns boolean language sql stable security definer set search_path='' as $$select exists(select 1 from public.user_roles u join public.roles r on r.id=u.role_id join public.user_profiles p on p.user_id=u.user_id where u.user_id=auth.uid() and p.is_active and p.deleted_at is null and u.deleted_at is null and r.deleted_at is null and r.name=any($1))$$;
create function sync_private.is_member(uuid) returns boolean language sql stable security definer set search_path='' as $$select exists(select 1 from public.user_operator_memberships m join public.operators o on o.id=m.operator_id where m.user_id=auth.uid() and m.operator_id=$1 and m.active and o.active)$$;
create function sync_private.production_staff_manager(uuid) returns boolean language sql stable set search_path='' as $$select sync_private.has_role(array['Administrador']) or (sync_private.has_role(array['Supervisor']) and sync_private.is_member($1))$$;
grant usage on schema public,auth,sync_private to authenticated,anon;
insert into roles(name) values('Administrador'),('Supervisor'),('Produccion'),('Prospector'),('Vendedor');
insert into operators values('${ids.op}','MATCA',true),('${ids.op2}','Externo',true);`);
const roles={admin:'Administrador',supervisor:'Supervisor',pack:'Produccion',fry:'Produccion',label:'Produccion',unassigned:'Produccion',prospect:'Prospector',seller:'Vendedor',external:'Vendedor',inactive:'Produccion'};
for(const[key,role]of Object.entries(roles)){
 await db.query('insert into user_profiles values($1,$2,$2,$3,$4,null)',[ids[key],key,key+'@example.com',key!=='inactive']);
 await db.query('insert into user_roles(user_id,role_id) select $1,id from roles where name=$2',[ids[key],role]);
 await db.query('insert into user_operator_memberships(user_id,operator_id,is_primary,active) values($1,$2,true,true)',[ids[key],key==='external'?ids.op2:ids.op]);
}
await db.query("insert into user_roles(user_id,role_id) select $1,id from roles where name='Vendedor'",[ids.pack]);
for(const area of['pack','fry','label'])await db.query('insert into production_staff values($1,$2,$3)',[ids[area],ids.op,area]);
await db.query("insert into production_staff_rates values($1,date_trunc('week',now() at time zone 'America/Mexico_City')::date,1800),($1,date_trunc('week',now() at time zone 'America/Mexico_City')::date+7,2000),($2,date_trunc('week',now() at time zone 'America/Mexico_City')::date,0)",[ids.pack,ids.fry]);
await db.query("insert into prospectist_rules values($1,900,'fixed',9,0)",[ids.prospect]);
await db.query("insert into prospectist_compensation_rules(user_id,effective_at,weekly_support,commission_mode,commission_fixed_amount,commission_percent) values($1,'-infinity',350,'fixed',1.5,0),($1,now()+interval '7 days',500,'fixed',2,0)",[ids.prospect]);
await db.exec(fs.readFileSync('supabase/migrations/20261023204509_team_directory_snapshot.sql','utf8'));
const actor=async id=>{await db.exec('reset role');await db.query("select set_config('test.actor',$1,false)",[id??'']);await db.exec('set role authenticated');};
const read=async()=>(await db.query('select team_directory_snapshot() data')).rows[0].data;
await actor(ids.admin);let data=await read();assert.equal(data.people.length,9);assert.equal(new Set(data.people.map(p=>p.user_id)).size,9,'one record per person even with multiple roles');
let p=data.people.find(p=>p.user_id===ids.pack);assert.deepEqual(p.roles,['Produccion','Vendedor']);assert.equal(p.area,'pack');assert.equal(p.weekly_salary,1800,'current salary, not future rate');
assert.equal(data.people.find(p=>p.user_id===ids.fry).weekly_salary,0,'an explicitly configured zero stays zero');
assert.equal(data.people.find(p=>p.user_id===ids.unassigned).area,null);assert.equal(data.people.find(p=>p.user_id===ids.label).weekly_salary,null,'missing salary is unknown, not zero');
p=data.people.find(p=>p.user_id===ids.prospect);assert.equal(p.weekly_salary,null);assert.equal(p.weekly_support,350);assert.equal(p.commission_fixed_amount,1.5,'future and legacy updates never replace the effective version');
assert.equal(data.people.find(p=>p.user_id===ids.inactive).is_active,false);assert.equal(data.can_view_pay,true);
await actor(ids.supervisor);data=await read();assert(!data.people.some(p=>p.user_id===ids.external),'operator isolation');assert.equal(data.can_view_pay,false);assert.equal(data.can_manage,false);
for(const p of data.people)for(const key of['weekly_salary','salary_since','weekly_support','commission_mode','commission_fixed_amount','commission_percent'])assert.equal(p[key],null,'salary data must not reach supervisor client');
await actor(ids.pack);await assert.rejects(read(),{code:'42501'});await actor(ids.seller);await assert.rejects(read(),{code:'42501'});await actor(null);await assert.rejects(read(),{code:'42501'});
await db.exec('reset role');await db.exec('set role anon');await assert.rejects(db.query('select team_directory_snapshot()'),{code:'42501'});
console.log('PASS: grouped employee directory, all fixed production areas, active/inactive, no duplicate multi-role people, current salary/null/explicit0 distinction, existing support and commission unchanged, future rules excluded, supervisor no payroll, scoped operators, worker/anonymous denial. Read-only migration.');
}finally{await db.close()}}
run().catch(e=>{console.error(e);process.exitCode=1});
