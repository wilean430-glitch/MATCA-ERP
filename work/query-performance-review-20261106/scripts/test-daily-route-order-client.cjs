require('fake-indexeddb/auto');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {fixture}=require('./test-sync-recovery.cjs');
const {makeDb}=require('./test-sync-durability.cjs');
async function run(){
  const db=makeDb();await db.delete();await db.open();
  let remote=null,lostAck=false,denied=false,reads=0;const writes=[];
  const network={onLine:true};let pendingRead=null;
  const client={from(table){assert.equal(table,'route_daily_orders');let operation='select',payload;const filters=[];
    const query={select:()=>query,eq:(field,value)=>{filters.push(row=>row?.[field]===value);return query;},maybeSingle:()=>query,single:()=>query,
      insert:value=>{operation='insert';payload=value;return query;},update:value=>{operation='update';payload=value;return query;},
      then(resolve,reject){return Promise.resolve().then(async()=>{
        if(operation==='select'){reads++;if(pendingRead)await pendingRead;return {data:remote&&filters.every(test=>test(remote))?structuredClone(remote):null,error:null};}
        if(denied)return {data:null,error:{code:'42501',message:'Denied'}};
        if(remote && payload.enabled===remote.enabled && JSON.stringify(payload.stop_ids)===JSON.stringify(remote.stop_ids)) return {data:structuredClone(remote),error:null};
        const revision=(remote?.revision??0)+1;
        remote={...payload,revision,created_by:'admin',updated_by:'admin',updated_at:new Date().toISOString()};writes.push(structuredClone(payload));
        if(lostAck){lostAck=false;return {data:null,error:{message:'Network timeout'}};}
        return {data:structuredClone(remote),error:null};
      }).then(resolve,reject);}};return query;}};
  try{
    const f=fixture({realDb:db,browserEnvironment:{navigator:network},moduleOverrides:{'@/lib/supabase/client':{supabase:client}}});
    const service=f.load('@/features/routes/dailyRouteOrders');const model=f.load('@/features/routes/dailyRouteOrderModel');
    const identity=f.load('@/lib/offline/syncIdentity');const date=f.load('@/domain/seller-operation/journeyPeriod').businessDateKey();
    const ids=[randomUUID(),randomUUID(),randomUUID(),randomUUID()],route=randomUUID(),seller=randomUUID(),op=randomUUID();
    const stops=[{id:ids[0],number:1,name:'Far',position:[0,2]}, {id:ids[1],number:2,name:'No GPS',position:null},
      {id:ids[2],number:3,name:'Near',position:[0,1]}, {id:ids[3],number:4,name:'Other week',position:[0,0],dueToday:false}];
    const before=JSON.stringify(stops);const proposal=model.proposeNearbyOrder(stops,[0,0]);
    assert.deepEqual(Array.from(proposal,stop=>stop.id),[ids[2],ids[0],ids[1],ids[3]]);
    assert.equal(JSON.stringify(stops),before);assert.throws(()=>model.proposeNearbyOrder(stops,[NaN,0]));
    const input={routeId:route,sellerId:seller,operatorId:op,date,ids:proposal.map(stop=>stop.id),enabled:true,revision:0};
    const acknowledged=await service.saveDailyRouteOrder(input);assert.equal(acknowledged.revision,1);assert.equal(writes.length,1);
    assert.deepEqual(Object.keys(writes[0]).sort(),['enabled','expected_revision','operator_id','route_id','seller_id','stop_ids','work_date']);
    const unchanged=await service.saveDailyRouteOrder({...input,revision:1});
    assert.equal(unchanged.revision,1);assert.equal(writes.length,1,'identical confirmation accepts the unchanged server revision');
    const operational=stops.filter(stop=>stop.dueToday!==false).map(stop=>({id:stop.id,sequence:stop.number}));
    assert.deepEqual(Array.from(await service.effectiveDailyRouteStops(route,operational,date,true,seller),stop=>stop.id),[ids[2],ids[0],ids[1]]);
    assert.equal(operational[0].sequence,1,'temporary display order never overwrites fixed sequence');
    const readerCalls=reads;db.close();await db.open();network.onLine=false;
    const offline=await service.readDailyRouteOrder(route,seller,date);assert.equal(offline.revision,1);assert.equal(reads,readerCalls);
    assert.equal(await service.readDailyRouteOrder(route,seller,'2099-01-01'),null,'a later date cannot reuse yesterday cache');
    await assert.rejects(service.saveDailyRouteOrder(input),/conexion/);assert.equal(writes.length,1);
    identity.setSyncIdentity(randomUUID());assert.equal(await service.readDailyRouteOrder(route,seller,date,false),null,'other account cannot reuse shared IndexedDB plan');
    identity.setSyncIdentity(f.control.userId);network.onLine=true;lostAck=true;
    const replay=await service.saveDailyRouteOrder({...input,ids:ids,revision:1});assert.equal(replay.revision,2);assert.equal(writes.length,2,'lost acknowledgement is checked by read, not another POST');
    denied=true;await assert.rejects(service.saveDailyRouteOrder({...input,revision:2}),/Denied/);assert.equal(writes.length,2);denied=false;
    const fixed=await service.saveDailyRouteOrder({...input,ids,revision:2,enabled:false});assert.equal(fixed.enabled,false);
    assert.equal((await service.effectiveDailyRouteStops(route,operational,date,true,seller))[0].id,ids[0]);
    const json=JSON.stringify(await db.syncMetadata.toArray());assert.ok(!/latitude|longitude|accuracy|position/.test(json));
    assert.equal(await db.syncQueue.count(),0,'ordering never enqueues financial or fixed-route writes');
    assert.equal(await db.routeStops.count(),0,'ordering uses its own derived cache, not fixed route stops');
    const yesterday=new Date(Date.parse(date+'T12:00:00Z')-86400000).toISOString().slice(0,10);
    const currentRemote=remote;remote={...remote,work_date:yesterday,enabled:true,stop_ids:input.ids};
    await service.readDailyRouteOrder(route,seller,yesterday,true);remote=currentRemote;network.onLine=false;
    const journeyId=randomUUID();await db.sellerJourneys.put({id:journeyId,local_id:journeyId,seller_id:seller,route_id:route,status:'active',started_at:yesterday+'T12:00:00Z'});
    assert.equal((await service.effectiveDailyRouteStops(route,operational,date,false,seller))[0].id,ids[2],'overnight active journey retains its confirmed departure-day order');
    await db.sellerJourneys.update(journeyId,{status:'completed'});
    assert.equal((await service.effectiveDailyRouteStops(route,operational,date,false,seller))[0].id,ids[0],'completed prior-day journey cannot carry yesterday order into today');
    network.onLine=true;
    let release;pendingRead=new Promise(resolve=>{release=resolve;});
    const stale=service.readDailyRouteOrder(route,seller,date,true);await new Promise(resolve=>setImmediate(resolve));identity.setSyncIdentity(randomUUID());release();
    await assert.rejects(stale,error=>error.code==='SYNC_SESSION_CHANGED');
    console.log('PASS: nearest proposal, week/no-GPS handling, day/account-scoped durable cache, fixed-order preservation, offline handling, lost-ACK read recovery, permission denial and account-switch rejection.');
  }finally{await db.delete();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
