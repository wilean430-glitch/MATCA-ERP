require('fake-indexeddb/auto');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { makeDb } = require('./test-sync-durability.cjs');
const { fixture } = require('./test-sync-recovery.cjs');
async function run() {
  const db=makeDb(); await db.delete(); await db.open();
  try {
    const f=fixture({realDb:db,online:false});
    const {buildJourneyManifest}=f.load('@/lib/offline/journeyManifest');
    const seller=f.control.userId,op=randomUUID(),visit=randomUUID(),store=randomUUID(),product=randomUUID(),sale='sale:'+visit;
    const period={seller_id:seller,operator_id:op,started_at:'2026-10-15T23:00:00Z',closed_at:'2026-10-16T02:30:00Z'};
    const put=(table,row)=>db[table].put({local_id:row.id,sync_status:'synced',...row});
    await put('visits',{id:visit,seller_id:seller,operator_id:op,store_id:store,status:'cerrada',domain_state:'FINALIZADA',final_outcome:'VENTA_REALIZADA',arrival_at:'2026-10-16T01:00:00Z',departure_at:'2026-10-16T01:10:00Z'});
    await put('sales',{id:sale,remote_id:randomUUID(),seller_id:seller,seller_operator_id:op,visit_id:visit,store_id:store,status:'cobrada',subtotal:26,discount_total:0,total:26,sold_at:'2026-10-16T01:01:00Z'});
    await put('saleItems',{id:randomUUID(),sale_id:sale,product_id:product,quantity:2,unit_price:13,discount_amount:0,subtotal:26});
    await put('payments',{id:randomUUID(),seller_id:seller,visit_id:visit,store_id:store,status:'registrado',amount:26,paid_at:'2026-10-16T01:02:00Z'});
    await put('payments',{id:randomUUID(),seller_id:seller,visit_id:randomUUID(),store_id:store,status:'capturado',amount:13,paid_at:'2026-10-16T01:03:00Z'});
    await put('sales',{id:randomUUID(),seller_id:seller,visit_id:visit,total:999,sold_at:'2026-10-14T01:00:00Z'});
    await put('visits',{id:randomUUID(),seller_id:randomUUID(),operator_id:op,arrival_at:'2026-10-16T01:00:00Z'});
    const movement=randomUUID();
    const row={id:movement,visit_id:visit,product_id:product,quantity:-2,reason:'SALIDA_VENTA_VENDEDOR',seller_id:seller};
    await db.syncSourceRows.put({key:movement,userId:seller,scope:'own',table:'movements',recordId:movement,hash:'x',row,available:true});
    await db.syncQueue.add({localId:movement,actorUserId:seller,entityName:'inventory',tableName:'movements',payload:row,status:'synced',operation:'upsert',retryCount:0,createdAt:'x',updatedAt:'x'});
    const before=await db.syncQueue.toArray();
    const manifest=await buildJourneyManifest(period);
    assert.equal(manifest.visits.length,1); assert.equal(manifest.sales.length,1); assert.equal(manifest.saleItems.length,1);
    assert.equal(manifest.payments.length,2,'same-period prior collection is not lost');
    assert.equal(manifest.movements.length,1,'remote source and queued replay are not two debits');
    assert.equal(manifest.sales[0][3],'capturada'); assert.equal(manifest.payments[0][2],'capturado');
    assert.equal(manifest.startedAt,'2026-10-15T23:00:00.000Z');
    assert.equal(manifest.saleItems[0][0],visit,'line identity survives local sale aliases');
    assert.deepEqual(await db.syncQueue.toArray(),before);
    await db.close(); await db.open();
    assert.deepEqual(await buildJourneyManifest(period),manifest);
    await assert.rejects(buildJourneyManifest({...period,closed_at:'bad'}),/periodo/);
    await db.saleItems.put({id:randomUUID(),local_id:randomUUID(),sale_id:sale,product_id:product,quantity:1,unit_price:13,subtotal:13,sync_status:'pending'});
    assert.equal((await buildJourneyManifest(period)).saleItems.length,2,'unexpected duplicate lines remain visible to server verification');
    console.log('PASS: durable read-only journey manifest, Mexico midnight scope, actor isolation, legacy sale aliases, prior collections, movement dedup and duplicate visibility.');
  } finally {await db.delete();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
