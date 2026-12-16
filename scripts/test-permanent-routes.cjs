const assert = require('node:assert/strict');
const fs = require('node:fs');
const {randomUUID} = require('node:crypto');
const sql = prefix => fs.readFileSync('supabase/migrations/'+fs.readdirSync('supabase/migrations').find(f=>f.startsWith(prefix)),'utf8');
function checkRoutePicker(){
 const ts=require('typescript');
 const {renderToStaticMarkup}=require('react-dom/server');
 const code=ts.transpileModule(fs.readFileSync('src/features/routes/PermanentRoutes.tsx','utf8'),{
   compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2020}
 }).outputText;
 const component={};
 const deps={'react/jsx-runtime':require('react/jsx-runtime'),react:require('react'),
   '@/domain/routes/fixedRoutePlanning':{ROUTE_VISIT_DAYS:['Miercoles']},'@/lib/supabase/client':{}};
 require('node:vm').runInNewContext(code,{exports:component,require:key=>deps[key]});
 const route={owner_operator_id:'op',visit_day:'Miercoles',is_active:true};
 const html=renderToStaticMarkup(require('react').createElement(component.PermanentRoutes,{
   routes:[{...route,id:'a',name:'Inactiva',is_active:false},{...route,id:'b',name:'Disponible'},
     {...route,id:'c',name:'Sin estado',is_active:null}],stops:[],reload:async()=>{}
 }));
 assert.equal((html.match(/type="checkbox"/g)||[]).length,2,'Allow inactive destinations but never unknown states');
 assert.match(html,/Inactiva \(solo destino\)/);
 const state=[['a','b'],[],'merge','Miercoles',false,''];
 deps.react={useRef:()=>({current:false}),useState:()=>[state.shift(),()=>{}]};
 require('node:vm').runInNewContext(code,{exports:component,require:key=>deps[key]});
 const summary=renderToStaticMarkup(require('react').createElement(component.PermanentRoutes,{
   routes:[{...route,id:'a',name:'Miércoles',is_active:false},{...route,id:'b',name:'Martes'}],
   stops:Array.from({length:19},(_,i)=>({route_id:'b',store_id:String(i)})),reload:async()=>{}
 }));
 assert.match(summary,/Miércoles está inactiva y se reactivará al confirmar/);
 assert.match(summary,/0 \+ 19 = 19 tiendas/);
 assert.match(summary,/Se archivará Martes/);
 assert.match(summary,/Revisar cambio|Reactivar destino y unir rutas/);
 assert.doesNotMatch(summary,/Mover tiendas|Invertir origen/);
 assert.match(html,/Disponible/);
 assert.match(html,/Inactiva/);
 assert.match(html,/Sin estado/);
 assert.match(fs.readFileSync('src/pages/RoutesPage.tsx','utf8'),/from\('routes'\)\.select\('[^']*is_active/);
}
checkRoutePicker();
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
 ${sql('20261216070000')}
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
 // Field regression: reactivation requires explicit confirmation to receive Tuesday's 19 stops.
 const wed=randomUUID(),tue=randomUUID();
 const ids=Array.from({length:19},()=>randomUUID());
 await db.exec(`insert into routes(id,owner_operator_id,visit_day,max_stores,is_active) values
 ('${wed}','${op}','Miercoles',20,false),('${tue}','${op}','Martes',20,true);
 insert into stores(id,name,route_id,owner_operator_id,visit_day,visit_frequency)
 select id,'Tienda '||n,'${tue}','${op}','Martes','Semanal'
 from unnest(array[${ids.map(id=>"'"+id+"'").join(',')}]::uuid[]) with ordinality t(id,n);
 insert into route_stores(route_id,store_id,sequence,is_active)
 select '${tue}',id,row_number() over(order by id),true from stores where route_id='${tue}';`);
 const merge19=()=>db.query("select transfer_fixed_stops($1,$2,$3,'Miercoles',true,$3,'{}','Miercoles','Martes') n",[tue,wed,ids]);
 await assert.rejects(merge19(),/dos rutas activas/);
 const other=randomUUID(), foreign=randomUUID();
 await db.query("insert into routes(id,owner_operator_id,visit_day,max_stores,is_active) values ($1,$2,'Miercoles',20,false),($3,$2,'Miercoles',20,false)",[other,op,foreign]);
 await db.query('update routes set owner_operator_id=$1 where id=$2',[randomUUID(),foreign]);
 const activate=(dest=wed,merge=true,move=ids)=>db.query("select reactivate_and_merge_fixed_stops($1,$2,$3,'Miercoles',$4,$5,'{}','Miercoles','Martes') n",[tue,dest,move,merge,ids]);
 const active=async id=>(await db.query('select is_active from routes where id=$1',[id])).rows[0].is_active;
 await assert.rejects(activate(foreign),/mismo operador/);
 await assert.rejects(activate(wed,false),/Solo puedes/);
 await db.exec("set test.actor='Vendedor'");
 await assert.rejects(activate(),/Sin permiso/);
 await db.exec("set test.actor='Administrador'");
 await assert.rejects(activate(wed,true,[...ids,ids[0]]),/repetidas/);
 await db.query('update routes set max_stores=18 where id=$1',[wed]);
 await assert.rejects(activate(),/capacidad/);
 assert.equal(await active(wed),false);
 await db.query('update routes set max_stores=20 where id=$1',[wed]);
 await db.query("insert into visits(store_id,status) values ($1,'en_curso')",[ids[0]]);
 await assert.rejects(activate(),/Tienda 1/);
 await db.query("update visits set status='cerrada',arrival_at=now() where store_id=$1",[ids[0]]);
 await assert.rejects(activate(),/Tienda 1/);
 assert.equal(await active(wed),false);
 await db.query("update visits set arrival_at=now()-interval '8 days' where store_id=$1",[ids[0]]);
 const guard=sql('20261124194713').split('CREATE OR REPLACE FUNCTION sync_private.guard_prospect_trial_review()')[1].split('$function$');
 const base=sql('20261021172743').split('create function sync_private.prospector_day_stores(')[1].split('$$;')[0];
 const demo=randomUUID(),sale=randomUUID();
 await db.exec(`
 alter table sales add id uuid,add seller_id uuid,add total numeric,add status text;
 insert into sales(id,store_id,seller_id,total,status,sold_at) values('${sale}','${demo}','${op}',14,'completada',now()-interval '20 days');
 alter table routes add name text default 'Ruta';
 alter table prospects add id uuid default gen_random_uuid(),add visit_day text,add first_sale_id uuid,add prospectist_user_id uuid,add trial_decision text,add updated_at timestamptz;
 alter table route_assignments add user_id uuid;
 alter table seller_journeys add seller_id uuid,add started_at timestamptz;
 alter table route_executions add seller_id uuid,add started_at timestamptz;
 alter table sync_private.route_combinations add sources jsonb,add name text;
 create table user_profiles(user_id uuid,full_name text);
 create table payments(store_id uuid,deleted_at timestamptz,paid_at timestamptz,created_at timestamptz);
 create table sync_device_health(user_id uuid,status jsonb,received_at timestamptz);
 create table visit_recoveries(store_id uuid,operator_id uuid,status text,target_date date,source_date date,source_route_id uuid,target_route_id uuid);
 insert into stores(id,name,owner_operator_id) values('${demo}','Prueba','${op}');
 insert into prospects(store_id,status,suggested_route_id,visit_day,first_sale_id,prospectist_user_id)
 values('${demo}','EN_PRUEBA','${tue}','martes','${sale}','${op}');
 alter table prospects add first_sale_at timestamptz,add trial_started_at timestamptz,add commercial_name text,add name text;
 alter table visits add seller_id uuid,add idempotency_key text;
 alter table stores add operative_status text;
 create table route_daily_orders(stop_ids uuid[],route_id uuid,seller_id uuid,work_date date,enabled boolean);
 create function sync_private.trial_visit_date(v visits) returns date language sql as $t$select v.arrival_at::date$t$;
 set check_function_bodies=off;
 create function sync_private.combination_base_day_stores(${base}$$;
 create function sync_private.guard_prospect_trial_review()${guard[0]}$function$${guard[1]}$function$;
 ${sql('20261201162821').match(/do \$calendar\$[\s\S]*?end \$calendar\$;/)[0]}
 set check_function_bodies=on;
 ${sql('20261216090000')}
 create trigger trial_review before update on prospects for each row execute function sync_private.guard_prospect_trial_review();
 `);
 const plan={version:1,source:tue,target:wed,oldSource:'Martes',oldTarget:'Miercoles',day:'Miercoles',merge:true,reactivate:true,move:ids,from:ids,before:[]};
 const review=async(token=null,key=null,selection=plan)=>(await db.query('select review_fixed_routes($1,$2,$3) response',[JSON.stringify(selection),token,key])).rows[0].response;
 await assert.rejects(review(null,null,{...plan,version:0}),/Actualiza MATCA/);
 await assert.rejects(review(null,null,{...plan,move:[]}),/Actualiza las listas/);
 await db.exec("set test.actor='Vendedor'");
 await assert.rejects(review(),/permiso/);
 await db.exec("set test.actor='Administrador'");
 assert.equal((await db.query("select has_function_privilege('authenticated','public.transfer_fixed_stops(uuid,uuid,uuid[],text,boolean,uuid[],uuid[],text,text)','execute') allowed")).rows[0].allowed,false);
 await db.exec(`update sales set status='cancelada' where id='${sale}'`);
 assert.match((await review()).blockers.join(' '),/Prueba: revisa su seguimiento/);
 await db.exec(`update sales set status='completada' where id='${sale}'`);
 const initial=await review();
 assert.deepEqual(initial.blockers,[]);
 assert.equal(initial.trials,1);
 await db.exec(`insert into payments(store_id,paid_at) values('${demo}',now());
 insert into sync_device_health values('${op}','{"pending":1}',now());
 insert into seller_journeys(route_id,status) values('${wed}','active');
 insert into visit_recoveries(store_id,operator_id,status) values('${demo}','${op}','pending');`);
 const blocked=await review(initial.token,randomUUID());
 assert.equal(blocked.blockers.length,4,JSON.stringify(blocked));
 assert.equal(await active(wed),false);
 await db.exec(`truncate payments,sync_device_health,seller_journeys,visit_recoveries;
 update routes set max_stores=21 where id='${wed}'`);
 await assert.rejects(review(initial.token,randomUUID()),/cambió/);
 await db.exec(`insert into sync_private.route_combinations(status,work_date,operator_id,sources,name)
 values('confirmed',current_date+1,'${op}','[{"route_id":"${tue}"}]','Extra');
 insert into sales(store_id,sold_at) values('${demo}',now());
 insert into visits(store_id,status,arrival_at) values('${demo}','en_curso',now());
 update routes set max_stores=18 where id='${wed}';
`);
 const reasons=(await review()).blockers.join(' ');
 for(const word of ['Extra','venta','abierta','visita de hoy','espacios']) assert.ok(reasons.includes(word),reasons);
 await db.exec(`delete from visits where store_id='${demo}';delete from sales where store_id='${demo}' and id is null;
 truncate sync_private.route_combinations;
 update routes set max_stores=21 where id='${wed}';
 create function fail_after_transfer() returns trigger language plpgsql as $tr$begin raise exception 'cancelar prueba';end$tr$;
 create trigger fail_transfer after update on prospects for each row execute function fail_after_transfer();`);
 const key=randomUUID(),preview=await review();
 await assert.rejects(review(preview.token,key),/cancelar prueba/);
 assert.equal(await active(wed),false);
 assert.equal(await active(tue),true);
 await db.exec('drop trigger fail_transfer on prospects');
 const saved=await review(preview.token,key);
 assert.equal(saved.total,19);
 assert.deepEqual(await review(preview.token,key),saved);
 await assert.rejects(review(preview.token,key,{...plan,day:'Lunes'}),/otra selección/);
 const trial=(await db.query('select * from prospects where store_id=$1',[demo])).rows[0];
 assert.equal(trial.first_sale_id,sale);
 assert.equal(trial.visit_day,'miercoles');
 assert.equal(trial.suggested_route_id,wed);
 assert.equal(trial.status,'EN_PRUEBA');
 assert.equal(trial.route_trial_calendar[0].day,'martes');
 assert.equal((await db.query("select sync_private.trial_weekday_at(route_trial_calendar,visit_day,current_date-5) as dow from prospects where store_id=$1",[demo])).rows[0].dow,2);
 assert.equal(await active(wed),true);
 assert.equal(await active(tue),false);
 assert.equal(await active(other),false);
 assert.equal(await active(foreign),false);
 const result=await db.query('select store_id from route_stores where route_id=$1 and is_active',[wed]);
 assert.deepEqual(result.rows.map(row=>row.store_id).sort(),ids.sort());
 console.log('PASS permanent transfer and merge');
 }finally{await db.close()}
})().catch(error=>{console.error(error.message,error.where,error.position,error.internalQuery?.slice(error.internalPosition-60,Number(error.internalPosition)+40),error.query?.slice(error.position-50,Number(error.position)+50));process.exitCode=1});

