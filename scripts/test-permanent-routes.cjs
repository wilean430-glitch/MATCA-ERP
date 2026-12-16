const assert = require('node:assert/strict');
const fs = require('node:fs');
const {randomUUID} = require('node:crypto');
const sql = prefix => fs.readFileSync('supabase/migrations/'+fs.readdirSync('supabase/migrations').find(f=>f.startsWith(prefix)),'utf8');
(async()=>{
 const {PGlite}=await import('@electric-sql/pglite');
 const db=new PGlite();
 const [op,a,b,x,y,z]=Array.from({length:6},()=>randomUUID());
 const cal=sql('20261021193511');
 try {
 await db.exec(`
 create role anon; create role authenticated; create schema auth; create schema sync_private;
 create function auth.uid() returns uuid language sql as $$select '${op}'::uuid$$;
 create function sync_private.has_role(text[]) returns boolean language sql as $$select current_setting('test.actor')=any($1)$$;
 create function sync_private.can_supervise(uuid) returns boolean language sql as $$select $1=auth.uid()$$;
 create function sync_private.is_member(uuid) returns boolean language sql as $$select $1=auth.uid()$$;
 create table routes(id uuid primary key,owner_operator_id uuid,visit_day text,max_stores int,is_active boolean default true,deleted_at timestamptz,first_visit_date date,default_seller_id uuid);
 create table stores(id uuid primary key,name text,route_id uuid,owner_operator_id uuid,visit_day text,visit_frequency text,visit_cycle_start_date date,deleted_at timestamptz);
 create table route_stores(id uuid primary key default gen_random_uuid(),route_id uuid,store_id uuid,sequence int,is_active boolean,visit_cycle_start_date date,unique(route_id,store_id));
 create table visits(store_id uuid,route_id uuid,deleted_at timestamptz,status text,arrival_at timestamptz,created_at timestamptz,departure_at timestamptz);
 create table sales(store_id uuid,deleted_at timestamptz,sold_at timestamptz,created_at timestamptz);
 create table seller_journeys(route_id uuid,status text,deleted_at timestamptz);
 create table route_executions(like seller_journeys);
 create table route_assignments(route_id uuid,is_active boolean,assigned_date date);
 create table prospects(store_id uuid,status text,deleted_at timestamptz,suggested_route_id uuid);
 create table sync_private.route_combinations(status text,work_date date,operator_id uuid,primary_route_id uuid,stops jsonb);
 insert into routes values ('${a}','${op}','Lunes',5),('${b}','${op}','Martes',2);
 insert into stores values ('${x}','Luna','${a}','${op}','Lunes','Quincenal','2026-01-05'),('${y}','Sol','${a}','${op}','Lunes','Semanal',null),('${z}','Mar','${b}','${op}','Martes','Semanal',null);
 insert into route_stores(route_id,store_id,sequence,is_active) values ('${a}','${x}',1,true),('${a}','${y}',2,true),('${b}','${z}',1,true),('${b}','${x}',2,false);
 ${sql('20261020204446').split('-- Old clients')[0].slice(sql('20261020204446').indexOf('create or replace function sync_private.prospect_weekday'))}
 ${cal.slice(cal.indexOf('create or replace function sync_private.next_route_date'),cal.indexOf('create table public.route_visit_calendar_audit'))}
 ${cal.slice(cal.indexOf('create function sync_private.guard_route_visit_calendar'),cal.indexOf('create policy calendar_stop_delete'))}
 ${sql('20261216060000')}
 set test.actor='Vendedor';`);
 const run=(move=[x,y],merge=true,src=[x,y],dst=[z])=>db.query('select transfer_fixed_stops($1,$2,$3,$4,$5,$6,$7,$8,$9) n',[a,b,move,merge?'Viernes':'Martes',merge,src,dst,'Martes','Lunes']);
 await assert.rejects(run(),/Sin permiso/);
 await db.exec("set test.actor='Administrador'");
 await assert.rejects(run(),/capacidad/);
 await db.exec(`update routes set max_stores=4;insert into visits(store_id,status) values ('${x}','en_curso')`);
 await assert.rejects(run(),/Luna/);
 await db.exec(`update visits set status='cerrada',arrival_at=now();`);
 await assert.rejects(run(),/Luna/);
 await db.exec(`update visits set arrival_at=now()-interval '8 days';alter table stores add constraint fail_save check(visit_day<>'Viernes')`);
 await assert.rejects(run(),/fail_save/);
 assert.equal((await db.query("select count(*)::int n from route_stores where is_active")).rows[0].n,3);
 await db.exec("alter table stores drop constraint fail_save;set test.actor='Supervisor'");
 await assert.rejects(run([x,x],false),/repetidas/);
 assert.equal((await run([x],false)).rows[0].n,2);
 await assert.rejects(run(),/listas cambiaron/);
 assert.equal((await run([y],true,[y],[z,x])).rows[0].n,3);
 assert.equal((await db.query('select count(*)::int n from routes where deleted_at is not null')).rows[0].n,1);
 assert.equal((await db.query(`select count(distinct store_id)::int n from route_stores where route_id='${b}' and is_active and extract(dow from visit_cycle_start_date)=5`)).rows[0].n,3);
 assert.ok((await db.query(`select sync_private.route_store_due(visit_frequency,'2026-01-05',visit_cycle_start_date) ok from stores where id='${x}'`)).rows[0].ok);
 console.log('PASS permanent transfer and merge');
 }finally{await db.close()}
})().catch(error=>{console.error(error.message,error.where);process.exitCode=1});

