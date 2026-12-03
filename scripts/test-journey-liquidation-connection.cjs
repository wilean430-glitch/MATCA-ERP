require('fake-indexeddb/auto');
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {makeDb}=require('./test-sync-durability.cjs'),{fixture}=require('./test-sync-recovery.cjs');
async function run(){
 const db=makeDb();await db.delete();await db.open();
 try{
  let reply,requests=0,offlineReply=false;
  const f=fixture({realDb:db,moduleOverrides:{
   '@/lib/offline/syncProcessor':{processSyncQueue:async()=>({started:false})},
   '@/lib/supabase/client':{supabase:{rpc(name){if(['read_recovered_journeys','read_historical_liquidations'].includes(name))return{abortSignal:async()=>({data:[],error:null})};assert.equal(name,'preview_route_liquidation');requests++;return {abortSignal:async()=>offlineReply?{data:null,error:{code:'PGRST202'}}:{data:structuredClone(reply),error:null}};}}},
  }});
  const seller=f.control.userId,op=randomUUID(),route=randomUUID(),journey=randomUUID(),execution=randomUUID(),product=randomUUID(),visit=randomUUID(),store=randomUUID(),sale=randomUUID(),load=randomUUID(),recarga=randomUUID();
  const now=Date.now(),at=minutes=>new Date(now+minutes*60000).toISOString(),start=at(-120),arrival=at(-20),scope='team:1;planning:1';
  const put=(table,row)=>db[table].put({...row,local_id:row.id,remote_id:row.id,sync_status:'synced'});
  await put('sellerJourneys',{id:journey,seller_id:seller,operator_id:op,route_id:route,status:'active',started_at:start});
  const exec={id:execution,seller_id:seller,operator_id:op,route_id:route,status:'active',started_at:start,seller_load_id:load};await put('routeExecutions',exec);
  await put('products',{id:product,name:'Papa natural',owner_operator_id:op,sale_price:14});
  await put('stores',{id:store,name:'Tienda prueba',owner_operator_id:op});
  await put('visits',{id:visit,seller_id:seller,operator_id:op,store_id:store,route_id:route,status:'en_curso',domain_state:'EN_PRIMER_INTENTO',arrival_at:arrival});
  await put('sales',{id:sale,seller_id:seller,seller_operator_id:op,visit_id:visit,store_id:store,status:'capturada',sale_type:'contado',subtotal:28,discount_total:0,total:28,sold_at:arrival,seller_flow_remission_printed_at:arrival,seller_flow_receipt_printed_at:arrival});
  await put('saleItems',{id:randomUUID(),sale_id:sale,product_id:product,quantity:2,unit_price:14,discount_amount:0,subtotal:28});
  await put('payments',{id:randomUUID(),seller_id:seller,visit_id:visit,store_id:store,status:'capturado',amount:28,paid_at:arrival,seller_payment_method:'EFECTIVO'});
  await db.inventory.put({local_id:randomUUID(),seller_id:seller,product_id:product,quantity:13});
  const loads=[{id:load,seller_id:seller,operator_id:op,status:'recibida_conforme',received_at:at(-1440)},{id:recarga,seller_id:seller,operator_id:op,status:'recibida_conforme',received_at:at(-30)}];
  const items=loads.map((l,i)=>({id:randomUUID(),seller_load_id:l.id,product_id:product,received_quantity:i?5:10}));
  for(const row of loads)await put('routeLoads',row);for(const row of items)await put('routeLoadItems',row);
  const movement={id:randomUUID(),seller_id:seller,visit_id:visit,product_id:product,quantity:-2,reason:'SALIDA_VENTA_VENDEDOR',created_at:arrival};
  const sourceRows={products:await db.products.toArray(),seller_loads:loads,seller_load_items:items,movements:[movement]};
  await db.syncPullState.put({key:'latest',userId:seller,scope,lastSuccessAt:at(0)});
  for(const [table,rows]of Object.entries(sourceRows))for(const row of rows)await db.syncSourceRows.put({key:table+row.id,userId:seller,scope,table,recordId:row.id,hash:'test',row,available:true});
  const service=f.load('@/domain/routes/routeClosure');
  const draft={execution:exec,assignment:null,stops:[],visits:[],progress:{totalStores:1,completedStores:1,pendingStores:0},startedAt:start,now:at(0),workedMinutes:120,sales:{count:999,totalSold:999,totalCollected:999,piecesSold:999},changes:{delivered:[],received:[]},inventory:[{productId:product,quantity:999}]};
  console.log('Checking open-visit guard');
  await assert.rejects(service.finalizeSellerRoute(draft,'prueba',journey),e=>e.code==='JOURNEY_OPEN_VISIT');
  assert.equal(await db.routeClosures.count(),0);
  await db.visits.update(visit,{status:'cerrada',domain_state:'FINALIZADA',final_outcome:'VENTA_REALIZADA',departure_at:at(-19)});
  console.log('Checking atomic finish');
  const closed=await service.finalizeSellerRoute(draft,'prueba',journey);
  assert.equal(closed.total_sold,28,'final totals use the atomic manifest, not the old visible draft');assert.equal(closed.sales_count,1);assert.equal(closed.pieces_sold,2);
  assert.equal((await db.routeClosureItems.toArray())[0].expected_quantity,13,'fresh stock replaces stale draft stock');
  assert.equal((await db.sellerJourneys.get(journey)).status,'completed');assert.equal(await db.routeReceptions.count(),0,'finishing work never claims delivery');
  const queue=await db.syncQueue.count();assert.equal((await service.finalizeSellerRoute(draft,'repeat')).id,closed.id);assert.equal(await db.syncQueue.count(),queue);
  const manifest=closed.sync_manifest;
  reply={contract:'liquidation-preview-v1',closureId:closed.id,journeyId:journey,sellerId:seller,operatorId:op,version:at(1),startedAt:start,finishedAt:closed.closed_at,ready:true,alreadyConfirmed:false,issues:[],manifest,expectedStock:[{productId:product,quantity:13}],cashExpected:28};
  const readiness=f.load('@/domain/routes/liquidationPreflight');
  console.log('Checking read-only server preview');
  const good=await readiness.readLiquidationReadiness(closed);
  readiness.assertLiquidationReadiness(good,closed,reply.expectedStock,28);
  assert.throws(()=>readiness.assertLiquidationReadiness({...good,cashExpected:14},closed,reply.expectedStock,28),/dinero esperado/);
  assert.throws(()=>readiness.assertLiquidationReadiness({...good,expectedStock:[{productId:product,quantity:12}]},closed,reply.expectedStock,28),/conteo esperado/);
  assert.throws(()=>readiness.assertLiquidationReadiness({...good,manifest:{...manifest,payments:[]}},closed,reply.expectedStock,28),/lista original/);
  assert.throws(()=>readiness.assertLiquidationReadiness({...good,ready:false,issues:[{code:'RETURN_RANGE_REVIEW',message:'Esta mercancía ya se recibió en un cierre posterior. Revisa el historial.'}]},closed,reply.expectedStock,28),/ya se recibió/);
  reply.sellerId=randomUUID();await assert.rejects(readiness.readLiquidationReadiness(closed),/no corresponde/);reply.sellerId=seller;
  offlineReply=true;await assert.rejects(readiness.readLiquidationReadiness(closed),/Falta habilitar/);offlineReply=false;
  const input={closureId:closed.id,supervisorId:seller,supervisorName:'Prueba',receivedCash:28};
  const receipt={route_closure_id:closed.id,supervisor_id:seller,supervisor_roles:['Administrador'],cash_expected:28,cash_received:28,notes:'',items:[{product_id:product,expected_quantity:13,received_quantity:13}]};
  reply.ready=false;reply.issues=[{code:'RETURN_RANGE_REVIEW',message:'Revisa una devolución anterior.'}];
  const relatedId=randomUUID();reply.relatedLiquidations=[{closureId:relatedId,journeyId:null,sellerId:seller,operatorId:op,routeName:'Ruta anterior',
    startedAt:at(-1440),finishedAt:at(-1300),receivedAt:at(-60),confirmed:true,reason:'RETURN_RANGE_REVIEW',cashExpected:28,cashReceived:28,
    products:[{productId:product,productName:'Papa natural',expectedQuantity:13,receivedQuantity:13}]}];
  const beforeRead=JSON.stringify(await db.syncQueue.toArray());
  const comparisonDetail=await f.load('@/pages/routeReceptionData').getRouteReceptionDetail(closed.id,true,true);
  const comparisonIssue=comparisonDetail.blockingIssues.find(issue=>issue.relatedLiquidations?.length);
  assert.equal(comparisonIssue.relatedLiquidations[0].closureId,relatedId);assert.equal(comparisonIssue.comparisonSource.cashExpected,28);
  assert.equal(comparisonIssue.comparisonSource.products[0].expectedQuantity,13);assert.equal(JSON.stringify(await db.syncQueue.toArray()),beforeRead,'comparison data reads cannot queue a receipt or inventory write');
  reply.relatedLiquidations=[];
  reply.ready=false;reply.issues=[{code:'MISSING',message:'Falta un cobro en la oficina.'}];await assert.rejects(service.closeDailyClosure(input,receipt),/Falta un cobro/);assert.equal(await db.routeReceptions.count(),0);
  reply.ready=true;reply.issues=[];
  const inventoryBefore=JSON.stringify(await db.inventory.toArray());
  console.log('Checking single saved reception');
  const result=await service.closeDailyClosure(input,receipt);assert.equal(result.status,'closed');assert.equal(result.syncStatus,'pending');
  assert.equal(await db.routeReceptions.count(),1);assert.equal(JSON.stringify(await db.inventory.toArray()),inventoryBefore,'pending server confirmation never clears real vehicle stock');
  const saved=await db.routeClosures.get(closed.id);assert.equal(saved.daily_closure_snapshot.inventoryContract,'physical-count-v3');assert.equal(saved.server_updated_at,reply.version);
  await service.closeDailyClosure(input,receipt);assert.equal(await db.routeReceptions.count(),1,'repeat submission is not another delivery');
  const ledger=f.load('@/domain/routes/liquidationLedger');
  const calculation=ledger.journeyLiquidationLedger(closed,new Set([visit]),sourceRows);assert.equal(calculation.expected[0].quantity,13,'two deliveries without balance adjustments are included');
  const later={id:randomUUID(),seller_id:seller,operator_id:op,received_at:at(60)};
  const laterTables={...sourceRows,seller_loads:[...loads,later],seller_load_items:[...items,{seller_load_id:later.id,product_id:product,received_quantity:20}]};
  assert.equal(ledger.journeyLiquidationLedger(closed,new Set([visit]),laterTables).expected[0].quantity,13,'tomorrow stock cannot change yesterday');
  const secondJourney=randomUUID(),secondExecution=randomUUID(),secondStart=at(-2);
  await put('sellerJourneys',{id:secondJourney,seller_id:seller,operator_id:op,route_id:route,status:'active',started_at:secondStart});
  const secondExec={...exec,id:secondExecution,started_at:secondStart};await put('routeExecutions',secondExec);
  const failItem=()=>{throw new Error('Interrupted physical snapshot');};db.routeClosureItems.hook('creating',failItem);
  await assert.rejects(service.finalizeSellerRoute({...draft,execution:secondExec},'fallo controlado',secondJourney),/Interrupted physical snapshot/);
  db.routeClosureItems.hook('creating').unsubscribe(failItem);
  assert.equal((await db.sellerJourneys.get(secondJourney)).status,'active');assert.equal((await db.routeExecutions.get(secondExecution)).status,'active');
  assert.equal(await db.routeClosures.count(),1,'partial snapshot failure cannot leave a finished journey without a closure');
  assert.equal(JSON.stringify(await db.inventory.toArray()),inventoryBefore);
  console.log('PASS: atomic finish; stale draft ignored; recargas included; full readonly preflight; foreign identity/missing server/cash/stock/manifest blocked; single receipt; pending confirmation preserves vehicle; later loads protected. Requests='+requests);
 }finally{await db.delete();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
