require('fake-indexeddb/auto');
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {fixture}=require('./test-sync-recovery.cjs');const {makeDb}=require('./test-sync-durability.cjs');
(async()=>{const db=makeDb();await db.delete();await db.open();try{
const network={onLine:false};const f=fixture({realDb:db,browserEnvironment:{navigator:network}});const sales=f.load('@/lib/offline/localSalesRepository');
const visit=randomUUID(),sale=randomUUID(),item=randomUUID(),payment=randomUUID(),product=randomUUID();
f.remote.set('visits:'+visit,{id:visit,seller_id:f.control.userId,status:'en_proceso'});
await sales.saveLocalSaleWithItems({sale:{id:sale,visit_id:visit,seller_id:f.control.userId,store_id:randomUUID(),total:14,status:'capturada'},items:[{id:item,product_id:product,quantity:1,unit_price:14,subtotal:14}]});
await sales.saveLocalPaymentAndSale({payment:{id:payment,sale_id:sale,visit_id:visit,seller_id:f.control.userId,amount:14,status:'capturado'},sale:{id:sale,total:14,status:'cobrada'}});
assert.equal((await db.sales.get(sale)).total,14);assert.equal(f.remote.has('sales:'+sale),false);assert((await db.syncQueue.toArray()).length>=3);
await db.close();await db.open();assert.equal((await db.sales.get(sale)).total,14);assert.equal((await db.payments.get(payment)).amount,14);
network.onLine=true;await f.processor.processSyncQueue();await f.processor.processSyncQueue({retryErrors:true});
assert.equal(f.remote.get('sales:'+sale).total,14);assert.equal(f.remote.get('payments:'+payment).amount,14);
const count=f.remote.size,writes=f.writes.length;await f.processor.processSyncQueue({retryErrors:true});assert.equal(f.remote.size,count);assert.equal(f.writes.length,writes);
assert.equal([...f.remote.keys()].filter(x=>x==='sales:'+sale).length,1);assert((await db.syncQueue.toArray()).every(x=>x.status==='synced'));
console.log('PASS offline sale/items/payment persist through database reopen and sync once after reconnect; no real services');
}finally{await db.delete()}})().catch(e=>{console.error(e);process.exitCode=1});
