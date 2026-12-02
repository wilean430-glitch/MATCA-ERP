const assert=require('node:assert/strict'),fs=require('node:fs'),{randomUUID}=require('node:crypto'),{fixture}=require('./test-sync-recovery.cjs');
async function scenario(mode){
 const f=fixture({atomicSales:true,atomicUpdates:true}),repository=f.load('@/lib/offline/localSalesRepository');
 const sale=randomUUID(),visit=randomUUID(),a=randomUUID(),b=randomUUID(),ai=randomUUID(),bi=randomUUID();
 const base='2026-10-27T22:17:43.131303+00:00',ack='2026-11-02T21:00:00Z';
 const header={id:sale,visit_id:visit,seller_id:f.control.userId,store_id:randomUUID(),subtotal:26,discount_total:0,total:26,status:'capturada',sale_type:'contado',remote_id:sale,server_updated_at:base};
 const active={id:ai,sale_id:sale,product_id:a,quantity:2,unit_price:13,subtotal:26,discount_amount:0,remote_id:ai,server_updated_at:base};
 const zero={id:bi,sale_id:sale,product_id:b,quantity:0,unit_price:0,subtotal:mode==='malformed'?13:0,discount_amount:0,...(mode!=='never-created'?{remote_id:bi,server_updated_at:base}:{})};
 f.remote.set('visits:'+visit,{id:visit});f.remote.set('sales:'+sale,{...header,subtotal:39,total:39,updated_at:base});
 await f.seed('sale','sales','sales',header);await f.seed('sale_item','saleItems','sale_items',active);await f.seed('sale_item','saleItems','sale_items',zero);
 if(mode==='child'){await f.db.syncQueue.update(1,{status:'synced'});await f.db.sales.update(sale,{sync_status:'synced'});}
 if(mode==='foreign')await f.db.syncQueue.update(3,{actorUserId:randomUUID()});
 let calls=0,commits=0,committed=false;
 f.control.rpc=async(name,args)=>{
  calls++;assert.equal(name,'update_sale_with_items');
  if(mode==='malformed'){assert.ok(args.p_items.some(i=>i.quantity===0&&i.subtotal===13));return {data:null,error:{code:'23514',message:'Invalid sale or item amounts'}};}
  assert.equal(args.p_items.length,mode==='race'&&calls>1?2:1);assert.ok(args.p_items.every(i=>i.quantity>0));
  if(mode!=='never-created')assert.ok(args.p_expected_items.some(i=>i.id===bi),'retired remote row version remains in CAS');
  if(!committed){commits++;committed=true;}
  f.remote.set('sales:'+sale,{...args.p_sale,updated_at:ack});
  if(mode==='race'&&calls===1)await repository.saveLocalSaleWithItems({sale:{...header,subtotal:39,total:39},items:[active,{...zero,quantity:1,unit_price:13,subtotal:13}]});
  if(mode==='lost'&&calls===1)throw Error('Response lost after commit');
  return {data:{id:sale,updated_at:ack,item_ids:args.p_items.map(i=>({id:i.id,product_id:i.product_id,updated_at:ack}))},error:null};
 };
 await f.processor.processSyncQueue();await f.processor.processSyncQueue({retryErrors:true});
 const queue=await f.db.syncQueue.toArray();
 if(mode==='foreign'){assert.equal(calls,0);assert.ok(queue.some(r=>r.status==='error'));return;}
 if(mode==='malformed'){assert.ok(queue.some(r=>r.status==='error'));assert.equal((await f.db.saleItems.get(bi)).subtotal,13);return;}
 assert.ok(queue.every(r=>r.status==='synced'),JSON.stringify({mode,queue}));
 const removed=await f.db.saleItems.get(bi);assert.equal(removed.quantity,mode==='race'?1:0);
 assert.equal(Boolean(removed.deleted_at),mode!=='race');assert.equal(commits,1);assert.equal(f.writes.length,0,'no partial REST writes');
 if(mode==='never-created')assert.equal(removed.remote_id??null,null,'no invented server row for never-created removal');
}
async function writer(realDb){const f=fixture({realDb}),r=f.load('@/lib/offline/localSalesRepository'),id=randomUUID();
 await r.saveLocalSaleItem({id,sale_id:randomUUID(),quantity:0,unit_price:0,subtotal:0,discount_amount:0});assert.ok((await f.db.saleItems.get(id)).deleted_at);
 await r.saveLocalSaleItem({id,quantity:1,unit_price:13,subtotal:13,discount_amount:0});assert.equal((await f.db.saleItems.get(id)).deleted_at,null);
 const flow=fixture({moduleOverrides:{'@/domain/seller-operation':{}}}).load('@/features/seller/visit/sellerCommercialFlow');assert.equal(flow.mapPersistedSaleItemsToDraft({products:[],saleItems:[{product_id:'removed',quantity:1,unit_price:13,deleted_at:'2026-11-02'},{product_id:'old',quantity:1,unit_price:13,superseded_by:'new'},{product_id:'active',quantity:2,unit_price:13}]}).length,1,'downloaded retired positive rows never reappear in draft');
 const model=f.load('@/lib/offline/saleItemState');for(const quantity of [null,undefined,'',false,-1,0.5])assert.equal(model.isZeroSaleItem({quantity,unit_price:0,subtotal:0}),false);
}
async function backup(file){let d=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));if(typeof d==='string')d=JSON.parse(d);
 const f=fixture({atomicSales:true,atomicUpdates:true,guardedVisits:true,documentColumns:true});f.control.userId=d.userId;f.control.omittedColumn='prospect_id';f.load('@/lib/offline/syncIdentity').setSyncIdentity(d.userId);
 const q=d.records.filter(r=>r.status==='error'||r.status==='waiting_for_dependency');const sale=q.find(r=>r.entityName==='sale');assert.ok(sale);const vid=sale.payload.visit_id,sid=sale.payload.id;
 for(const table of ['sales','saleItems','visits','payments','products','stores','changes','changeItems'])for(const row of d.tables[table]??[])await f.db[table].put(row);
 for(const row of q)await f.db.syncQueue.put(row);
 f.remote.set('sales:'+sid,{...sale.payload,status:'capturada',subtotal:78,total:78,updated_at:sale.payload.server_updated_at});
 f.remote.set('visits:'+vid,{...(d.tables.visits.find(v=>v.id===vid)),status:'en_curso',departure_at:null,final_outcome:null,updated_at:'2026-10-27T22:13:24Z'});
 let calls=0,packet,visitPacket;
 f.control.rpc=async(name,args)=>{if(name==='sync_visit'){visitPacket=args;assert.equal(args.p_visit.completion_movement_ids.length,4);f.remote.set('visits:'+vid,{...args.p_visit,updated_at:'2026-11-02T21:01:00Z'});return {data:{id:vid,updated_at:'2026-11-02T21:01:00Z'},error:null};}if(name!=='update_sale_with_items')throw Error('Unexpected RPC '+name);calls++;packet=args;
  assert.equal(args.p_items.length,4);assert.equal(args.p_items.reduce((n,i)=>n+i.subtotal,0),91);assert.ok(args.p_items.every(i=>i.quantity>0));assert.equal(args.p_expected_items.length,4);
  const updated_at='2026-11-02T21:00:00Z';f.remote.set('sales:'+sid,{...args.p_sale,updated_at});return {data:{id:sid,updated_at,item_ids:args.p_items.map(i=>({id:i.id,product_id:i.product_id,updated_at}))},error:null};};
 await f.processor.processSyncQueue({retryErrors:true});await f.processor.processSyncQueue({retryErrors:true});
 const remaining=(await f.db.syncQueue.toArray()).filter(r=>r.status!=='synced');assert.equal(remaining.length,0,JSON.stringify(remaining.map(r=>({entity:r.entityName,status:r.status,error:r.errorMessage}))));
 assert.equal([...f.remote.keys()].filter(k=>k.startsWith('payments:')).length,1);assert.equal([...f.remote.keys()].filter(k=>k.startsWith('movements:')).length,4);assert.equal(f.remote.get('sales:'+sid).total,91);assert.equal(f.remote.get('visits:'+vid).status,'cerrada');assert.equal(calls,1);
 const writes=f.writes.length;await f.processor.processSyncQueue({retryErrors:true});assert.equal(f.writes.length,writes,'repeated retry never repeats payments or inventory');
 fs.mkdirSync('outputs',{recursive:true});fs.writeFileSync('outputs/sale-526-recovery-packet.json',JSON.stringify({sale:packet,visit:visitPacket,payment:[...f.remote.entries()].find(([key])=>key.startsWith('payments:'))[1],movements:[...f.remote.entries()].filter(([key])=>key.startsWith('movements:')).map(([,value])=>value)},null,2));
 console.log('PASS: actual backup replay: six errors + six dependencies clear; sale 91, one payment, four inventory movements, visit closed; repeated retry adds no records.');
}
(async()=>{for(const m of ['normal','child','never-created','lost','foreign','malformed','race'])await scenario(m);await writer();require('fake-indexeddb/auto');const {makeDb}=require('./test-sync-durability.cjs');const db=makeDb();await db.delete();await db.open();try{await writer(db);}finally{await db.delete();}if(process.argv[2])await backup(process.argv[2]);console.log('PASS: general item retirement, tombstone ack, never-created item, child-driven sync, lost response, concurrent re-add, foreign account and malformed amount safety.');})().catch(e=>{console.error(e);process.exitCode=1;});
