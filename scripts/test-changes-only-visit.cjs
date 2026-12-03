require('fake-indexeddb/auto');
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {makeDb}=require('./test-sync-durability.cjs'),{fixture}=require('./test-sync-recovery.cjs');

async function run(){
 const db=makeDb();await db.delete();await db.open();
 try{
  const forbidden=()=>{throw Error('Network forbidden during local completion')};
  const formatter=fixture().load('@/features/printing/formatters/text.formatter');
  const f=fixture({realDb:db,online:false,moduleOverrides:{'../formatters/text.formatter':formatter,'@/lib/supabase/client':{supabase:{from:forbidden,rpc:forbidden}}}});
  const repo=f.load('@/lib/offline/localChangesOnlyVisit'),changes=f.load('@/lib/offline/localChangesRepository');
  const seller=f.control.userId,op=randomUUID(),store=randomUUID(),visit=randomUUID(),p=randomUUID(),q=randomUUID();
  await db.stores.put({id:store,local_id:store,owner_operator_id:op,sync_status:'synced'});
  const journey=randomUUID();await db.sellerJourneys.put({id:journey,local_id:journey,remote_id:journey,seller_id:seller,operator_id:op,route_id:'route',status:'active',started_at:'2026-10-21T17:00:00Z',sync_status:'synced'});
  for(const id of [p,q]){
   await db.products.put({id,local_id:id,name:id===p?'Papa <natural>':'Papa queso',sku:id,owner_operator_id:op,is_sellable:true,is_active:true,sync_status:'synced'});
   await db.inventory.put({local_id:id+':'+seller,product_id:id,seller_id:seller,quantity:10,sync_status:'synced'});
  }
  await f.load('@/lib/offline/localVisitRepository').saveLocalVisit({id:visit,seller_id:seller,operator_id:op,store_id:store,route_id:'route',status:'en_curso',domain_state:'EN_PRIMER_INTENTO',arrival_at:'2026-10-21T18:00:00Z'});
  const input={actor:seller,operatorId:op,visit:{id:visit,seller_id:seller,operator_id:op,store_id:store,route_id:'route',status:'cerrada',domain_state:'FINALIZADA',final_outcome:'SIN_VENTA',no_sale_reason:repo.CHANGES_ONLY_REASON,departure_at:'2026-10-21T18:10:00Z'}};
  const snapshot=async()=>Object.fromEntries(await Promise.all(db.tables.map(async t=>[t.name,await t.toArray()])));
  const rejects=async(fn,re)=>{const before=await snapshot();await assert.rejects(fn,re);assert.deepEqual(await snapshot(),before,'rejection/failed commit rolls back every table');};
  await rejects(()=>repo.completeLocalChangesOnlyVisit(input),/al menos un cambio/);
  const change=randomUUID();
  await changes.saveLocalChangeWithItems({change:{id:change,seller_id:seller,store_id:store,visit_id:visit,change_type:'PRODUCTO_VENCIDO'},items:[
   {id:'r',product_id:p,direction:'received',quantity:2},{id:'d',product_id:q,direction:'delivered',quantity:2}]});
  for(const patch of [{actor:randomUUID()},{operatorId:randomUUID()},{visit:{...input.visit,route_id:'foreign'}},{visit:{...input.visit,final_outcome:'VENTA_REALIZADA'}}])await rejects(()=>repo.completeLocalChangesOnlyVisit({...input,...patch}),/validos|pertenece/);
  for(const quantity of [null,true,0,-1,0.5,NaN,Infinity,'',3]){
   await db.changeItems.update('d',{quantity});await rejects(()=>repo.completeLocalChangesOnlyVisit(input),/cantidades|misma cantidad/);
  }
  await db.changeItems.update('d',{quantity:2});
  await db.changes.update(change,{seller_id:randomUUID()});await rejects(()=>repo.completeLocalChangesOnlyVisit(input),/no pertenece/);await db.changes.update(change,{seller_id:seller});
  await db.products.update(q,{owner_operator_id:randomUUID()});await rejects(()=>repo.completeLocalChangesOnlyVisit(input),/no autorizado/);await db.products.update(q,{owner_operator_id:op});
  await db.sales.put({id:'positive',local_id:'positive',visit_id:visit,seller_id:seller,store_id:store,total:13,status:'capturada'});
  await rejects(()=>repo.completeLocalChangesOnlyVisit(input),/venta o un cobro/);await db.sales.delete('positive');
  await db.payments.put({id:'payment',local_id:'payment',visit_id:visit,seller_id:seller,amount:13,status:'registrado'});
  await rejects(()=>repo.completeLocalChangesOnlyVisit(input),/venta o un cobro/);await db.payments.delete('payment');
  await db.inventory.update(q+':'+seller,{quantity:1});await rejects(()=>repo.completeLocalChangesOnlyVisit(input),/insuficiente/);await db.inventory.update(q+':'+seller,{quantity:10});
  const fail=(key,row)=>{if(row.entityName==='inventory')throw Error('Movement interrupted');};
  db.syncQueue.hook('creating',fail);try{await rejects(()=>repo.completeLocalChangesOnlyVisit(input),/interrupted/);}finally{db.syncQueue.hook('creating').unsubscribe(fail);}
  const failVisit=()=>{throw Error('Visit interrupted')};db.visits.hook('updating',failVisit);
  try{await rejects(()=>repo.completeLocalChangesOnlyVisit(input),/interrupted/);}finally{db.visits.hook('updating').unsubscribe(failVisit);}
  await Promise.all([repo.completeLocalChangesOnlyVisit(input),repo.completeLocalChangesOnlyVisit(input)]);
  assert.equal((await db.inventory.get(q+':'+seller)).quantity,8);
  assert.equal((await db.inventory.get(p+':'+seller)).quantity,10,'expired received stock never becomes sellable');
  assert.equal((await db.visits.get(visit)).no_sale_reason,repo.CHANGES_ONLY_REASON);
  assert.equal(await db.sales.count(),0,'no zero-value sale created');assert.equal(await db.payments.count(),0);
  const movements=(await db.syncQueue.toArray()).filter(r=>r.entityName==='inventory');assert.equal(movements.length,1);assert.equal(movements[0].payload.quantity,-2);
  db.close();await db.open();const beforeRetry=await snapshot();await repo.completeLocalChangesOnlyVisit(input);assert.deepEqual(await snapshot(),beforeRetry,'restart replay is read-only');
  await db.changeItems.update('d',{quantity:3});await db.changeItems.update('r',{quantity:3});await rejects(()=>repo.completeLocalChangesOnlyVisit(input),/otras cantidades/);await db.changeItems.update('d',{quantity:2});await db.changeItems.update('r',{quantity:2});
  const receipt=f.load('@/features/seller/visit/changesOnlyReceipt').buildChangesOnlyReceipt({visitId:visit,storeName:'Tienda <script>alert(1)</script>',sellerName:'QA',finishedAt:input.visit.departure_at,
   changes:[{id:change,reason:'PRODUCTO_VENCIDO',receivedItems:[{productId:p,productName:'Papa <natural>',quantity:2}],deliveredItems:[{productId:q,productName:'Papa queso',quantity:2}]}]});
  assert.ok(receipt.text.includes('COMPROBANTE DE CAMBIOS'));assert.ok(receipt.text.includes('Sin venta ni cobro'));assert.ok(!receipt.output.html.includes('<script>'));
  // Separate visit: only healthy flavor returns re-enter available stock.
  const v2=randomUUID(),c2=randomUUID();
  await f.load('@/lib/offline/localVisitRepository').saveLocalVisit({id:v2,seller_id:seller,operator_id:op,store_id:store,route_id:'route',status:'en_curso',arrival_at:'2026-10-21T18:20:00Z'});
  await changes.saveLocalChangeWithItems({change:{id:c2,seller_id:seller,store_id:store,visit_id:v2,change_type:'CAMBIO_SABOR'},items:[{id:'r2',product_id:p,direction:'received',quantity:1},{id:'d2',product_id:q,direction:'delivered',quantity:1}]});
  await repo.completeLocalChangesOnlyVisit({...input,visit:{...input.visit,id:v2}});
  assert.equal((await db.inventory.get(p+':'+seller)).quantity,11);assert.equal((await db.inventory.get(q+':'+seller)).quantity,7);
  assert.equal(f.writes.length,0);
  const upload=fixture({realDb:db,guardedVisits:true});upload.control.userId=seller;
  upload.load('@/lib/offline/syncIdentity').setSyncIdentity(seller);
  let finalPackets=0;
  upload.control.rpc=async(name,args)=>{
   assert.equal(name,'sync_visit');const packet=args.p_visit;
   if(packet.domain_state==='FINALIZADA'){
    finalPackets++;
    const remoteRows=[...upload.remote].filter(([key])=>key.startsWith('change_headers:')).map(([,row])=>row).filter(row=>row.visit_id===packet.id);
    assert.equal(remoteRows.length,1,'changes confirmed before visit closure');
    const remoteItems=[...upload.remote].filter(([key])=>key.startsWith('change_items:')).map(([,row])=>row).filter(row=>row.change_id===remoteRows[0].id);
    assert.equal(remoteItems.length,2,'both directions uploaded before closure');
    assert.ok(packet.completion_movement_ids.length>0);
    for(const id of packet.completion_movement_ids)assert.ok(upload.remote.has('movements:'+id),'inventory confirmed before closure');
    assert.equal(packet.final_outcome,'SIN_VENTA');assert.equal(packet.no_sale_reason,repo.CHANGES_ONLY_REASON);
   }
   const saved={...packet,updated_at:new Date().toISOString()};upload.remote.set('visits:'+packet.id,saved);return {data:saved,error:null};
  };
  for(let i=0;i<3;i++)await upload.processor.processSyncQueue();
  assert.ok(finalPackets>=2);assert.ok((await db.syncQueue.toArray()).every(row=>row.status==='synced'),JSON.stringify((await db.syncQueue.toArray()).filter(r=>r.status!=='synced').map(r=>({entity:r.entityName,error:r.errorMessage}))));
  assert.ok(![...upload.remote.keys()].some(key=>key.startsWith('sales:')||key.startsWith('payments:')),'no synthetic zero sale/payment uploaded');
  const v3=randomUUID(),c3=randomUUID(),s3=randomUUID();
  await f.load('@/lib/offline/localVisitRepository').saveLocalVisit({id:v3,seller_id:seller,operator_id:op,store_id:store,route_id:'route',status:'en_curso',arrival_at:'2026-10-21T18:30:00Z'});
  await changes.saveLocalChangeWithItems({change:{id:c3,seller_id:seller,store_id:store,visit_id:v3,change_type:'PRODUCTO_DANADO'},items:[{id:'r3',product_id:p,direction:'received',quantity:1},{id:'d3',product_id:q,direction:'delivered',quantity:1}]});
  await f.load('@/lib/offline/localSalesRepository').saveLocalSale({id:s3,seller_id:seller,seller_operator_id:op,store_id:store,visit_id:v3,subtotal:0,discount_total:0,total:0,status:'capturada'});
  await repo.completeLocalChangesOnlyVisit({...input,visit:{...input.visit,id:v3}});
  assert.equal((await db.sales.get(s3)).status,'cancelada','legacy empty placeholder is retained as canceled audit, never deleted or treated as a sale');
  assert.equal((await db.sales.get(s3)).total,0);assert.equal(await db.sales.count(),1);assert.equal(await db.payments.count(),0);
  console.log('PASS: changes-only native IndexedDB completion, expired/flavor stock, no sale/payment, cross-scope/quantity/stock guards, atomic rollback, double tap, restart replay and safe independent receipt. No network or production writes.');
 }finally{db.close();await db.delete();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
