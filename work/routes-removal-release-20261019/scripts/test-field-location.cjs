require('fake-indexeddb/auto');
const assert=require('node:assert/strict');
const {makeDb}=require('./test-sync-durability.cjs');
const {fixture}=require('./test-sync-recovery.cjs');
async function run(){
 const db=makeDb();await db.delete();await db.open();
 const windowEvents=new Map(),documentEvents=new Map();let interval,success,failure;
 const navigator={onLine:true,geolocation:{getCurrentPosition(ok,bad,options){assert.equal(options.maximumAge,0);assert.equal(options.timeout,8000);success=ok;failure=bad;}}};
 const document={visibilityState:'visible',addEventListener:(name,fn)=>documentEvents.set(name,fn),removeEventListener:name=>documentEvents.delete(name)};
 const window={setInterval:fn=>{interval=fn;return 1},clearInterval(){},addEventListener:(name,fn)=>windowEvents.set(name,fn),removeEventListener:name=>windowEvents.delete(name),dispatchEvent(){windowEvents.get('field-location-preference')?.();}};
 const f=fixture({realDb:db,browserEnvironment:{navigator,document,window}}),user=f.control.userId;
 const gps=f.load('@/features/monitoring/fieldLocation'),identity=f.load('@/lib/offline/syncIdentity');
 const sent=[],states=[];let reply=null;
 f.control.rpc=async(name,args)=>{assert.equal(name,'report_field_location');sent.push(structuredClone(args));if(reply)return reply(args);return{error:null,data:{protocol:1,userId:args.p_user_id,deviceId:args.p_device_id,sequence:args.p_sequence,receivedAt:new Date().toISOString()}};};
 const wait=async test=>{for(let i=0;i<100;i++){if(test())return;await new Promise(r=>setTimeout(r,10));}throw Error('GPS test deadline');};
 const point=(lat=20.967)=>({coords:{latitude:lat,longitude:-89.61,accuracy:12},timestamp:Date.now()});
 let stop;
 try{
  await f.seed('sale','sales','sales',{id:'sale',seller_id:user,total:99},'pending');const before=JSON.stringify({queue:await db.syncQueue.toArray(),sales:await db.sales.toArray()});
  stop=gps.startFieldLocation(user,(s,enabled)=>states.push({s,enabled}));await wait(()=>sent.length===1);assert.equal(sent[0].p_state,'paused');assert.equal(success,undefined,'no consent means no GPS request');
  await gps.setLocationPreference(user,true);await wait(()=>!!success);success(point());await wait(()=>sent.some(r=>r.p_state==='active'));
  assert.equal(states.at(-1).s,'sharing');const device=sent.at(-1).p_device_id;
  assert.equal(JSON.stringify(await db.syncMetadata.toArray()).includes('20.967'),false,'no local coordinates or recovery payload');
  navigator.onLine=false;windowEvents.get('offline')();await wait(()=>states.at(-1).s==='offline');const n=sent.length;
  interval();await new Promise(r=>setTimeout(r,20));assert.equal(sent.length,n,'no offline GPS upload/outbox');
  navigator.onLine=true;success=null;windowEvents.get('online')();await wait(()=>!!success);success(point(20.968));await wait(()=>sent.length>n);assert.equal(sent.at(-1).p_latitude,20.968,'reconnect captures a fresh point instead of replaying old GPS');
  document.visibilityState='hidden';documentEvents.get('visibilitychange')();await wait(()=>sent.at(-1).p_state==='paused');assert.equal(sent.at(-1).p_latitude,undefined);
  document.visibilityState='visible';success=null;documentEvents.get('visibilitychange')();await wait(()=>!!success);const late=success;
  await gps.setLocationPreference(user,false);await wait(()=>states.at(-1).s==='off');late(point(20.999));await new Promise(r=>setTimeout(r,30));assert.notEqual(sent.at(-1).p_state,'active','late GPS after pause cannot publish');
  await gps.setLocationPreference(user,true);await wait(()=>states.at(-1).s==='locating');failure({code:1});await wait(()=>sent.at(-1).p_state==='denied');
  success=null;interval();await wait(()=>!!success);const lateAccount=success;identity.setSyncIdentity('other');lateAccount(point());await new Promise(r=>setTimeout(r,30));assert.notEqual(sent.at(-1).p_state,'active','late GPS after account switch is ignored');
  identity.setSyncIdentity(user);stop();
  assert.equal(JSON.stringify({queue:await db.syncQueue.toArray(),sales:await db.sales.toArray()}),before,'location cannot mutate money or pending queue');
  for(const bad of [{...point(),timestamp:Date.now()-61000},{...point(),timestamp:Date.now()+10000},{coords:{latitude:NaN,longitude:0,accuracy:1},timestamp:Date.now()}])assert.throws(()=>gps.normalizePosition(bad));
  assert.ok(sent.every(r=>r.p_device_id===device));assert.ok(sent.every((r,i)=>i===0||r.p_sequence>sent[i-1].p_sequence));
  const {describeLocation}=f.load('@/features/monitoring/locationTypes');const now=new Date().toISOString(),row={state:'active',located_at:now,accuracy_m:12};
  assert.equal(describeLocation(row,now).fresh,true);assert.equal(describeLocation(row,now,90001).fresh,false);assert.equal(describeLocation({...row,state:'paused'},now).fresh,false);
  console.log('PASS: explicit GPS consent, foreground pause, permission denial, no local GPS history, offline/reconnect fresh capture, late callbacks/opt-out/account switch, monotonic device sequence, stale labels and untouched pending sales.');
 }finally{stop?.();await db.delete();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
