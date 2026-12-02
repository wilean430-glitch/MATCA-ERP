const assert=require('node:assert/strict'),{fixture}=require('./test-sync-recovery.cjs');
async function run(){
 const f=fixture({browserEnvironment:{Event:class{}}}),api=f.load('@/features/recovery/recoveryApi'),identity=f.load('@/lib/offline/syncIdentity');
 const actor=f.control.userId,snapshot={protocol:1,actor_id:actor,snapshot_at:'2026-11-03T20:00:00Z',requests:[],routes:[]};
 f.control.rpc=async()=>({data:snapshot,error:null});assert.equal((await api.readRecoverySnapshot()).actor_id,actor);assert.equal((await api.readRecoverySnapshot(false)).actor_id,actor);
 f.control.rpc=async()=>({data:null,error:{code:'08000',message:'Sin conexión al servidor'}});await assert.rejects(api.readRecoverySnapshot(),{code:'08000'});assert.ok(await api.readRecoverySnapshot(false),'last confirmed snapshot retained with timestamp');
 f.control.rpc=async()=>({data:{...snapshot,actor_id:'other'},error:null});await assert.rejects(api.readRecoverySnapshot(),/confirmó/);
 f.control.rpc=async()=>({data:null,error:{code:'42501',message:'Permiso retirado'}});await assert.rejects(api.readRecoverySnapshot(),{code:'42501'});assert.equal(await api.readRecoverySnapshot(false),null,'permission denial clears old cache');
 f.control.rpc=async()=>{identity.setSyncIdentity('other');return {data:snapshot,error:null};};await assert.rejects(api.readRecoverySnapshot(),{code:'SYNC_SESSION_CHANGED'});
 identity.setSyncIdentity(actor);
 const input={seller_id:actor,operator_id:'op',store_id:'store',source_route_id:'r',source_date:'2026-11-03',source_visit_id:null,reason:'not_reached',proposed_date:'2026-11-04',note:''};
 let calls=0;f.control.rpc=async()=>{calls++;return {data:{...input,id:'ack',status:'pending',revision:1},error:null};};assert.equal((await api.proposeRecovery(input)).id,'ack');
 f.control.rpc=async()=>({data:[{...input,id:'ack',status:'pending',revision:1}],error:null});assert.equal((await api.proposeRecovery(input)).id,'ack','composite RPC single-row response');
 await assert.rejects(api.proposeRecovery({...input,proposed_date:'2026-02-30'}),/fecha/);assert.equal(calls,1);
 f.control.rpc=async()=>({data:{id:'wrong',seller_id:'other'},error:null});await assert.rejects(api.proposeRecovery(input),/confirmó/);
 f.control.rpc=async()=>({data:{...input,id:'ack',status:'cancelled'},error:null});await assert.rejects(api.proposeRecovery(input),/cancelada/);
 const offline=fixture({online:false,browserEnvironment:{Event:class{}}}).load('@/features/recovery/recoveryApi');await assert.rejects(offline.proposeRecovery(input),/Conéctate/,'offline cannot pretend to send a proposal');
 console.log('PASS recovery API: durable actor-scoped cache, stale-read honesty, permission purge, identity-switch guard, acknowledged writes only, invalid-date rejection, explicit offline handling.');
}
run().catch(e=>{console.error(e);process.exitCode=1});
