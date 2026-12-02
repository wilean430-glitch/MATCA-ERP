require('fake-indexeddb/auto');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {makeDb}=require('./test-sync-durability.cjs');
const {fixture}=require('./test-sync-recovery.cjs');
async function run(){
 const db=makeDb();await db.delete();await db.open();
 const navigator={onLine:true,userAgent:'Android SECRET_UA',storage:{persisted:async()=>true,estimate:async()=>({usage:90,quota:100})}};
 const document={visibilityState:'visible',addEventListener(){},removeEventListener(){}};
 const f=fixture({realDb:db,browserEnvironment:{navigator,document},moduleOverrides:{'@/lib/pwa/registerPwa':{APP_RELEASE:'2026.10.15-sync.telemetry.5'}}});
 const t=f.load('@/lib/offline/deviceTelemetry'),identity=f.load('@/lib/offline/syncIdentity'),user=f.control.userId;
 const sent=[];const key='telemetry:send:'+user;
 let behavior=null;
 f.control.rpc=async(name,args)=>{assert.equal(name,'report_sync_health');sent.push(structuredClone(args));
   if(behavior)return behavior(args);
   return {error:null,data:{protocol:1,userId:args.p_user_id,deviceId:args.p_device_id,sequence:args.p_sequence,receivedAt:new Date().toISOString()}};
 };
 const release=()=>db.syncMetadata.update(key,{expiresAt:0});
 try{
  const now=new Date().toISOString();
  await f.seed('sale','sales','sales',{id:randomUUID(),seller_id:user,total:777,customer:'SECRET_CUSTOMER'},'pending');
  const foreign=randomUUID(),foreignPayment=randomUUID();
  await f.seed('payment','payments','payments',{id:foreignPayment,seller_id:foreign,amount:888,reference:'SECRET_FOREIGN'},'error');
  await db.syncQueue.where('localId').equals(foreignPayment).modify({actorUserId:foreign});
  await db.syncQueue.add({localId:'unknown',entityName:'product',tableName:'products',payload:{id:'unknown',name:'SECRET_PRODUCT'},status:'error',retryCount:0,createdAt:now,updatedAt:now,errorMessage:'SECRET_AUTH_TOKEN'});
  await db.syncPullState.put({key:'pull',userId:user,scope:'team:0;planning:0',protocol:1,revision:1,snapshotAt:now,lastSuccessAt:now});
  const business=async()=>({queue:await db.syncQueue.toArray(),sales:await db.sales.toArray(),payments:await db.payments.toArray()});
  const before=await business();
  const cycleId='00000000-0777-4777-8777-000000000777';
  t.recordSyncCycle(user,{id:cycleId,state:'success',durationMs:1234});
  const collected=await t.collectDeviceHealth(user);
  assert.equal(collected.pending,1);assert.equal(collected.errors,0);assert.equal(collected.unknown_owner,1);
  assert.equal(collected.platform,'android');assert.equal(collected.storage_warning,true);assert.equal(collected.cycle_state,'success');
  assert.equal(JSON.stringify(collected).includes('SECRET'),false);
  assert.equal(collected.cycle_id,cycleId,'a legitimate diagnostic UUID may contain digits also used by a sale amount');
  assert.deepEqual(Object.keys(collected).sort(),[
    'protocol','release','platform','visibility','online','pending','syncing','waiting','errors','unknown_owner',
    'oldest_pending_at','last_download_at','storage_persistent','storage_warning','cycle_id','cycle_state',
    'cycle_duration_ms','error_categories',
  ].sort(),'telemetry contains only diagnostic fields, never a sale amount, customer, token or business payload');
  await Promise.all([t.reportDeviceHealth(user),t.reportDeviceHealth(user)]);
  assert.equal(sent.length,1,'cross-tab metadata throttles concurrent observations');
  assert.equal(sent[0].p_sequence,1);const device=sent[0].p_device_id;
  assert.ok((await t.getLocalDeviceHealth(user)).lastSentAt);
  db.close();await db.open();await release();await t.reportDeviceHealth(user);
  assert.equal(sent.at(-1).p_device_id,device);assert.equal(sent.at(-1).p_sequence,2);
  assert.deepEqual(await business(),before,'telemetry never mutates business rows or queues');
  navigator.onLine=false;await release();await t.reportDeviceHealth(user);assert.equal(sent.length,2);
  assert.equal((await t.getLocalDeviceHealth(user)).observed.online,false);
  navigator.onLine=true;await t.reportDeviceHealth(user);assert.equal(sent.length,3);assert.equal(sent.at(-1).p_status.online,true);
  behavior=async()=>({error:{code:'57014',message:'SECRET_PAYLOAD timeout'},data:null});
  await release();await t.reportDeviceHealth(user);assert.equal((await t.getLocalDeviceHealth(user)).reportError,'network');
  assert.equal(JSON.stringify(await db.syncMetadata.toArray()).includes('SECRET_PAYLOAD'),false);
  assert.deepEqual(await business(),before);
  const lastSent=(await t.getLocalDeviceHealth(user)).lastSentAt;
  behavior=async args=>{identity.setSyncIdentity(randomUUID());return {error:null,data:{protocol:1,userId:args.p_user_id,deviceId:args.p_device_id,sequence:args.p_sequence,receivedAt:'2099-01-01T00:00:00Z'}};};
  await release();await t.reportDeviceHealth(user);identity.setSyncIdentity(user);
  assert.equal((await t.getLocalDeviceHealth(user)).lastSentAt,lastSent,'account switch cannot commit a late acknowledgement');
  behavior=null;await db.syncMetadata.update(key,{expiresAt:Date.now()+3600000});await t.reportDeviceHealth(user);
  assert.equal((await t.getLocalDeviceHealth(user)).reportError,null,'backwards clock changes cannot freeze reporting for hours');
  const other=randomUUID();f.control.userId=other;identity.setSyncIdentity(other);await t.reportDeviceHealth(other);
  assert.equal(sent.at(-1).p_device_id,device);assert.equal(sent.at(-1).p_sequence,1);assert.equal(sent.at(-1).p_status.cycle_state,'unknown');
  assert.equal(sent.at(-1).p_status.pending,0);assert.equal(sent.at(-1).p_status.errors,0);
  const api=f.load('@/lib/offline/deviceHealthApi');
  const row={received_at:now,status:{...collected,pending:0,syncing:0,waiting:0,errors:0,unknown_owner:0,storage_warning:false}};
  assert.equal(api.describeDeviceHealth(row,now).label,'Al día');
  assert.equal(api.describeDeviceHealth(row,now,90001).label,'Sin señal reciente');
  assert.equal(api.describeDeviceHealth({...row,status:{...row.status,visibility:'hidden'}},now).label,'En segundo plano');
  assert.equal(api.describeDeviceHealth({...row,status:{...row.status,errors:1}},now).label,'Requiere revisión');
  assert.deepEqual(await business(),before);
  console.log('PASS: private own metrics, unknown ownership, no payload/token/UA upload, stable device/restart, account and tab isolation, offline/latest retry, report failure isolation, clock jumps and honest freshness labels.');
 }finally{await db.delete();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
