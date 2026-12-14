const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const ts=require('typescript');
const {fixture}=require('./test-sync-recovery.cjs');
const realBusinessDateKey=fixture().load('@/domain/seller-operation/journeyPeriod').businessDateKey;
const message='Esta tienda tiene actividad hoy o una visita en curso. Revisa su cierre antes de reprogramar.';
const blocked={code:'PT409',message};
const date='2026-12-21';
const stores=[{id:'a',name:'Six Dolores Otero',currentDate:'2026-12-14'},{id:'b',name:'Tienda Rocío',currentDate:'2026-12-14'},{id:'c',name:'Tienda sin bloqueo',currentDate:'2026-12-14'}];
function setup(rows=[],options={}) {
 const reads=[];let queryCount=0;
 const client={from(table){assert.equal(table,'visits','Only diagnostic reads of visits');queryCount++;const query={};for(const op of ['select','eq','in','is','or','limit','abortSignal'])query[op]=(...args)=>{reads.push([op,...args]);return query;};query.then=(yes,no)=>options.hang?new Promise(()=>{}):Promise.resolve({data:rows,error:options.denied?{message:'Permission denied'}:null}).then(yes,no);return query;}};
 const f=fixture({moduleOverrides:{'@/lib/supabase/client':{supabase:client},'@/domain/seller-operation/journeyPeriod':{businessDateKey:value=>value===undefined?'2026-12-14':realBusinessDateKey(value)}},browserEnvironment:options.fastTimer?{setTimeout:(fn,ms)=>{assert.equal(ms,3000);return setTimeout(fn,0)}}:{}});
 return {format:f.load('@/features/routes/routeScheduleError').routeScheduleErrorMessage,reads,queryCount:()=>queryCount,client,f};
}
(async()=>{
 let f=setup();
 assert.equal(await f.format(blocked,'route',date,[stores[0]]),'Six Dolores Otero tiene actividad hoy o una visita en curso. Revisa su cierre antes de reprogramar.');
 assert.equal(f.queryCount(),0,'One selected store needs no extra request');
 f=setup([{store_id:'a',status:'en_curso',arrival_at:'2020-01-01T00:00:00Z'},{store_id:'b',status:'en_curso'},{store_id:'not-selected',status:'en_curso'}]);
 let text=await f.format(blocked,'route',date,stores);
 assert(text.includes(stores[0].name)&&text.includes(stores[1].name));assert(!text.includes(stores[2].name));
 assert(f.reads.some(([op,key,value])=>op==='eq'&&key==='route_id'&&value==='route'));
 assert(f.reads.some(([op,key,value])=>op==='is'&&key==='deleted_at'&&value===null));
 assert.deepEqual(Array.from(f.reads.find(([op,key])=>op==='in'&&key==='store_id')[2]),stores.map(s=>s.id));
 f=setup([{store_id:'a',status:'en_curso'},{store_id:'b',status:'en_curso'}]);
 text=await f.format(blocked,'route',date,[stores[0],{...stores[1],currentDate:date}]);assert(text.includes(stores[0].name));assert(!text.includes(stores[1].name));assert.equal(f.queryCount(),0,'Unchanged selected dates cannot be named as blockers');
 f=setup();assert.equal(await f.format({code:'PT409',message:'La programacion cambio. Actualiza antes de confirmar.'},'route',date,stores),'La programacion cambio. Actualiza antes de confirmar.');assert.equal(f.queryCount(),0);
 f=setup([],{denied:true});text=await f.format(blocked,'route',date,stores);assert(text.includes('No se pudo identificar'));assert(text.includes(stores[0].name)&&text.includes(stores[1].name));assert(!text.includes('Permission denied'));
 f=setup([],{hang:true,fastTimer:true});text=await f.format(blocked,'route',date,stores);assert(text.includes('No se pudo identificar'),'A hanging diagnostic must return a clear fallback');
 f=setup([{store_id:'a',status:'closed',arrival_at:'2026-12-14T05:59:59Z'},{store_id:'b',status:'completed',arrival_at:'2026-12-14T06:00:00Z'},{store_id:'c',status:'cerrada',arrival_at:'2026-01-01T06:00:00Z',created_at:'2026-12-14T12:00:00Z'}]);
 text=await f.format(blocked,'route',date,stores);assert(text.includes(stores[1].name));assert(!text.includes(stores[0].name)&&!text.includes(stores[2].name),'Respect Mexico midnight and arrival precedence');
 f=setup([{store_id:'a',status:'cerrada',arrival_at:null,created_at:'2026-12-14T06:00:00Z'},{store_id:'b',status:'cancelada',created_at:'2026-12-14T12:00:00Z'},{store_id:'c',status:'en_curso',created_at:'2020-01-01T00:00:00Z'}]);
 text=await f.format(blocked,'route',date,stores);assert(text.includes(stores[0].name)&&text.includes(stores[2].name));assert(!text.includes(stores[1].name));
 f=setup(Array.from({length:1000},()=>({store_id:'a',status:'en_curso'})));text=await f.format(blocked,'route',date,stores);assert(text.includes('No se pudo identificar'),'Never claim a truncated list is complete');
 f=setup();assert.equal(await f.format({...blocked,code:'42501'},'route',date,stores),message);assert.equal(f.queryCount(),0,'Do not rewrite permission errors');
 const pageSource=fs.readFileSync('src/pages/RoutesPage.tsx','utf8');
 const sourceFile=ts.createSourceFile('RoutesPage.tsx',pageSource,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 let handler;function find(node){if(ts.isFunctionDeclaration(node)&&node.name?.text==='confirmSchedule')handler=node;ts.forEachChild(node,find);}find(sourceFile);assert(handler);
 const handlerCode=ts.transpileModule('export '+handler.getText(sourceFile),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 for(const ids of [['a'],['a','b','c']]){
  const env=setup([{store_id:'a',status:'en_curso'},{store_id:'b',status:'en_curso'}]),errors=[],busy=[],rpcCalls=[],module={exports:{}},lock={current:false};let closed=0,reloaded=0;
  vm.runInNewContext(handlerCode,{exports:module.exports,schedule:{routeId:'route',adding:false},scheduleLock:lock,canManageCalendar:true,navigator:{onLine:true},getSyncIdentity:()=>({userId:'fake-admin'}),assertSyncIdentity:()=>{},setScheduleBusy:value=>busy.push(value),setScheduleError:value=>errors.push(value),supabase:{rpc:async(name,payload)=>{rpcCalls.push({name,payload});return{error:blocked}}},routeScheduleErrorMessage:env.format,routeStores:stores.map(store=>({route_id:'route',store_id:store.id,visit_cycle_start_date:store.currentDate})),stores,setSelectedStoresByRoute:()=>{throw Error('Must not apply successful state on failure')},setSchedule:()=>closed++,setMessage:()=>{throw Error('Must not claim success')},loadRouteStores:async()=>reloaded++,Error});
  await module.exports.confirmSchedule(date,ids);
  assert(errors.at(-1).includes(stores[0].name));assert.equal(errors.at(-1).includes(stores[1].name),ids.length>1);assert(!errors.at(-1).includes(stores[2].name));
  assert.equal(rpcCalls.length,1,'No retry or extra scheduling writes');assert.equal(rpcCalls[0].name,'schedule_route_visits');assert.deepEqual(Array.from(rpcCalls[0].payload.p_stores,x=>({store_id:x.store_id,expected_date:x.expected_date})),stores.filter(store=>ids.includes(store.id)).map(store=>({store_id:store.id,expected_date:store.currentDate})));
  assert.equal(closed,0);assert.equal(reloaded,0);assert.equal(lock.current,false);assert.equal(busy.at(-1),false);
 }
 console.log('PASS schedule error names: single and multiple blockers, unchanged dates, unrelated conflicts, scoped read, permission failure and bounded fallback');
})().catch(e=>{console.error(e);process.exitCode=1});
