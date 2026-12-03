require('fake-indexeddb/auto');
const assert=require('node:assert/strict');
const {fixture}=require('./test-sync-recovery.cjs');
const {makeDb}=require('./test-sync-durability.cjs');
async function run(){
 const db=makeDb();await db.delete();await db.open();
 let remote=null,deny=false,lost=false,writes=0;const network={onLine:true};
 const client={from(table){let payload;const q={select:()=>q,eq:()=>q,maybeSingle:()=>q,single:()=>q,
 insert:p=>{payload=p;return q;},update:p=>{payload=p;return q;},then(resolve,reject){return Promise.resolve().then(()=>{
 if(deny)return {error:{code:'42501',message:'Permission denied'},data:null};
 if(table==='prospector_route_controls')return {data:null,error:null};
 if(payload){writes++;remote={...payload,revision:(remote?.revision??0)+1};if(lost){lost=false;return {data:null,error:{message:'Lost response'}};}}
 return {data:structuredClone(remote),error:null};}).then(resolve,reject);}};return q;}};
 try{
 const f=fixture({realDb:db,browserEnvironment:{navigator:network},moduleOverrides:{'@/lib/supabase/client':{supabase:client}}});
 const m=f.load('@/features/prospector/itineraryModel'),r=f.load('@/features/prospector/itineraryRepository');
 const date=f.load('@/domain/seller-operation/journeyPeriod').businessDateKey();
 const identity=f.load('@/lib/offline/syncIdentity');const seller=f.control.userId;
 const stop=(id,x,kind='route')=>({id,store_id:id,route_id:'route',stop_kind:kind,sequence:0,stores:{id,name:id,code:id,store_locations:x===null?[]:[{latitude:0,longitude:x,is_primary:true}]}});
 const stops=[stop('far',5),stop('near',1),stop('missing',null),stop('p-far',8,'prospect'),stop('p-near',6,'prospect')].map((s,i)=>({...s,sequence:i+1}));
 const initial=JSON.stringify(stops);
 const interleaved=[stop('far-store',8),stop('near-prospect',1,'prospect'),stop('next-store',3)];
 assert.deepEqual(Array.from(m.proposeProspectorItinerary(interleaved,[],[],[0,0]),s=>s.id),['near-prospect','next-store','far-store']);
 assert.deepEqual(Array.from(m.applyItinerary(interleaved,{store_ids:['near-prospect','next-store','far-store']}),s=>s.id),['near-prospect','next-store','far-store'],'saved mixed order is not regrouped');
 const proposed=m.proposeProspectorItinerary(stops,[],[],[0,0]);
 assert.deepEqual(Array.from(proposed,s=>s.id),['near','far','missing','p-near','p-far']);
 assert.equal(JSON.stringify(stops),initial);
 const pinned=m.proposeProspectorItinerary(stops,[],['far'],[0,0]);assert.equal(pinned[0].id,'far');assert.equal(pinned[2].id,'missing');
 const closed=[{id:'v',store_id:'far',status:'cerrada',seller_id:seller,route_id:'route',operator_id:'op',created_at:date+'T12:00:00Z'}];
 assert.equal(m.proposeProspectorItinerary(stops,closed,[],[0,0])[0].id,'far');
 assert.equal(m.proposeProspectorItinerary(stops,[{...closed[0],status:'en_curso'}],[],[0,0])[0].id,'far');
 assert.throws(()=>m.proposeProspectorItinerary(stops,[],[],[NaN,0]));
 const input={route_id:'route',seller_id:seller,operator_id:'op',work_date:date,store_ids:proposed.map(s=>s.store_id),revision:0};
 const saved=await r.confirmProspectorItinerary(input);assert.equal(saved.revision,1);
 assert.deepEqual(Array.from(m.applyItinerary(stops,saved),s=>s.id),Array.from(proposed,s=>s.id));
 network.onLine=false;db.close();await db.open();assert.equal((await r.readProspectorItinerary('route',seller,date)).revision,1);
 assert.equal(await r.readProspectorItinerary('route',seller,'2099-01-01'),null);
 await assert.rejects(r.confirmProspectorItinerary(input),/Conecta/);
 const other='other';identity.setSyncIdentity(other);assert.equal(await r.readProspectorItinerary('route',seller,date,false),null);identity.setSyncIdentity(seller);
 network.onLine=true;lost=true;const recovered=await r.confirmProspectorItinerary({...input,revision:1,store_ids:stops.map(s=>s.store_id)});
 assert.equal(recovered.revision,2);assert.equal(writes,2,'lost ACK does not retry write');
 deny=true;await assert.rejects(r.confirmProspectorItinerary({...input,revision:2}),/No tienes permiso/);deny=false;
 const calendar=m.applyItinerary([stops[0],stops[1],stop('new',2),stops[3]],saved);
 assert.equal(calendar.length,4);assert.equal(calendar.at(-1).id,'new');assert.ok(calendar.some(s=>s.id==='new'));assert.ok(!calendar.some(s=>s.id==='p-near'));
 assert.equal(await db.syncQueue.count(),0);assert.equal(await db.routeStops.count(),0);assert.equal(await db.sales.count(),0);
 assert.ok(!/latitude|longitude|accuracy|position/.test(JSON.stringify(await db.syncMetadata.toArray())));
 console.log('PASS: prospectist mixed proposal, GPS gaps, pins, completed/current locks, exact membership, persisted account/day order, offline/restart, lost ACK and no operational writes.');
 }finally{await db.delete();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
