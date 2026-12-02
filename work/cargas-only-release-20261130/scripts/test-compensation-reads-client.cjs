const assert=require('node:assert/strict'),fs=require('node:fs'),{fixture}=require('./test-sync-recovery.cjs');
async function run(){
 const deferred=[];let calls=0;
 const f=fixture({moduleOverrides:{'@/lib/supabase/client':{supabase:{rpc(name,args){assert.equal(name,'prospectist_compensation_snapshot');calls++;return new Promise(resolve=>deferred.push({resolve,args}));}}}}});
 const api=f.load('@/features/commissions/compensationApi'),identity=f.load('@/lib/offline/syncIdentity');
 const packet=()=>({protocol:1,complete:true,actorId:identity.getSyncIdentity().userId,snapshotAt:'2026-11-07T20:00:00Z',people:[]});
 const normal=api.readCompensation(null,'admin'),normal2=api.readCompensation(null,'admin');assert.equal(normal,normal2);assert.equal(calls,1);
 const force=api.readCompensation(null,'admin',true),force2=api.readCompensation(null,'admin',true);assert.equal(force,force2);assert.equal(calls,2,'fresh manual read bypasses ordinary in-flight read');assert.equal(api.readCompensation(null,'admin'),force,'quiet callers share fresh pending read');
 deferred[1].resolve({data:packet(),error:null});await force;deferred[0].resolve({data:packet(),error:null});await normal;
 const fresh=api.readCompensation(null,'admin');assert.equal(calls,3,'resolved money snapshots are never cached');deferred[2].resolve({data:packet(),error:null});await fresh;
 const old=api.readCompensation(null,'admin'),oldRejected=assert.rejects(old,{code:'COMPENSATION_STALE'});api.announceCompensationChange();
 const after=api.readCompensation(null,'admin',true);assert.equal(calls,5);deferred[4].resolve({data:packet(),error:null});await after;deferred[3].resolve({data:packet(),error:null});await oldRejected;
 const scoped=api.readCompensation(null,'operator-two',true);assert.equal(calls,6,'different operator/role scope never shares a read');deferred[5].resolve({data:packet(),error:null});await scoped;
 const late=api.readCompensation(null,'admin'),lateRejected=assert.rejects(late,{code:'SYNC_SESSION_CHANGED'});identity.setSyncIdentity('other');deferred[6].resolve({data:packet(),error:null});await lateRejected;
 const denied=api.readCompensation(null,'other'),deniedRejected=assert.rejects(denied,{code:'42501'});deferred[7].resolve({data:null,error:{code:'42501',message:'Revoked'}});await deniedRejected;
 identity.setSyncIdentity(null);const before=calls;await assert.rejects(api.readCompensation(null));assert.equal(calls,before,'no user means no network read');
 assert.match(fs.readFileSync('src/pages/OperationalMonitorPage.tsx','utf8'),/useCompensation\(worker.id, tab === 'Resumen' && worker.roles.includes\('Prospector'\)\)/);
 const result={passed:true,inFlightNormalAndForcedSharing:true,noResolvedFinancialCache:true,oldPrePaymentResponseRejected:true,scopeAndAccountIsolation:true,permissionCodePreserved:true,monitorOnlySummary:true,realOperations:0};fs.mkdirSync('outputs/compensation-reads-review-20261107',{recursive:true});fs.writeFileSync('outputs/compensation-reads-review-20261107/client-results.json',JSON.stringify(result,null,2));console.log('PASS: shared fresh reads, no resolved financial cache, payment invalidation, scope/account guards and Summary-only monitoring.');
}
run().catch(e=>{console.error(e);process.exitCode=1});
