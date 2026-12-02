const assert=require('node:assert/strict'),{fixture}=require('./test-sync-recovery.cjs');
async function run(){
 const network={onLine:true};let actor,posted,pending;
 const client={auth:{getSession:async()=>({data:{session:{access_token:'qa-token',user:{id:actor}}},error:null})}};
 const overrides={'@/lib/supabase/client':{supabase:client}};
 const f=fixture({browserEnvironment:{navigator:network,AbortController,fetch:async(url,options)=>{posted={url,options};if(pending)await pending;return {ok:true,json:async()=>dto};}},moduleOverrides:overrides});
 actor=f.control.userId;const identity=f.load('@/lib/offline/syncIdentity');
 overrides['./roadRouteModel']=f.load('@/features/routes/roadRouteModel');
 const api=f.load('@/features/routes/roadRouteApi'),model=f.load('@/features/routes/roadRouteModel');
 const scope={mode:'prospector',routeId:'r',sellerId:actor,operatorId:'o',workDate:'2026-10-27'},stops=[{storeId:'a',position:[20.9,-89.6]}];
 const dto={...scope,protocol:1,provider:'openrouteservice',computedAt:'2026-10-27T18:00:00Z',storeIds:['a'],positions:{a:[20.9,-89.6]},skippedStoreIds:[],missingStoreIds:[],meters:100,seconds:60,segments:[{fromStoreId:null,toStoreId:'a',kind:'route',positions:[[20.91,-89.61],[20.9,-89.6]],meters:100,seconds:60}]};
 assert.ok(model.validRoadRoute(dto,scope,stops));
 for(const changed of [{...dto,segments:[null]},{...dto,provider:'fake'},{...dto,workDate:'2026-10-26'},{...dto,meters:NaN},{...dto,storeIds:['other']},{...dto,positions:{a:[20.8,-89.6]}}])assert.equal(model.validRoadRoute(changed,scope,stops),false);
 const privateBefore=JSON.stringify(dto),shared=model.shareRoadRoute(dto);assert.equal(shared.segments.length,0);assert.equal(shared.meters,0);assert.equal(JSON.stringify(dto),privateBefore);
 await api.cacheRoadRoute(scope,dto);assert.ok(await api.readCachedRoadRoute(scope,stops));network.onLine=false;assert.ok(await api.readCachedRoadRoute(scope,stops));await assert.rejects(api.requestRoadRoute(scope,stops,[20.91,-89.61]),/conexion/);
 assert.equal(await api.readCachedRoadRoute({...scope,workDate:'2026-10-28'},stops),null);identity.setSyncIdentity('other');assert.equal(await api.readCachedRoadRoute(scope,stops),null);identity.setSyncIdentity(actor);network.onLine=true;
 assert.ok(await api.requestRoadRoute(scope,stops,[20.91,-89.61]));assert.equal(posted.url,'/api/road-route');assert.equal(posted.options.headers.Authorization,'Bearer qa-token');assert.ok(!JSON.parse(posted.options.body).positions,'canonical GPS comes from server');
 let release;pending=new Promise(r=>release=r);const late=api.requestRoadRoute(scope,stops,[20.91,-89.61]);await new Promise(r=>setTimeout(r,5));identity.setSyncIdentity('other');release();await assert.rejects(late);
 assert.equal((await f.db.syncQueue.toArray()).length,0);console.log('PASS: street DTO validation/corrupt cache, server-only canonical coordinates, private GPS origin stripped from monitoring, offline/daily/account scoped cache, authenticated request and account-switch rejection, zero outbox records.');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
