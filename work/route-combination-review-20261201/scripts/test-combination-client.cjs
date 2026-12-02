const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict'),ts=require('typescript');
const root=process.cwd(),metadata=new Map(),storage=new Map();let identity={userId:'admin',generation:1},online=true,rpc;
const navigator={get onLine(){return online}},localStorage={get length(){return storage.size},key(i){return [...storage.keys()][i]},getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
const table={get:async k=>metadata.get(k),put:async r=>metadata.set(r.key,r),delete:async k=>metadata.delete(k),toArray:async()=>[...metadata.values()]};
const mocks={
 '@/lib/supabase/client':{supabase:{rpc:(...a)=>rpc(...a)}},
 '@/lib/offline/db':{offlineDb:{syncMetadata:table,transaction:async(...a)=>a.at(-1)(),sellerJourneys:{where:()=>({equals:()=>({toArray:async()=>[]})})}}},
 '@/lib/offline/syncIdentity':{getSyncIdentity:()=>({...identity}),assertSyncIdentity:i=>{if(i.userId!==identity.userId||i.generation!==identity.generation)throw Error('account changed')}},
 '@/lib/offline/remoteCache':{cacheRemoteRows:async()=>{}},
 '@/lib/offline/localReadDeadline':{withLocalReadDeadline:p=>p},
};
const modules=new Map();function load(name,from=path.join(root,'src/entry.ts')){if(mocks[name])return mocks[name];let f=name.startsWith('@/')?path.join(root,'src',name.slice(2)):name.startsWith('.')?path.resolve(path.dirname(from),name):null;if(!f)return require(name);if(!path.extname(f))f+='.ts';if(modules.has(f))return modules.get(f).exports;const m={exports:{}};modules.set(f,m);const code=ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;vm.runInNewContext('(function(require,module,exports){'+code+'\n})',{navigator,localStorage,crypto:require('node:crypto').webcrypto,Date,console,setTimeout,clearTimeout})(n=>load(n,f),m,m.exports);return m.exports}
(async()=>{
const api=load('@/features/routes/combinations/api'),model=load('@/features/routes/combinations/model'),monitor=load('@/features/monitoring/operationalMonitor');
const date=load('@/domain/seller-operation/journeyPeriod').businessDateKey();
const stop=(id,done=false)=>({id:'stop:'+id,store_id:id,route_id:'route1',sequence:1,is_active:true,combination_completed:done,combination_sources:[{route_id:'route1',source_date:date,kind:'route'}],stores:{id,name:id,owner_operator_id:'op',operative_status:'activa',store_locations:[{latitude:20.95,longitude:-89.65,is_primary:true}]}});
const plan={id:'plan1',seller_id:'seller',operator_id:'op',work_date:date,primary_route_id:'route1',name:'Lunes + Martes',sources:[{route_id:'route1',source_date:date}],stops:[stop('one',true),stop('two')],status:'confirmed',revision:1,reason:'Lluvia',created_at:new Date().toISOString()};
rpc=async()=>({data:{actor_id:'admin',plan},error:null});assert.equal((await api.readCombinationDay('seller',date)).id,plan.id);
online=false;assert.equal((await api.readCombinationDay('seller',date)).id,plan.id);assert.equal(await api.readCombinationDay('seller','2000-01-01'),null);
identity={userId:'other',generation:2};assert.equal(await api.readCombinationDay('seller',date),null,'other account has no cached plan');identity={userId:'admin',generation:3};online=true;
let resolve;rpc=()=>new Promise(r=>resolve=r);const delayed=api.readCombinationDay('seller',date);const cancelled={...plan,status:'cancelled',revision:2};rpc=async(name,args)=>({data:{id:args.p_id,actor_id:'admin',ok:true,plan:cancelled},error:null});await api.combinationCommand({action:'cancel',plan_id:plan.id,revision:1});resolve({data:{actor_id:'admin',plan},error:null});assert.equal(await delayed,null,'late read cannot restore cancelled plan');
let ids=[];rpc=async(name,args)=>{ids.push(args.p_id);if(ids.length===1)return {error:{code:'NETWORK',message:'response lost'}};return {data:{id:args.p_id,actor_id:'admin',ok:true,plan:{...plan,revision:3}},error:null}};const command={action:'confirm',seller_id:'seller'};await assert.rejects(api.combinationCommand(command));await api.combinationCommand(command);assert.equal(ids[0],ids[1],'retry uses stable UUID');
rpc=async()=>({error:{code:'42501',message:'membership removed'}});await assert.rejects(api.readCombinationDay('seller',date));online=false;assert.equal(await api.readCombinationDay('seller',date),null,'permission revocation removes cached plan');online=true;
const snapshot={protocol:1,complete:true,userId:'admin',snapshotAt:new Date().toISOString(),workers:[{id:'seller',name:'Cicero',roles:['Prospector']}],devices:[],routePlanningProtocol:1,rows:[],combinations:[plan]};
const projection=monitor.projectWorker(snapshot,'seller');assert.equal(projection.routes.length,1);assert.equal(projection.routes[0].stops.length,2);assert.equal(projection.routes[0].completed,1);assert.equal(projection.routes[0].mapStops.length,2);assert.equal(monitor.projectWorker(snapshot,'other').routes.length,0);
assert.equal(model.combinationProgressStops(plan).map(s=>s.sequence).join(','),'1,2');
console.log('PASS client: exact-date offline cache, account isolation, permission invalidation, late-response cancellation, stable request retry, Monitoreo combined list/map/progress, consecutive numbers.');
})().catch(e=>{console.error(e);process.exitCode=1});
