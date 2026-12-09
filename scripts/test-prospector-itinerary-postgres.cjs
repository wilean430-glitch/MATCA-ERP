const assert=require('node:assert/strict'),fs=require('node:fs'),{randomUUID}=require('node:crypto');
async function run(){
 const {PGlite}=await import('@electric-sql/pglite');const db=new PGlite();
 const admin=randomUUID(),seller=randomUUID(),other=randomUUID(),op=randomUUID(),route=randomUUID(),storeIds=Array.from({length:5},randomUUID);
 try{
 await db.exec(`create role authenticated;create role anon;create schema auth;create schema sync_private;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
 create table auth.users(id uuid primary key);create table operators(id uuid primary key);
 create table user_profiles(user_id uuid,is_active boolean,deleted_at timestamptz);
 create table roles(id uuid,name text,deleted_at timestamptz);create table user_roles(user_id uuid,role_id uuid,deleted_at timestamptz);
 create table user_operator_memberships(user_id uuid,operator_id uuid,active boolean);
 create function sync_private.has_role(text[]) returns boolean language sql stable as $$select auth.uid()='${seller}'::uuid and 'Prospector'=any($1) or auth.uid()='${admin}'::uuid and 'Administrador'=any($1)$$;
 create function sync_private.is_member(uuid) returns boolean language sql stable as $$select auth.uid() in ('${seller}'::uuid,'${admin}'::uuid) and $1='${op}'::uuid$$;
 create function sync_private.can_supervise(uuid) returns boolean language sql stable as $$select auth.uid()='${admin}'::uuid and $1='${op}'::uuid$$;
 create function sync_private.prospect_weekday(text) returns integer language sql immutable as $$select case lower($1) when 'domingo' then 0 when 'lunes' then 1 when 'martes' then 2 when 'miercoles' then 3 when 'jueves' then 4 when 'viernes' then 5 when 'sabado' then 6 end$$;
 create table routes(id uuid primary key,owner_operator_id uuid,default_seller_id uuid,visit_day text,deleted_at timestamptz,is_active boolean);
 create table route_assignments(route_id uuid,user_id uuid,is_active boolean);
 create table route_stores(id uuid primary key,route_id uuid,store_id uuid,is_active boolean,sequence integer);
 create table stores(id uuid primary key,owner_operator_id uuid,name text,deleted_at timestamptz,operative_status text,visit_frequency text,visit_cycle_start_date date);
 create table prospects(id uuid primary key,store_id uuid,prospectist_user_id uuid,status text,trial_decision text,deleted_at timestamptz,first_sale_at timestamptz,trial_started_at timestamptz,visit_day text,suggested_route_id uuid,commercial_name text,name text);
 create table visits(id uuid primary key,seller_id uuid,operator_id uuid,store_id uuid,route_id uuid,status text,arrival_at timestamptz,departure_at timestamptz,created_at timestamptz,deleted_at timestamptz,idempotency_key text);
 create table route_executions(id uuid,route_id uuid,seller_id uuid,status text,started_at timestamptz,deleted_at timestamptz);
 create table route_daily_orders(route_id uuid,seller_id uuid,work_date date,enabled boolean,stop_ids uuid[]);
 grant usage on schema public,auth,sync_private to authenticated;grant select on all tables in schema public to authenticated;
 insert into operators values('${op}');insert into auth.users values('${seller}'),('${admin}'),('${other}');
 insert into user_profiles values('${seller}',true,null);insert into roles values('${other}','Prospector',null);
 insert into user_roles values('${seller}','${other}',null);insert into user_operator_memberships values('${seller}','${op}',true);
 insert into routes values('${route}','${op}','${seller}',(array['domingo','lunes','martes','miercoles','jueves','viernes','sabado'])[extract(dow from clock_timestamp() at time zone 'America/Mexico_City')::integer+1],null,true);
 `);
 const today=(await db.query("select (clock_timestamp() at time zone 'America/Mexico_City')::date::text d")).rows[0].d;
 for(let i=0;i<storeIds.length;i++){
  await db.query("insert into stores values($1,$2,$3,null,'activa','Semanal',null)",[storeIds[i],op,'Store '+i]);
  if(i<3)await db.query('insert into route_stores values($1,$2,$3,true,$4)',[randomUUID(),route,storeIds[i],i+1]);
  else await db.query("insert into prospects(id,store_id,prospectist_user_id,status,first_sale_at,visit_day,suggested_route_id,name) select $1,$2,$3,'EN_PRUEBA',($4::date-$5::integer+time '12:00') at time zone 'America/Mexico_City',visit_day,id,$6 from routes where id=$7",[randomUUID(),storeIds[i],seller,today,i===3?14:7,'Trial '+i,route]);
 }
 await db.exec(fs.readFileSync('supabase/migrations/20261021172743_prospector_day_itinerary.sql','utf8'));
 const actor=async id=>{await db.exec('reset role');await db.query("select set_config('test.actor',$1,false)",[id??'']);await db.exec('set role authenticated');};
 const save=async(ids,rev=0)=>(await db.query('insert into prospector_day_itineraries(route_id,seller_id,operator_id,work_date,store_ids,expected_revision) values($1,$2,$3,$4,$5,$6) returning *',[route,seller,op,today,ids,rev])).rows[0];
 const update=async(ids,rev)=>(await db.query('update prospector_day_itineraries set store_ids=$1,expected_revision=$2 returning *',[ids,rev])).rows[0];
 await actor(seller);const due=(await db.query('select * from sync_private.prospector_day_stores($1,$2,$3)',[route,seller,today])).rows;
 assert.equal(due.length,4);assert.equal(due.at(-1).store_id,storeIds[3]);
 const canonical=due.map(s=>s.store_id),proposed=[storeIds[1],storeIds[0],storeIds[2],storeIds[3]];
 await assert.rejects(save([...proposed,storeIds[4]]),{code:'PT409'});
 await assert.rejects(save([storeIds[3],...storeIds.slice(0,3)]),{code:'23514'});
 await assert.rejects(save([storeIds[0],storeIds[0],storeIds[2],storeIds[3]]),{code:'PT409'});
 const first=await save(proposed);assert.equal(first.revision,1);assert.equal(first.updated_by,seller);
 assert.equal((await update(proposed,0)).revision,1,'identical replay');await assert.rejects(update(canonical,0),{code:'PT409'});
 await actor(other);assert.equal((await db.query('select * from prospector_day_itineraries')).rows.length,0);
 await assert.rejects(save(proposed),{code:'42501'});
 await actor(admin);assert.equal((await db.query('update prospector_day_itineraries set store_ids=$1 returning *',[canonical])).rows.length,0);
 await db.query('insert into prospector_route_controls(route_id,seller_id,operator_id,can_optimize,pinned_store_ids) values($1,$2,$3,false,$4)',[route,seller,op,[]]);
 await actor(seller);await assert.rejects(update(canonical,1),{code:'42501'});
 assert.equal((await db.query('update prospector_route_controls set can_optimize=true returning *')).rows.length,0);
 await actor(admin);await db.query('update prospector_route_controls set can_optimize=true,pinned_store_ids=$1',[[storeIds[1]]]);
 await actor(seller);await assert.rejects(update(canonical,1),{code:'PT409'});
 await actor(admin);await db.exec("update prospector_route_controls set pinned_store_ids='{}'");
 await db.exec('reset role');await db.query("insert into visits values($1,$2,$3,$4,$5,'en_curso',clock_timestamp(),null,clock_timestamp(),null,null)",[randomUUID(),seller,op,storeIds[1],route]);
 await actor(seller);await assert.rejects(update(canonical,1),{code:'PT409'});
 const pending=[storeIds[1],storeIds[2],storeIds[0],storeIds[3]];assert.equal((await update(pending,1)).revision,2);
 await assert.rejects(db.query('delete from prospector_day_itineraries'),{code:'42501'});
 await assert.rejects(db.query('insert into prospector_itinerary_audit(route_id) values($1)',[route]),{code:'42501'});
 await actor(admin);assert.equal((await db.query('select * from prospector_itinerary_audit')).rows.length,5);
 await db.exec('reset role');assert.deepEqual((await db.query('select sequence from route_stores order by sequence')).rows.map(s=>s.sequence),[1,2,3]);
 console.log('PASS: real Postgres RLS, default prospectist permission, admin revoke/pin, exact due membership, trial 14-day schedule, group priority, CAS/replay, active lock, audit immutability and fixed route preservation.');
 }finally{await db.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
