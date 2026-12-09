require('fake-indexeddb/auto');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {fixture}=require('./test-sync-recovery.cjs');
const now='2026-12-09T06:00:00Z';
async function scenario(mode='ok', realDb=null) {
 const f=fixture({realDb,atomicSales:true,atomicUpdates:true,documentColumns:true,guardedVisits:true});
 const sale=randomUUID(),item=randomUUID(),product=randomUUID(),visit=randomUUID(),store=randomUUID(),move=randomUUID();
 const header={id:sale,visit_id:visit,store_id:store,seller_id:f.control.userId,status:'cobrada',sale_type:'contado',subtotal:28,discount_total:0,total:28,inventory_applied_at:now,inventory_movement_ids:[move],seller_stock_confirmation_required:true};
 if(['legacy','legacy-missing-intent','warehouse-source','warehouse-legacy'].includes(mode))delete header.seller_stock_confirmation_required;
 if(mode==='warehouse-source')header.inventory_source='warehouse';
 if(mode==='warehouse-legacy')await f.db.inventoryApplications.put({local_id:'sale:'+sale,key:'sale:'+sale,signature:JSON.stringify(['warehouse:'+randomUUID(),[[product,2]]])});
 f.remote.set('visits:'+visit,{id:visit,seller_id:f.control.userId,store_id:store});
 await f.seed('sale','sales','sales',header);
 await f.seed('sale_item','saleItems','sale_items',{id:item,sale_id:sale,product_id:product,quantity:2,unit_price:14,discount_amount:0,subtotal:28});
 const movement={id:move,visit_id:visit,store_id:store,seller_id:f.control.userId,product_id:product,quantity:-2,reason:'SALIDA_VENTA_VENDEDOR',notes:'venta_id='+sale,created_at:now};
 let movementQueue;
 if(!['missing-intent','legacy-missing-intent','warehouse-source','warehouse-legacy'].includes(mode)) movementQueue=await f.db.syncQueue.add({localId:move,entityName:'inventory',tableName:'movements',operation:'upsert',payload:mode==='foreign'?{...movement,seller_id:randomUUID()}:movement,status:'pending',retryCount:0,actorUserId:f.control.userId,createdAt:now,updatedAt:now});
 if(mode==='documents'){
  f.remote.set('sales:'+sale,{...header,updated_at:now});f.remote.set('sale_items:'+item,{id:item,sale_id:sale,product_id:product,quantity:2,unit_price:14,discount_amount:0,subtotal:28,updated_at:now});
  await f.db.sales.update(sale,{remote_id:sale,server_updated_at:now,sync_status:'synced'});
  const parent=(await f.db.syncQueue.toArray()).find(q=>q.entityName==='sale');await f.db.syncQueue.update(parent.id,{payload:{...parent.payload,remote_id:sale,server_updated_at:now,document_evidence_only:true,sync_status:'synced'}});
 }
 let failAck=mode==='ack-rollback';
 const stopAck=changes=>{if(failAck&&changes.status==='synced')throw Error('Local acknowledgement interrupted');};
 if(realDb)realDb.syncQueue.hook('updating',stopAck);
 let calls=0,lost=false;const rpcNames=[];let changedBinding;
 if(mode==='alias'){const remoteVisit=randomUUID();await f.db.visits.put({id:visit,local_id:visit,remote_id:remoteVisit,seller_id:f.control.userId,store_id:store,sync_status:'synced'});f.remote.delete('visits:'+visit);f.remote.set('visits:'+remoteVisit,{id:remoteVisit,seller_id:f.control.userId,store_id:store});}

 f.control.rpc=async(name,args)=>{
  rpcNames.push(name);
  if(mode.startsWith('warehouse-')){assert.equal(name,'create_sale_with_items');assert.equal(args.p_movements,undefined);assert.equal(args.p_sale.inventory_source,undefined);f.remote.set('sales:'+sale,{...args.p_sale,updated_at:now});f.remote.set('sale_items:'+item,{...args.p_items[0],updated_at:now});return{data:{id:sale,updated_at:now,item_ids:[{id:item,product_id:product,updated_at:now}]},error:null};}
  assert.equal(name,'commit_seller_sale_with_items','completed seller sale must use stock-guarded packet');
  calls++;assert.equal(args.p_movements.length,1);assert.equal(args.p_movements[0].id,move);assert.equal(args.p_movements[0].quantity,-2);
  assert.equal('seller_stock_confirmation_required' in args.p_sale,false,'local signal is never sent as a remote column');
  if(mode==='stock')return{data:null,error:{code:'PT409',message:'Inventario insuficiente del vendedor'}};
  if(mode==='missing-rpc')return{data:null,error:{code:'PGRST202',message:'Function not installed'}};
  f.remote.set('sales:'+sale,{...args.p_sale,updated_at:now});
  f.remote.set('sale_items:'+item,{...args.p_items[0],updated_at:now});
  f.remote.set('movements:'+move,{...args.p_movements[0]});
  if(mode==='item-revision'){await f.db.saleItems.update(item,{quantity:3,subtotal:42});const q=(await f.db.syncQueue.toArray()).find(q=>q.entityName==='sale_item');await f.db.syncQueue.update(q.id,{revision:Number(q.revision??0)+1,payload:{...q.payload,quantity:3,subtotal:42}});}
  if(mode==='binding-revision'){changedBinding=randomUUID();await f.db.sales.update(sale,{remote_id:changedBinding,server_updated_at:'2026-12-10T00:00:00Z'});}
  if(mode==='sale-revision')await f.db.sales.update(sale,{total:42,subtotal:42});
  if(mode==='revision') {const q=await f.db.syncQueue.get(movementQueue);await f.db.syncQueue.update(movementQueue,{revision:Number(q.revision??0)+1,payload:{...q.payload,quantity:-3}});}
  if(mode==='lost'&&!lost){lost=true;throw Error('Response lost after server commit');}
  return {data:{id:sale,updated_at:now,item_ids:[{id:item,product_id:product,updated_at:now}],movement_ids:mode==='partial-ack'?[]:mode==='wrong-ack-id'?[{id:randomUUID(),created_at:now}]:mode==='invalid-ack-time'?[{id:move,created_at:'not a date'}]:[{id:move,created_at:now}]},error:null};
 };
 await f.processor.processSyncQueue();
 if(mode==='lost')await f.processor.processSyncQueue({retryErrors:true});
 if(mode==='ack-rollback'){
  assert.notEqual((await f.db.syncQueue.get(movementQueue)).status,'synced','failed IndexedDB transaction keeps stock intent');
  assert.equal((await f.db.sales.get(sale)).seller_stock_confirmed_at,undefined,'failed local ACK cannot pretend stock accepted');
  failAck=false;realDb.syncQueue.hook('updating').unsubscribe(stopAck);await f.processor.processSyncQueue({retryErrors:true});
 }
 const rows=await f.db.syncQueue.toArray();
 assert.equal(f.writes.length,0,'no unprotected REST insert/update fallback');
 if(mode.startsWith('warehouse-')){assert(rows.every(q=>q.status==='synced'));assert.equal((await f.db.sales.get(sale)).seller_stock_confirmed_at,undefined);return;}
 if(['stock','missing-rpc','partial-ack','foreign','missing-intent','revision','sale-revision','wrong-ack-id','invalid-ack-time','legacy-missing-intent','item-revision','binding-revision'].includes(mode)) {
  assert(rows.some(q=>q.status!=='synced'),'failed/changed packet remains pending locally');
  assert.equal((await f.db.sales.get(sale)).total,mode==='sale-revision'?42:28);assert.equal((await f.db.saleItems.get(item)).quantity,mode==='item-revision'?3:2);
  if(mode==='binding-revision')assert.equal((await f.db.sales.get(sale)).remote_id,changedBinding,'newer binding is preserved');
  if(movementQueue)assert.notEqual((await f.db.syncQueue.get(movementQueue)).status,'synced','movement intent is not acknowledged on failure/revision');
  if(['foreign','missing-intent','legacy-missing-intent'].includes(mode))assert.equal(rpcNames.length,0,'incomplete/foreign intents never reach any RPC');
 }else{
  assert(calls>=1, mode+JSON.stringify(rows));assert(rows.every(q=>q.status==='synced'),JSON.stringify(rows));
  assert.equal((await f.db.sales.get(sale)).seller_stock_confirmed_at,now);
  assert.equal((await f.db.syncQueue.get(movementQueue)).status,'synced');
  await f.processor.processSyncQueue();assert.equal(f.remote.get('movements:'+move).quantity,-2);
 }
}
(async()=>{const cases=['warehouse-source','warehouse-legacy','legacy-missing-intent','item-revision','binding-revision','alias','ok','legacy','documents','stock','missing-rpc','lost','partial-ack','wrong-ack-id','invalid-ack-time','foreign','missing-intent','revision','sale-revision'];const selected=process.argv[2]?[process.argv[2]]:cases;for(const mode of selected){assert(cases.includes(mode));await scenario(mode);}if(process.argv[2])return;const {makeDb}=require('./test-sync-durability.cjs');const db=makeDb();await db.delete();await db.open();try{await scenario('ack-rollback',db);}finally{db.close();await db.delete();}console.log('PASS: guarded seller-sale Sync packet, complete acknowledgement, no fallback, identity checks and preserved in-flight intents.');})().catch(e=>{console.error(e);process.exitCode=1});
