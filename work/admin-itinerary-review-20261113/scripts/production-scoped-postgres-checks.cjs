const assert=require('node:assert/strict'),fs=require('node:fs'),{randomUUID}=require('node:crypto');
module.exports=async({db,actor,snap,admin,supervisor,worker,fryer,other,op,op2,raw,finished,id})=>{
 const read=async(view,task=null,person=null)=>(await db.query('select public.production_staff_view_snapshot($1,$2,$3) s',[view,task,person])).rows[0].s;
 const baseKeys=['actor_id','manager','payroll_admin','today','week','default_operator_id','staff','tasks','products','weeks','payments','requests'];
 const pick=s=>Object.fromEntries(baseKeys.map(k=>[k,s[k]]));
 await db.exec('reset role');
 const foreign=randomUUID(),foreignTask=randomUUID(),futureTask=randomUUID();
 await db.query('insert into auth.users values($1)',[foreign]);await db.query("insert into user_profiles values($1,'Foreign','Foreign','foreign@example.test',true,null)",[foreign]);
 await db.query("insert into user_roles select $1,id,null from roles where name='Produccion'",[foreign]);
 await db.query("insert into production_staff(user_id,operator_id,area) values($1,$2,'pack')",[foreign,op2]);
 await db.query('insert into user_operator_memberships(user_id,operator_id,active,is_primary) values($1,$2,true,true)',[foreign,op2]);
 await db.query("insert into production_staff_tasks(id,worker_id,operator_id,area,product_id,product_name,unit,target,due_date,status,inputs,created_by) values($1,$2,$3,'pack',$4,'Foreign task','pza',1,current_date,'pending','[]',$5)",[foreignTask,foreign,op2,finished,admin]);
 await actor(admin);const current=await snap();
 await db.exec('reset role');
 await db.query("insert into production_staff_tasks(id,worker_id,operator_id,area,product_id,product_name,unit,target,due_date,status,inputs,created_by) values($1,$2,$3,'pack',$4,'Tomorrow','pza',1,$5::date+1,'pending',$6,$7)",[futureTask,worker,op,finished,current.today,JSON.stringify([{product_id:raw,quantity:1}]),admin]);
 await db.query("insert into production_staff_rates(worker_id,week,amount,created_by) values($1,$2::date-350,1000,$3)",[worker,current.week,admin]);
 await db.query("insert into production_staff_payments(id,worker_id,week,amount,kind,created_by) select gen_random_uuid(),$1,$2::date-350,0.01,'advance',$3 from generate_series(1,500)",[worker,current.week,admin]);
 await db.query("insert into production_staff_requests(id,worker_id,week,amount,status) select gen_random_uuid(),$1,$2::date-350,10,'rejected' from generate_series(1,500)",[worker,current.week]);
 const tableNames=['products','production_staff_tasks','production_staff_rates','production_staff_payments','production_staff_requests','production_staff_audit','warehouse_movements','operator_inventory_movements'];
 const contents=async()=>{await db.exec('reset role');const result={};for(const name of tableNames)result[name]=(await db.query(`select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]') rows from public.${name} t`)).rows[0].rows;return result;};
 const before=await contents();let payloadBefore=0,payloadWork=0;
 for(const user of[admin,supervisor,worker,fryer]){
  await actor(user);const full=await snap(),scopedFull=await read('full');assert.deepEqual(pick(scopedFull),pick(full));
  const work=await read('work');assert.deepEqual(work.tasks,full.tasks.filter(t=>['pending','active'].includes(t.status)&&t.due_date<=full.today||t.completed_at&&new Intl.DateTimeFormat('en-CA',{timeZone:'America/Mexico_City',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(t.completed_at))===full.today));
  for(const key of['products','weeks','payments','requests'])assert.deepEqual(work[key],[],key+' omitted from work');
  const orders=await read('orders');assert.deepEqual(orders.tasks,full.tasks);assert.deepEqual(orders.products,full.products);for(const key of['weeks','payments','requests'])assert.deepEqual(orders[key],[]);
  const history=await read('history');assert.deepEqual(history.tasks,full.tasks.filter(t=>['completed','cancelled'].includes(t.status)));assert.deepEqual(history.products,[]);assert.deepEqual(history.payments,[]);
  const pay=await read('pay');for(const key of['weeks','payments','requests'])assert.deepEqual(pay[key],full[key]);assert.deepEqual(pay.tasks,[]);assert.deepEqual(pay.products,[]);
  const team=await read('team');assert.deepEqual(team.staff,full.staff);for(const key of['tasks','products','weeks','payments','requests'])assert.deepEqual(team[key],[]);
  const stock=await read('stock');assert.deepEqual(stock.tasks,full.tasks.filter(t=>['pending','active'].includes(t.status)));assert.ok(stock.products.every(p=>full.products.some(q=>q.id===p.id)));assert.deepEqual(stock.payments,[]);
  const detail=await read('detail',id);assert.deepEqual(detail.tasks,full.tasks.filter(t=>t.id===id));assert.ok(detail.products.every(p=>full.products.some(q=>q.id===p.id)));
  if(user===worker){payloadBefore=Buffer.byteLength(JSON.stringify(full));payloadWork=Buffer.byteLength(JSON.stringify(work));assert.ok(payloadWork<payloadBefore/10);assert.equal(pay.payments.length,503);assert.ok(pay.weeks.some(w=>w.week<full.week&&Number(w.pending)>0),'old unpaid weeks remain');assert.ok(!work.tasks.some(t=>t.id===futureTask));assert.ok(stock.tasks.some(t=>t.id===futureTask));assert.equal((await read('detail',foreignTask)).tasks.length,0);assert.equal((await read('pay',null,foreign)).payments.length,0);}
  if(user===supervisor){assert.deepEqual(pay.weeks,[]);assert.deepEqual(pay.payments,[]);assert.ok(!orders.tasks.some(t=>t.id===foreignTask));assert.equal((await read('detail',foreignTask)).tasks.length,0);}
 }
 await actor(admin);const one=await read('pay',null,worker),full=await snap();assert.deepEqual(one.payments,full.payments.filter(p=>p.worker_id===worker));assert.deepEqual(one.weeks,full.weeks.filter(w=>w.worker_id===worker));assert.deepEqual(one.staff,full.staff.filter(p=>p.user_id===worker));
 await assert.rejects(read('unknown'),{code:'22023'});await assert.rejects(read(null),{code:'22023'});await assert.rejects(read('detail'),{code:'22023'});
 await actor(other);await assert.rejects(read('work'),{code:'42501'});await actor(null);await assert.rejects(read('work'),{code:'42501'});
 await db.exec('reset role');await db.exec('set role anon');await assert.rejects(read('work'),{code:'42501'});await assert.rejects(db.query("select sync_private.production_staff_view_snapshot('work')"),{code:'42501'});
 await db.exec('reset role');
 const definition=(await db.query("select pg_get_functiondef('sync_private.production_staff_balance(uuid,date)'::regprocedure) definition")).rows[0].definition;
 await db.exec("create or replace function sync_private.production_staff_balance(p_worker uuid,p_week date) returns jsonb language plpgsql stable security definer set search_path='' as $$begin raise exception 'payroll unexpectedly evaluated'; end$$");
 await actor(worker);for(const view of['work','orders','history','stock','team'])await read(view);await read('detail',id);await assert.rejects(read('pay'),/payroll unexpectedly evaluated/);
 await db.exec('reset role');await db.exec(definition);assert.deepEqual(await contents(),before,'scoped reads never change any money, task or stock row');
 await actor(worker);await db.exec('reset role');await db.query('update user_profiles set is_active=false where user_id=$1',[worker]);await actor(worker);await assert.rejects(read('pay'),{code:'42501'});
 const result={passed:true,fullSnapshotEquivalent:true,views:['work','orders','history','stock','detail','team','pay'],permissionsPreserved:true,oldPayWeeksPreserved:true,selectedWorkerPayExact:true,payrollNotEvaluatedForWork:true,sourceUnchangedByReads:true,fixtureHistoricalPayments:500,payloadBefore,payloadWork,productionDataWrites:0};fs.writeFileSync('../../outputs/production-reads-review-20261107/postgres-results.json',JSON.stringify(result,null,2));console.log('PASS scoped reads: exact orders/pay history, no payroll in work, own/operator scope, anon/inactive denied, read-only and no wage/stock changes.');console.log({payloadBefore,payloadWork});
};
