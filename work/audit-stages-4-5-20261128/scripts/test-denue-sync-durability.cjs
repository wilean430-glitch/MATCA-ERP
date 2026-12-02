require('fake-indexeddb/auto');
const assert=require('node:assert/strict'),fs=require('node:fs');
const {randomUUID:uuid}=require('node:crypto');
const {makeDb}=require('./test-sync-durability.cjs'),{fixture}=require('./test-sync-recovery.cjs');
async function run(){
 const db=makeDb();await db.delete();await db.open();let checks=0;
 try{
  let scope;
  const f=fixture({realDb:db,moduleOverrides:{'@/features/denue/api':{assertDenueScope:s=>{if(s!==scope)throw Error('Scope changed');}}}});
  const user=f.control.userId,op=uuid(),route=uuid(),planId=uuid(),event=uuid(),now=new Date().toISOString();
  scope={userId:user,operatorId:op,roles:['Prospector'],generation:1};
  const api=f.load('@/features/denue/productionWorkspace'),sync=f.load('@/lib/offline/supplementalSync');
  const business={id:'10001',clee:'test',name:'Test shop',activityCode:'461110',activity:'Shop',sector:'Shop',address:'Test',colony:'Test',phone:'',lat:20.9,lon:-89.6,registeredAt:'2026'};
  const context={operator_id:op,admin_id:user,captured_at:now,workers:[{id:user,name:'Test',roles:['Prospector']}],stores:[],routes:[{id:route,name:'Route',code:'R',day:'Lunes',sellerId:user}],stops:[],prospects:[],source:{edition:'test'},review:false};
  const plan={id:planId,operatorId:op,createdBy:user,createdAt:now,routeId:route,date:'2026-01-01',name:'Extra test',businesses:[business],road:{ids:['10001'],positions:[[20.9,-89.6]],meters:1,seconds:1,provider:'test',computedAt:now,signature:'10001'},assignee:user,status:'assigned',version:1,reviewedIds:[],contacts:[]};
  const workspaceKey=`denue:workspace:${user}:${op}`,eventKey=`denue:contact:${user}:${op}:${event}`;
  const body={planId,id:'10001',eventId:event,outcome:'not_interested',note:'Test result',followUp:null,version:1,occurredAt:now};
  const initial={context,catalog:[],plans:[plan]};
  const confirmed={...plan,version:2,contacts:[{id:'10001',eventId:event,outcome:'not_interested',note:'Test result',followUp:null,at:now,actor:user}]};
  const reset=async()=>{await db.recoverySnapshots.clear();await db.recoverySnapshots.bulkPut([{key:workspaceKey,userId:user,value:JSON.stringify(initial)},{key:eventKey,userId:user,value:JSON.stringify(body)}]);};
  const currentPlan=async()=>JSON.parse((await db.recoverySnapshots.get(workspaceKey)).value).plans[0];
  for(const method of ['put','delete']){
   await reset();const original=db.recoverySnapshots[method].bind(db.recoverySnapshots);
   db.recoverySnapshots[method]=(...args)=>{if(method==='put'&&args[0].key===workspaceKey||method==='delete'&&args[0]===eventKey)throw Error('Simulated storage failure');return original(...args);};
   await assert.rejects(api.loadWorkspace(scope,async()=>structuredClone(initial),async()=>structuredClone(confirmed)),/storage failure/);checks++;
   db.recoverySnapshots[method]=original;
   assert(await db.recoverySnapshots.get(eventKey),'result retained after failed commit');checks++;
   assert.equal((await currentPlan()).version,1,'workspace update rolled back too');checks++;
   const restored=await api.loadWorkspace(scope,async()=>structuredClone(initial),async()=>structuredClone(confirmed));
   assert.equal(restored.plans[0].version,2);assert.equal(await db.recoverySnapshots.get(eventKey),undefined);checks+=2;
  }
  await reset();let commits=0,remote=structuredClone(plan);
  const upload=async()=>{if(!remote.contacts.length){remote=structuredClone(confirmed);commits++;throw Error('Response lost after commit');}return structuredClone(remote);};
  await api.loadWorkspace(scope,async()=>structuredClone(initial),upload);assert(await db.recoverySnapshots.get(eventKey));checks++;
  await api.loadWorkspace(scope,async()=>structuredClone(initial),upload);assert.equal(commits,1);assert.equal(await db.recoverySnapshots.get(eventKey),undefined);checks+=2;
  await reset();db.close();await db.open();
  const restarted=fixture({realDb:db,moduleOverrides:{'@/features/denue/api':{assertDenueScope:s=>{if(s!==scope)throw Error('Scope changed');}}}});
  restarted.control.userId=user;restarted.load('@/lib/offline/syncIdentity').setSyncIdentity(user);
  const resumed=await restarted.load('@/features/denue/productionWorkspace').loadWorkspace(scope,async()=>structuredClone(initial),async()=>structuredClone(confirmed));
  assert.equal(resumed.plans[0].contacts.length,1);assert.equal(await db.recoverySnapshots.get(eventKey),undefined);checks+=2;
  await reset();const originalScope=scope;
  await assert.rejects(api.loadWorkspace(originalScope,async()=>structuredClone(initial),async()=>{scope={...scope,generation:2};return structuredClone(confirmed);}),/Scope changed/);
  scope=originalScope;assert(await db.recoverySnapshots.get(eventKey));assert.equal((await currentPlan()).version,1);checks+=3;
  await reset();const wrongAck={...confirmed,contacts:confirmed.contacts.map(c=>({...c,note:'Different result'}))};
  await api.loadWorkspace(scope,async()=>structuredClone(initial),async()=>wrongAck);
  assert(await db.recoverySnapshots.get(eventKey),'different acknowledgement cannot clear the pending result');checks++;
  await reset();await assert.rejects(api.loadWorkspace(scope,async()=>{throw Object.assign(Error('Forbidden'),{status:403});},async()=>confirmed),/Forbidden/);assert(await db.recoverySnapshots.get(eventKey));checks++;
  await reset();const otherKey=`denue:contact:${uuid()}:${op}:${uuid()}`;await db.recoverySnapshots.put({key:otherKey,userId:uuid(),value:'FOREIGN'});
  let state=await sync.getSupplementalSyncState(user);assert.equal(state.pending,1);assert.equal(state.errors,0);checks++;
  const badKey=`denue:contact:${user}:${op}:${uuid()}`;await db.recoverySnapshots.put({key:badKey,userId:user,value:'{broken'});
  let uploads=0;await api.loadWorkspace(scope,async()=>structuredClone(initial),async()=>{uploads++;return structuredClone(confirmed);});
  assert.equal(uploads,1);assert(await db.recoverySnapshots.get(badKey));assert(await db.recoverySnapshots.get(otherKey));checks+=3;
  state=await sync.getSupplementalSyncState(user);assert.equal(state.errors,1);assert.equal(state.pending,0);checks++;
  await reset();const stats=await f.load('@/lib/offline/unifiedSyncStats').getUnifiedSyncStats();assert.equal(stats.pending,1);assert.equal(stats.records.length,0);checks++;
  let flushes=0;const unregister=sync.registerSupplementalSync(op,async()=>{flushes++;await api.loadWorkspace(scope,async()=>structuredClone(initial),async()=>structuredClone(confirmed));});
  await sync.flushSupplementalSync(user);assert.equal(flushes,1);assert.equal((await sync.getSupplementalSyncState(user)).pending,0);checks+=2;unregister();
  // A closed first sale remains pending until the server returns its trial link.
  await db.recoverySnapshots.clear();const store=uuid(),prospect=uuid(),visit=uuid(),sale=uuid(),product=uuid();
  const lead={businessId:'10001',storeId:store,prospectId:prospect,ownerId:user,operatorId:op,source:business,fields:{commercial_name:'Test',responsible:'Test',phone:'',address:'Test',reference:'',notes:'',visit_day:'lunes',latitude:20.9,longitude:-89.6},version:1,updatedAt:now,status:'sale_pending',firstSaleId:null,firstSaleAt:null,nextVisit:null,trialEnd:null,suggestedRouteId:route,pendingInterestDate:null};
  const withLead={...initial,plans:[{...plan,onboardings:{'10001':lead}}]};
  await db.recoverySnapshots.put({key:workspaceKey,userId:user,value:JSON.stringify(withLead)});
  await db.visits.put({id:visit,local_id:visit,seller_id:user,operator_id:op,store_id:store,status:'cerrada',domain_state:'FINALIZADA',final_outcome:'VENTA_REALIZADA',departure_at:now,sync_status:'synced'});
  await db.sales.put({id:sale,local_id:sale,seller_id:user,seller_operator_id:op,store_id:store,visit_id:visit,status:'cobrada',sold_at:now,total:14,inventory_applied_at:now,seller_flow_receipt_printed_at:now,sync_status:'synced'});
  await db.payments.put({id:uuid(),local_id:'payment',visit_id:visit,seller_id:user,store_id:store,status:'registrado',amount:14,sync_status:'synced'});
  await db.saleItems.put({id:uuid(),local_id:'item',sale_id:sale,product_id:product,quantity:1,subtotal:14,sync_status:'synced'});
  state=await sync.getSupplementalSyncState(user);assert.equal(state.firstSales,1);checks++;
  const waiting=await api.loadWorkspace(scope,async()=>structuredClone(withLead),async()=>{throw Error('No contact expected');},async()=>{throw Object.assign(Error('Sale not on server yet'),{status:409});});
  assert.equal(waiting.plans[0].onboardings['10001'].pendingSync,true);assert.equal((await sync.getSupplementalSyncState(user)).pending,1);checks+=2;
  const trial={...withLead.plans[0],version:2,onboardings:{'10001':{...lead,status:'trial',firstSaleId:sale}}};
  const finished=await api.loadWorkspace(scope,async()=>structuredClone(withLead),async()=>plan,async()=>structuredClone(trial));
  assert.equal(finished.plans[0].onboardings['10001'].status,'trial');assert.equal((await sync.getSupplementalSyncState(user)).pending,0);checks+=2;
  assert.equal(await db.syncQueue.count(),0);assert.equal(await db.inventory.count(),0);checks+=2;
  fs.mkdirSync('outputs/verification',{recursive:true});fs.writeFileSync('outputs/verification/denue-durability.json',JSON.stringify({passed:true,checks,database:'native IndexedDB simulation',atomicAcknowledgement:true,lostResponseNoDuplicate:true,malformedAndForeignRecordsPreserved:true,unifiedPendingCounts:true,firstSaleRequiresServerConfirmation:true,realOperations:0},null,2));
  console.log(`PASS: ${checks} DENUE durability checks, atomic commit, lost reply, role loss, malformed rows, pending totals and first-sale confirmation.`);
 }finally{await db.delete();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
