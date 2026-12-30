const assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto');
const {fixture}=require('./test-visit-start-transaction.cjs');
const results=[];
async function test(name,fn){await fixture(fn);results.push(name);console.log('PASS '+name);}
async function run(){
 await test('yesterday: today blocked, resume exact direct or routed visit offline, retain sale and payment',async f=>{
  f.db.close();f.db.version(2).stores({sales:'local_id,visit_id'});await f.db.open();
  const start=new Date(Date.now()-36*3600000).toISOString();
  const journey=await f.active({started_at:start,route_id:null});
  const item=f.payload({route_id:null,arrival_at:new Date(Date.parse(start)+5000).toISOString(),domain_state:'EN_PRIMER_INTENTO'});
  await f.db.visits.put({...item,local_id:item.id});
  await f.db.sales.put({local_id:'demo',visit_id:item.id,total:28});
  const finance=async()=>JSON.stringify(await Promise.all([f.db.sales.toArray(),f.db.payments.toArray(),f.db.syncQueue.toArray()]));
  const before=await finance();
  f.setHook(()=>{throw Error('offline')});
  await assert.rejects(f.journeys.prepareSellerJourney(f.seller,f.operator,null),e=>e.code==='PREVIOUS_JOURNEY_OPEN');
  const lifecycle=f.load('@/features/seller/visit/visitLifecycle');
  const check=f.load('@/lib/offline/journeyClosePreflight').assertJourneyVisitsReady;
  let url;
  await assert.rejects(check(journey,f.operator),e=>{url=e.resumeUrl;return e.code==='JOURNEY_OPEN_VISIT'});
  const params=new URL(url,'https://example.test').searchParams;
  const input={seller:f.seller,operator:f.operator,store:item.store_id,journey,visitId:params.get('resumeVisit'),journeyId:params.get('resumeJourney'),route:params.get('routeId')??''};
  assert.equal(input.journeyId,journey.id);
  const order={visit_id:item.id,store_id:item.store_id,seller_id:f.seller,total:28};
  const payment={...order,amount:28};
  lifecycle.assertResumeEvidence(item,[order],[payment]);
  lifecycle.assertResumeEvidence(item,[order],[]);
  for(const [sales,payments] of [[[],[payment]],[[order],[payment,payment]],[[order,order],[]],[[order],[{...payment,amount:14}]],[[order],[{...payment,seller_id:'other'}]]]) {
    assert.throws(()=>lifecycle.assertResumeEvidence(item,sales,payments),/No vuelvas a cobrar/);
  }
  const resume=(patch={},rows=[item])=>lifecycle.resolvePendingVisit(rows,{...input,...patch});
  assert.equal(lifecycle.selectVisitEntry([item],{...input,journey:null}).visit,null);
  assert.equal(resume().visit.id,item.id);
  assert.equal(resume({route:f.route,journey:{...journey,route_id:f.route}},[{...item,route_id:f.route}]).visit.id,item.id);
  for(const patch of [{operator:'other'},{seller:'other'},{store:'other'},{visitId:'other'},{journeyId:'other'},{route:'other'},{journey:null},{journey:{...journey,status:'completed'}}])assert.throws(()=>resume(patch));
  for(const patch of [{sync_unavailable_at:start},{deleted_at:start},{administrative_closed_at:start},{domain_state:'FINALIZADA'},{status:'cerrada'},{arrival_at:'2020-01-01'}])assert.throws(()=>resume({},[{...item,...patch}]));
  assert.equal(await finance(),before);
  await f.db.payments.put({local_id:'payment',visit_id:item.id,amount:28});
  const paid=await finance();
  assert.equal(resume().visit.id,item.id);
  await f.db.visits.update(item.id,{status:'cerrada'});
  await assert.rejects(check(journey,f.operator),e=>!e.resumeUrl&&e.message.includes('No repitas'));
  await f.db.visits.update(item.id,{domain_state:'FINALIZADA',departure_at:new Date().toISOString()});
  await check(journey,f.operator);
  assert.equal(await finance(),paid);assert.equal(f.calls(),0);
 });

 await test('historical open visit never blocks a new day or changes original finance',async f=>{
  f.db.close();f.db.version(2).stores({sales:'local_id,visit_id',payments:'local_id,visit_id',inventory:'local_id,seller_id,product_id'});await f.db.open();
  const store=crypto.randomUUID(),old=f.payload({store_id:store,arrival_at:'2020-01-01T12:00:00Z'});
  await f.db.sales.put({local_id:'historical-sale',visit_id:old.id,total:140});await f.db.payments.put({local_id:'historical-payment',visit_id:old.id,amount:140});await f.db.inventory.put({local_id:'stock',seller_id:f.seller,product_id:'p',quantity:20});
  const finance=JSON.stringify(await Promise.all([f.db.sales.toArray(),f.db.payments.toArray(),f.db.inventory.toArray()]));
  await f.db.visits.put({...old,local_id:old.id,sync_status:'synced'});await f.active({started_at:new Date(Date.now()-10000).toISOString()});
  const before=await f.db.visits.get(old.id);await f.visits.saveLocalVisit(f.payload({store_id:store}));assert.deepEqual(await f.db.visits.get(old.id),before);assert.equal(await f.db.visits.count(),2);
  assert.equal(JSON.stringify(await Promise.all([f.db.sales.toArray(),f.db.payments.toArray(),f.db.inventory.toArray()])),finance);
 });
 await test('explicit repeat saves independent identity and refuses simultaneous duplicate',async f=>{
  await f.active({started_at:new Date(Date.now()-10000).toISOString()});const parent=f.payload({status:'cerrada',domain_state:'FINALIZADA',arrival_at:new Date(Date.now()-5000).toISOString(),departure_at:new Date(Date.now()-4000).toISOString()});
  await f.db.visits.put({...parent,local_id:parent.id,remote_id:parent.id,sync_status:'synced'});const before=await f.db.visits.get(parent.id);
  const make=()=>f.payload({store_id:parent.store_id,repeat_of_visit_id:parent.id});const outcomes=await Promise.allSettled([f.visits.saveLocalVisit(make()),f.visits.saveLocalVisit(make())]);
  assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);assert.equal(outcomes.find(r=>r.status==='rejected').reason.code,'VISIT_ALREADY_OPEN');
  assert.deepEqual(await f.db.visits.get(parent.id),before);const child=(await f.db.visits.toArray()).find(v=>v.id!==parent.id);assert.equal(child.repeat_of_visit_id,parent.id);assert.equal(await f.db.syncQueue.count(),1);
  const select=f.load('@/features/seller/visit/visitLifecycle').selectVisitEntry;
  const entry=select(await f.db.visits.toArray(),{seller:f.seller,operator:f.operator,store:parent.store_id,journey:(await f.db.sellerJourneys.toArray())[0],repeatOf:parent.id});assert.equal(entry.visit.id,child.id);
 });
 await test('current active visit wins even when a newer terminal visit exists',async f=>{
  const h=f.load('@/features/seller/visit/visitLifecycle'),store='store';const base={seller_id:f.seller,operator_id:f.operator,store_id:store,arrival_at:new Date().toISOString()};
  const rows=[{...base,id:'active',status:'en_curso'},{...base,id:'closed',status:'cerrada',created_at:new Date().toISOString()}];
  assert.equal(h.selectVisitEntry(rows,{seller:f.seller,operator:f.operator,store,journey:null}).visit.id,'active');
 });
 await test('foreign account, different operator, old parent and reopening are blocked',async f=>{
  await f.active({started_at:new Date(Date.now()-10000).toISOString()});const parent=f.payload({status:'cerrada',arrival_at:'2020-01-01T12:00:00Z'});await f.db.visits.put({...parent,local_id:parent.id});
  await assert.rejects(f.visits.saveLocalVisit(f.payload({store_id:parent.store_id,repeat_of_visit_id:parent.id})),/anterior debe estar terminada/);
  await assert.rejects(f.visits.saveLocalVisit({...parent,status:'en_curso'}),/ya terminó/);
  await assert.rejects(f.visits.saveLocalVisit(f.payload({seller_id:crypto.randomUUID()})),/otra cuenta/);
  assert.equal(await f.db.visits.count(),1);
 });
 await test('business-day repeat intent and reload never create another child',async f=>{
  const h=f.load('@/features/seller/visit/visitLifecycle'),now='2026-12-07T23:00:00Z',base={seller_id:f.seller,operator_id:f.operator,store_id:'s',created_at:now,arrival_at:now,status:'cerrada'};
  const parent={...base,id:'p'},child={...base,id:'c',repeat_of_visit_id:'p'};const scope={seller:f.seller,operator:f.operator,store:'s',journey:null,now,repeatOf:'p'};
  assert.equal(h.selectVisitEntry([parent,child],scope).visit.id,'c');assert.equal(h.selectVisitEntry([parent],scope).visit,null);
  assert.throws(()=>h.selectVisitEntry([{...parent,arrival_at:'2026-12-06T23:00:00Z'}],scope),/visita terminada de hoy/);
  assert.throws(()=>h.selectVisitEntry([{...parent,operator_id:'foreign'}],scope),/visita terminada de hoy/);
 });
 await test('administratively closed local visit cannot become an editable operation',async f=>{
  const parent=f.payload({status:'en_curso',domain_state:'EN_PRIMER_INTENTO',administrative_closed_at:'2020-01-01T12:00:00Z'});await f.db.visits.put({...parent,local_id:parent.id,sync_status:'synced'});
  assert.equal(await f.visits.getCachedOpenVisit(parent.store_id,f.seller),null);
  assert.equal(f.load('@/features/seller/visit/visitLifecycle').visitIsFinished(parent),true);
  const before=await f.db.visits.get(parent.id);await assert.rejects(f.visits.saveLocalVisit({...parent,no_sale_reason:'new edit'}),/ya fue regularizada/);
  assert.deepEqual(await f.db.visits.get(parent.id),before);assert.equal(await f.db.syncQueue.count(),0);
 });
 const {fixture:syncFixture}=require('./test-sync-recovery.cjs');
 {
  const f=syncFixture();f.columns.visits.push('administrative_closed_at','administrative_closed_by','administrative_close_reason');const id=crypto.randomUUID();
  await f.seed('visit','visits','visits',{id,seller_id:f.control.userId,store_id:'s',status:'cerrada',administrative_closed_at:'2020-01-01T12:00:00Z',administrative_closed_by:'manager',administrative_close_reason:'Cierre revisado'});
  await f.processor.processSyncQueue();assert(f.remote.has('visits:'+id));assert.equal(f.remote.get('visits:'+id).administrative_closed_at,undefined);assert.equal(f.remote.get('visits:'+id).administrative_closed_by,undefined);assert.equal(f.remote.get('visits:'+id).administrative_close_reason,undefined);results.push('administrative metadata cannot be uploaded by the ordinary phone sync');
 }
 {
  const f=syncFixture();f.columns.visits.push('repeat_of_visit_id');const parent=crypto.randomUUID(),child=crypto.randomUUID(),seller=f.control.userId;
  f.remote.set('visits:'+parent,{id:parent,seller_id:seller,store_id:'s',status:'en_curso'});
  await f.seed('visit','visits','visits',{id:child,seller_id:seller,store_id:'s',status:'en_curso',repeat_of_visit_id:parent});
  await f.seed('visit','visits','visits',{id:parent,remote_id:parent,seller_id:seller,store_id:'s',status:'cerrada'});
  await f.processor.processSyncQueue();assert.equal(f.remote.get('visits:'+child)?.repeat_of_visit_id,parent);
  assert(f.writes.findIndex(w=>w.payload.id===parent)<f.writes.findIndex(w=>w.payload.id===child));results.push('sync sends the parent closure before its repeat child');
 }
 {
  const f=syncFixture(),parent=crypto.randomUUID(),child=crypto.randomUUID();await f.db.visits.put({id:parent,local_id:parent,remote_id:parent,sync_status:'synced',status:'cerrada'});
  await f.seed('visit','visits','visits',{id:child,seller_id:f.control.userId,store_id:'s',status:'en_curso',repeat_of_visit_id:parent});await f.processor.processSyncQueue();
  assert.equal(f.writes.length,0);assert.equal((await f.db.visits.get(child)).sync_status,'error');assert((await f.db.syncQueue.toArray()).some(q=>String(q.errorMessage).includes('repeat_of_visit_id')));results.push('old server cannot silently drop the repeat link or discard the local visit');
 }
 fs.mkdirSync('outputs/visit-lifecycle',{recursive:true});fs.writeFileSync('outputs/visit-lifecycle/local-results.json',JSON.stringify({passed:true,scope:'Real Dexie, repositories and outbox; synthetic data; no hosted writes',results},null,2));
}
run().catch(e=>{console.error(e);process.exitCode=1});
