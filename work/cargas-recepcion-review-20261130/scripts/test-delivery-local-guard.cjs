require('fake-indexeddb/auto');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {makeDb}=require('./test-sync-durability.cjs');
const {fixture}=require('./test-sync-recovery.cjs');
(async()=>{
 const db=makeDb();await db.delete();await db.open();
 try{
  const f=fixture({realDb:db});const repo=f.load('@/lib/offline/localRouteLoadRepository');
  const id=randomUUID();await db.routeLoads.put({id,local_id:id,seller_id:f.control.userId,status:'pendiente_recepcion',delivery_review:{revision:1,state:'pending'},sync_status:'synced'});
  await assert.rejects(repo.receiveRouteLoad(id,'QA'),/Abre Inventario/);
  assert.equal(await db.syncQueue.count(),0);assert.equal(await db.warehouseMovements.count(),0);assert.equal(await db.inventory.count(),0);
  assert.equal((await db.routeLoads.get(id)).status,'pendiente_recepcion');
  const cache=f.load('@/features/loads/deliveryCache');
  const oldId=randomUUID(),newId=randomUUID(),pendingId=randomUUID();
  await db.routeLoadItems.bulkPut([
   {id:oldId,local_id:oldId,remote_id:oldId,seller_load_id:id,product_id:'p',sync_status:'synced'},
   {id:pendingId,local_id:pendingId,remote_id:pendingId,seller_load_id:id,product_id:'pending',sync_status:'pending'},
  ]);
  await cache.cacheDeliveryRows([{id,updated_at:new Date().toISOString(),seller_id:f.control.userId,operator_id:'op',status:'pendiente_recepcion',delivery_review:{revision:2,state:'pending'},items:[{id:newId,product_id:'p',expected_quantity:2,name:'Producto corregido'}]}]);
  assert.ok((await db.routeLoadItems.get(oldId)).sync_unavailable_at,'obsolete corrected item is hidden from Ruta');
  assert.equal((await db.routeLoadItems.get(newId)).quantity,2);
  assert.equal((await db.routeLoadItems.get(pendingId)).sync_status,'pending','unrelated offline item is preserved');
  assert.equal(await db.syncQueue.count(),0,'confirmed receipt projection never queues a second inventory change');
  console.log('PASS: legacy local receipt cannot debit a reviewed delivery or enqueue a duplicate transfer');
 }finally{await db.delete();}
})().catch(e=>{console.error(e);process.exitCode=1;});
