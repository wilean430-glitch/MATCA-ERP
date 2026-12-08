const assert=require('node:assert/strict'),fs=require('node:fs'),{randomUUID}=require('node:crypto');
const {fixture}=require('./fixtures/visit-lifecycle-postgres.cjs');
async function run(){const f=await fixture(),results=[];const {admin,supervisor,foreignSupervisor,seller,operator,store,route}=f.ids;
 const pass=name=>{results.push(name);console.log('PASS '+name);};
 const reason='Revisado con el trabajador: visita antigua que quedó abierta.';
 const body=row=>({visit_id:row.visit.id,review_token:row.review_token,reason,origin_device_confirmed:true});
 try{
  const old=await f.visit();await f.actor(admin);let snapshot=await f.command('snapshot',{seller_id:seller});assert.equal(snapshot.rows.length,1);
  await assert.rejects(f.command('close',{...body(snapshot.rows[0]),origin_device_confirmed:false}),/Confirma la sincronización/);
  await assert.rejects(f.command('close',{...body(snapshot.rows[0]),reason:'no'}),/motivo/);
  const closed=await f.command('close',body(snapshot.rows[0]));assert.equal(closed.closure.before_visit.status,'en_curso');assert.equal(closed.closure.after_visit.status,'cerrada');assert.equal(closed.closure.after_visit.final_outcome,null);
  assert.equal(closed.closure.after_visit.departure_at,closed.closure.before_visit.departure_at,'do not fabricate physical departure time');
  const replay=await f.command('close',body(snapshot.rows[0]));assert.equal(replay.closure.id,closed.closure.id);pass('audit, explicit origin acknowledgement and idempotent close without invented outcome');
  await f.actor(seller);await assert.rejects(f.command('snapshot',{seller_id:seller}),/Solo Administración/);assert.equal((await f.db.query('select * from public.visit_administrative_closures')).rows.length,0);
  await assert.rejects(f.db.query("update public.visits set status='en_curso',domain_state='EN_PRIMER_INTENTO' where id=$1",[old.id]),/Terminal visit|regularizada|reabrir/);
  await f.actor(foreignSupervisor);assert.equal((await f.command('snapshot',{seller_id:seller})).rows.length,0);await assert.rejects(f.command('close',body(snapshot.rows[0])),/No puedes revisar/);
  await f.actor(null,'anon');await assert.rejects(f.command('snapshot'),/permission denied/);pass('seller, anonymous and foreign supervisor denied; closed visits cannot reopen');
  const paid=await f.visit();await f.finance(paid);const before=await f.fingerprints();await f.actor(supervisor);snapshot=await f.command('snapshot',{seller_id:seller});const reviewed=snapshot.rows.find(r=>r.visit.id===paid.id);await f.command('close',body(reviewed));assert.deepEqual(await f.fingerprints(),before);pass('full paid historical sale, items, payment and stock movement remain byte-for-byte identical');
  const changed=await f.visit();await f.actor(admin);snapshot=await f.command('snapshot',{seller_id:seller});const stale=snapshot.rows.find(r=>r.visit.id===changed.id);
  await f.actor(null,'postgres');await f.db.query("update public.visits set updated_at=clock_timestamp() where id=$1",[changed.id]);await f.actor(admin);await assert.rejects(f.command('close',body(stale)),/Llegaron datos nuevos/);pass('stale review token refuses changed data');
  const currentTime=new Date().toISOString();const parent=await f.visit({status:'cerrada',domain_state:'FINALIZADA',arrival_at:currentTime,created_at:currentTime,departure_at:currentTime});
  await f.actor(seller);const child=randomUUID(),packet={id:child,seller_id:seller,operator_id:operator,store_id:store,route_id:route,status:'en_curso',domain_state:'EN_PRIMER_INTENTO',arrival_at:new Date().toISOString(),attempts:[],repeat_of_visit_id:parent.id};
  await f.db.query('select public.sync_visit($1::jsonb,null)',[JSON.stringify(packet)]);
  assert.equal((await f.db.query('select repeat_of_visit_id from public.visits where id=$1',[child])).rows[0].repeat_of_visit_id,parent.id);
  await assert.rejects(f.db.query('select public.sync_visit($1::jsonb,null)',[JSON.stringify({...packet,id:randomUUID()})]),/Ya hay|duplicate key/);
  await assert.rejects(f.db.query('select public.sync_visit($1::jsonb,null)',[JSON.stringify({...packet,id:randomUUID(),store_id:f.ids.foreignStore})]),/mismo día|misma|Otra visita/);pass('guarded real sync RPC persists independent-repeat link and prevents duplication and foreign-store parent');
  const unlinked={...packet,id:randomUUID()};delete unlinked.repeat_of_visit_id;
  await assert.rejects(f.db.query('select public.sync_visit($1::jsonb,null)',[JSON.stringify(unlinked)]),/Ya hay|visita terminada hoy/);pass('stale client cannot silently create an unlinked repeat');
  await f.actor(admin);await assert.rejects(f.command('close',{visit_id:child,reason,origin_device_confirmed:true,review_token:'invalid'}),/solo para visitas antiguas/);pass('current work cannot be closed through historical regularization');
  // Restriction of an authorized additional journey still checks its route;
  // only a validated, explicit reference can revisit an already attended store.
  await f.actor(null,'postgres');await f.db.query("update public.visits set status='cerrada',domain_state='FINALIZADA',departure_at=clock_timestamp() where id=$1",[child]);
  await f.insert('seller_journeys',{id:randomUUID(),seller_id:seller,operator_id:operator,route_id:route,started_at:new Date().toISOString(),status:'active',additional_request_id:randomUUID()});
  await f.actor(seller);const repeat={...packet,id:randomUUID(),repeat_of_visit_id:child,arrival_at:new Date().toISOString()};await f.db.query('select public.sync_visit($1::jsonb,null)',[JSON.stringify(repeat)]);pass('explicit repeat works within an authorized additional journey');
  const policies=await f.db.query("select policyname from pg_policies where tablename='visit_administrative_closures'");assert.equal(policies.rows.length,1);
  // Use the actual production sealing trigger and manifest reader, not a mock.
  for(const kind of ['recovered','liquidated']){
   const date=kind==='recovered'?'2021-02-03':'2022-02-03',start=date+'T10:00:00Z',finish=date+'T20:00:00Z';
   const sealed=await f.visit({arrival_at:date+'T12:00:00Z',created_at:date+'T12:00:00Z'});await f.finance(sealed);
   await f.actor(null,'postgres');
   await f.db.query('update public.payments set paid_at=$1 where visit_id=$2',[date+'T13:00:00Z',sealed.id]);
   await f.db.query('update public.sales set sold_at=$1,created_at=$1 where visit_id=$2',[date+'T13:00:00Z',sealed.id]);
   const journey=randomUUID(),closure=randomUUID();
   await f.insert('seller_journeys',{id:journey,seller_id:seller,operator_id:operator,route_id:route,started_at:start,finished_at:finish,status:'completed'});
   await f.insert('route_closures',{id:closure,journey_id:journey,seller_id:seller,operator_id:operator,started_at:start,closed_at:finish,
    daily_closure_status:kind==='liquidated'?'closed':'pending',daily_closure_snapshot:{serverSeal:{contract:'journey-v1'}},sync_manifest:{original:true}});
   if(kind==='recovered')await f.insert('journey_historical_recoveries',{id:randomUUID(),seller_id:seller,summary:{startedAt:start},administrative_finished_at:finish});
   const original=(await f.db.query('select to_jsonb(v) row from public.visits v where id=$1',[sealed.id])).rows[0].row;
   const financialBefore=await f.fingerprints();await f.actor(admin);
   await f.actor(admin,'postgres');
   await assert.rejects(f.db.query("update public.visits set administrative_closed_at=clock_timestamp(),administrative_closed_by=$1,administrative_close_reason='Cierre inventado sin revisión auditada' where id=$2",[admin,sealed.id]),/historica|verificada/);
   await f.actor(admin);
   const manifestBefore=(await f.db.query('select public.read_journey_manifest($1) result',[closure])).rows[0].result;
   const review=(await f.command('snapshot',{seller_id:seller})).rows.find(r=>r.visit.id===sealed.id);
   const result=await f.command('close',body(review));assert.equal(result.closure.after_visit.status,original.status);assert.equal(result.closure.after_visit.domain_state,original.domain_state);
   assert.equal((await f.command('close',body(review))).closure.id,result.closure.id);
   const manifestAfter=(await f.db.query('select public.read_journey_manifest($1) result',[closure])).rows[0].result;assert.deepEqual(manifestAfter,manifestBefore);
   const raw=(await f.db.query('select to_jsonb(v) row from public.visits v where id=$1',[sealed.id])).rows[0].row;
   for(const key of ['administrative_closed_at','administrative_closed_by','administrative_close_reason','updated_at']){delete raw[key];delete original[key];}
   assert.deepEqual(raw,original);assert.deepEqual(await f.fingerprints(),financialBefore);
   await f.actor(seller);
   await assert.rejects(f.db.query("update public.visits set status='cerrada',domain_state='FINALIZADA' where id=$1",[sealed.id]),/historica|verificada/);
   await assert.rejects(f.db.query('update public.payments set amount=amount+1 where visit_id=$1',[sealed.id]),/historica|verificada/);
   await assert.rejects(f.db.query('update public.sales set total=total+1 where visit_id=$1',[sealed.id]),/historica|verificada/);
   await assert.rejects(f.db.query("update public.movements set quantity=quantity-1 where visit_id=$1",[sealed.id]),/historica|verificada/);
   await assert.rejects(f.db.query("insert into public.visit_administrative_closures select * from public.visit_administrative_closures limit 1"),/permission denied/);
   pass(kind+' journey: audited metadata closes logically; original visit, financial rows and real manifest unchanged; financial seal still blocks writes');
  }
  fs.mkdirSync('outputs/visit-lifecycle',{recursive:true});fs.writeFileSync('outputs/visit-lifecycle/postgres-results.json',JSON.stringify({passed:true,scope:'Disposable PGlite; actual guarded visit and proposed migration; no hosted calls',results},null,2));
 }finally{await f.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1});
