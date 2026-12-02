import assert from 'node:assert/strict';
import { calculateRoadRoute, validateRequest } from '../server/road-routing.js';
import handler from '../api/road-route.js';
const id='11111111-1111-4111-8111-111111111111';
const input={mode:'prospector',routeId:id,sellerId:id,operatorId:id,workDate:'2026-10-27',origin:[20.96,-89.65],storeIds:[id]};
assert.equal(validateRequest(input),input);
for(const change of [{mode:'anonymous'},{origin:[NaN,1]},{origin:[180,90]},{storeIds:[id,id]},{routeId:'11111111-0000000000000000000000000000'}])assert.throws(()=>validateRequest({...input,...change}));
const stop=(storeId,n,kind='route',locked=null)=>({storeId,kind,locked,due:true,position:[20.96+n*.001,-89.65+n*.001]});
const stops=[stop('a',1),stop('b',2),stop('pin',3,'route','pinned'),{...stop('missing',4),position:null},stop('p1',5,'prospect'),stop('p2',6,'prospect')];
let calls=[];
async function provider(url,body){calls.push({url,body});
 if(url.includes('vroom')){assert.ok(body.jobs.every(j=>Object.keys(j).sort().join(',')==='id,location'));assert.equal(JSON.stringify(body).includes('sellerId'),false);return {code:0,unassigned:[],routes:[{steps:body.jobs.toReversed().map(j=>({type:'job',id:j.id}))}]};}
 assert.equal(body.instructions,true,'ORS requires instructions to return per-leg distances/durations');
 const geometry=body.coordinates.flatMap(p=>[p,p]);
 return {features:[{geometry:{type:'LineString',coordinates:geometry},properties:{way_points:body.coordinates.map((_,i)=>i*2),segments:body.coordinates.slice(1).map(()=>({duration:90,distance:900}))}}]};
}
const original=JSON.stringify(stops),route=await calculateRoadRoute({stops},input.origin,provider,()=>0);
assert.deepEqual(route.storeIds,['b','a','pin','p2','p1','missing']);assert.equal(JSON.stringify(stops),original);
assert.equal(route.missingStoreIds[0],'missing');assert.ok(calls.every(c=>c.url.startsWith('https://api.heigit.org/')));
assert.deepEqual(calls[0].body.vehicles[0].end,[-89.647,20.963]);
assert.ok(route.segments.every(s=>s.fromStoreId!=='missing'&&s.toStoreId!=='missing'));
assert.deepEqual(route.positions.b,stops[1].position);
const mixedStops=[stop('far-store',8),stop('near-prospect',1,'prospect'),stop('next-store',3)];let mixedJobs=[];
const mixed=await calculateRoadRoute({stops:mixedStops},input.origin,async(url,body)=>{
 if(url.includes('vroom')){mixedJobs.push(body.jobs);return {code:0,unassigned:[],routes:[{steps:[2,3,1].map(id=>({type:'job',id}))}]};}
 return provider(url,body);
},()=>0);
assert.equal(mixedJobs.length,1,'one road optimization for stores and prospects together');assert.equal(mixedJobs[0].length,3);
assert.deepEqual(mixed.storeIds,['near-prospect','next-store','far-store']);assert.equal(mixed.segments[0].kind,'prospect');
// Converted stores with missing GPS must not divide nearby pending clients into
// separate optimization problems and force the worker to cross town twice.
const gaps=Array.from({length:8},(_,i)=>({...stop('gap'+i,i),position:null}));let grouped=0;
const unified=await calculateRoadRoute({stops:[stop('far',8),...gaps,stop('near',1,'prospect'),stop('middle',3)]},input.origin,async(url,body)=>{
 if(url.includes('vroom')){grouped++;assert.equal(body.jobs.length,3);return {code:0,unassigned:[],routes:[{steps:[2,3,1].map(id=>({type:'job',id}))}]};}
 return provider(url,body);
},()=>0);
assert.equal(grouped,1);assert.deepEqual(unified.storeIds.slice(0,3),['near','middle','far']);assert.equal(unified.missingStoreIds.length,8);assert.equal(unified.storeIds.length,11);assert.equal(unified.segments.length,3);
await assert.rejects(calculateRoadRoute({stops:stops.slice(0,2)},input.origin,async()=>({code:0,unassigned:[],routes:[{steps:[{type:'job',id:1},{type:'job',id:1}]}]})),/completo/);
await assert.rejects(calculateRoadRoute({stops:stops.slice(0,2)},input.origin,async()=>({code:0,unassigned:[{id:2}],routes:[]})),/completo/);
await assert.rejects(calculateRoadRoute({stops:[stop('x',1)]},input.origin,async()=>({features:[]})),/trazado/);
await assert.rejects(calculateRoadRoute({stops},[25,-89.65],provider),/demasiado lejos/);
calls=[];const visited=await calculateRoadRoute({stops:[stop('done',1,'route','completed'),stop('open',2,'route','current'),stop('c',3),stop('d',4)]},input.origin,provider,()=>0);
assert.deepEqual(visited.storeIds.slice(0,2),['done','open']);assert.deepEqual(visited.skippedStoreIds,['done','open']);assert.ok(!visited.segments.some(s=>['done','open'].includes(s.toStoreId)));
const env={...process.env},originalFetch=global.fetch;
const invoke=async(body=input,authorization='Bearer '+ 'a'.repeat(30))=>{let status,data;const headers={};const res={setHeader:(k,v)=>headers[k]=v,status:n=>(status=n,res),json:v=>(data=v)};await handler({method:'POST',headers:{authorization,'content-type':'application/json'},body},res);return {status,data,headers};};
try{
 process.env.OPENROUTESERVICE_API_KEY='NEVER-EXPOSE-THIS';process.env.VITE_SUPABASE_URL='https://example.supabase.co';process.env.VITE_SUPABASE_ANON_KEY='public';
 let external=0;global.fetch=async()=>{external++;throw Error('not expected');};
 assert.equal((await invoke(input,'')).status,401);assert.equal(external,0);
 global.fetch=async()=>({ok:false,status:403,json:async()=>({message:'No tienes permiso.'})});assert.equal((await invoke()).status,403);
 global.fetch=async(url,options)=>{
  if(url.includes('supabase'))return {ok:true,json:async()=>({stops:[stop(id,1)]})};
  assert.equal(options.headers.Authorization,'NEVER-EXPOSE-THIS');throw Error('NEVER-EXPOSE-THIS');
 };
 const failed=await invoke();assert.equal(failed.status,504);assert.ok(!JSON.stringify(failed).includes('NEVER-EXPOSE-THIS'));
 global.fetch=async url=>url.includes('supabase')?{ok:true,json:async()=>({stops:[stop(id,1)]})}:{ok:false,status:429};
 const quota=await invoke();assert.equal(quota.status,503);assert.match(quota.data.error,/limite/);
 delete process.env.OPENROUTESERVICE_API_KEY;assert.equal((await invoke()).status,503);
}finally{global.fetch=originalFetch;for(const k of Object.keys(process.env))if(!(k in env))delete process.env[k];Object.assign(process.env,env);}
console.log('PASS: authenticated bounded server proxy, no key disclosure, real-road engine ordering, scoped job IDs, route/prospect priority, pins, GPS gaps, completed/current locks, unreachable and invalid provider failures, quotas and no financial writes.');
