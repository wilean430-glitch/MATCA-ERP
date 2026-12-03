require('fake-indexeddb/auto');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {makeDb}=require('./test-sync-durability.cjs');
const {fixture}=require('./test-sync-recovery.cjs');
async function run(){
 const db=makeDb();await db.delete();await db.open();
 try{
  const f=fixture({realDb:db,online:false,browserEnvironment:{Promise},moduleOverrides:{'@/domain/routes/routeClosure':{
   getSellerRouteClosureDraft:async()=>null,finalizeSellerRoute:()=>{throw Error('unexpected fixed route');}}}});
  const close=f.load('@/domain/routes/finishJourneyWithClosure').finishJourneyWithClosure;
  const seller=f.control.userId,operator=randomUUID(),journey=randomUUID(),visit=randomUUID(),store=randomUUID(),product=randomUUID(),sale=randomUUID();
  const started=new Date(Date.now()-3600000).toISOString(),at=new Date(Date.now()-1800000).toISOString();
  const put=(table,row)=>db[table].put({local_id:row.id,sync_status:'synced',...row});
  await put('sellerJourneys',{id:journey,seller_id:seller,operator_id:operator,route_id:null,status:'active',started_at:started});
  await put('products',{id:product,name:'Papa natural',owner_operator_id:operator});
  await put('inventory',{id:randomUUID(),seller_id:seller,product_id:product,quantity:5});
  await put('visits',{id:visit,store_id:store,seller_id:seller,operator_id:operator,status:'en_curso',domain_state:'EN_PRIMER_INTENTO',arrival_at:at});
  await assert.rejects(close(seller,journey,operator),/termina la visita/);
  assert.equal(await db.routeClosures.count(),0);
  await db.visits.update(visit,{status:'cerrada',domain_state:'FINALIZADA',final_outcome:'VENTA_REALIZADA',departure_at:at});
  await put('sales',{id:sale,seller_id:seller,seller_operator_id:operator,visit_id:visit,store_id:store,total:28,subtotal:28,sold_at:at,status:'cobrada'});
  await put('saleItems',{id:randomUUID(),sale_id:sale,product_id:product,quantity:2,unit_price:14,subtotal:28});
  await put('payments',{id:randomUUID(),seller_id:seller,visit_id:visit,store_id:store,amount:28,paid_at:at,status:'registrado',seller_payment_method:'EFECTIVO'});
  // A different operator's old load must never be attached to this closure.
  await put('routeLoads',{id:randomUUID(),seller_id:seller,operator_id:randomUUID(),status:'recibida'});
  const stock=(await db.inventory.toArray())[0];await db.inventory.delete(stock.local_id);
  await assert.rejects(close(seller,journey,operator),/no se asumió que quedaban cero/);
  assert.equal((await db.sellerJourneys.get(journey)).status,'active');await db.inventory.put(stock);
  const evidence=JSON.stringify(await Promise.all(['sales','payments','inventory'].map(t=>db[t].toArray())));
  const fail=()=>{throw Error('outbox fault');};db.syncQueue.hook('creating',fail);
  await assert.rejects(close(seller,journey,operator),/outbox fault/);
  assert.equal((await db.sellerJourneys.get(journey)).status,'active');assert.equal(await db.routeClosures.count(),0);assert.equal(await db.routeClosureItems.count(),0);
  db.syncQueue.hook('creating').unsubscribe(fail);
  const results=await Promise.all([close(seller,journey,operator),close(seller,journey,operator)]);
  assert.equal(results[0].id,results[1].id);assert.equal(await db.routeClosures.count(),1);
  const c=results[0];assert.equal(c.route_id,null);assert.equal(c.route_execution_id,null);assert.equal(c.seller_load_id,null);
  assert.equal(c.total_sold,28);assert.equal(c.total_collected,28);assert.equal(c.pieces_sold,2);
  assert.equal(c.closed_at,(await db.sellerJourneys.get(journey)).finished_at);assert.equal(c.sync_manifest.finishedAt,new Date(c.closed_at).toISOString());
  assert.equal((await db.routeClosureItems.toArray())[0].expected_quantity,5);
  assert.equal(await db.routeExecutions.count(),0);assert.equal(await db.routeReceptions.count(),0);
  const officeOverrides={};const view=fixture({realDb:db,online:false,browserEnvironment:{Promise},moduleOverrides:officeOverrides});
  const actualPreflight=view.load('@/domain/routes/liquidationPreflight');
  officeOverrides['@/domain/routes/liquidationPreflight']=require('./liquidation-office-fixture.cjs').officeFixture({...view,load:()=>actualPreflight},()=>view.load('@/domain/routes/routeClosure'));
  const candidates=await view.load('@/domain/routes/routeClosure').getDailyClosureCandidatesForSupervisor(c.id,true);
  assert.equal(candidates.length,1);assert.equal(candidates[0].routeLabel,'Recorrido extra · Sin ruta fija');
  assert.equal(candidates[0].money.expectedCash,28);assert.equal(candidates[0].merchandise.expectedFinalStock[0].quantity,5);
  assert.equal(candidates[0].merchandise.loadDelivered.length,0,'no invented opening load');
  db.close();await db.open();assert.equal((await close(seller,journey,operator)).id,c.id);
  assert.equal(JSON.stringify(await Promise.all(['sales','payments','inventory'].map(t=>db[t].toArray()))),evidence);
  // Model a received server copy before another account confirms the receipt.
  await db.syncQueue.toCollection().modify({status:'synced'});
  const actor=view.control.userId;
  const receive={route_closure_id:c.id,supervisor_id:actor,supervisor_roles:['Administrador'],operator_id:operator,
   cash_expected:28,cash_received:28,notes:'QA only',items:[{product_id:product,expected_quantity:5,received_quantity:5}]};
  const confirmed=await view.load('@/domain/routes/routeClosure').closeDailyClosure({closureId:c.id,supervisorId:actor,supervisorName:'QA',receivedCash:28},receive);
  assert.equal(confirmed.status,'closed');assert.equal(await db.routeReceptions.count(),1);
  assert.equal((await close(seller,journey,operator)).id,c.id,'retry preserves confirmed receipt');
  assert.equal(JSON.stringify(await Promise.all(['sales','payments','inventory'].map(t=>db[t].toArray()))),evidence,'physical review does not replay sales or stock deductions');
  await assert.rejects(close(seller,journey,randomUUID()),/operador/);
  await assert.rejects(close(randomUUID(),journey,operator),/cuenta/);
  const historic=randomUUID();await put('sellerJourneys',{id:historic,seller_id:seller,operator_id:operator,status:'completed',started_at:started,finished_at:at});
  await assert.rejects(close(seller,historic,operator),/anterior requiere revisión/);
  console.log('PASS: route-less close, atomic rollback, double click, restart, exact period, account/operator isolation, no money/stock replay and no historical repair.');
 }finally{await db.delete();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
