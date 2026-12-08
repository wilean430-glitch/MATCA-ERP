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
  fs.mkdirSync('outputs/visit-lifecycle',{recursive:true});fs.writeFileSync('outputs/visit-lifecycle/postgres-results.json',JSON.stringify({passed:true,scope:'Disposable PGlite; actual guarded visit and proposed migration; no hosted calls',results},null,2));
 }finally{await f.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1});
