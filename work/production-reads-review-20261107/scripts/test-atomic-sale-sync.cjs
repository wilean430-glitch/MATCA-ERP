const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { fixture } = require('./test-sync-recovery.cjs');

async function scenario(mode) {
  const f = fixture({ atomicSales: true });
  const saleId = randomUUID(), itemId = randomUUID(), visitId = randomUUID(), productId = randomUUID();
  const version = '2026-10-10T08:00:00Z';
  f.remote.set('visits:' + visitId, { id: visitId, seller_id: f.control.userId });
  await f.seed('sale', 'sales', 'sales', { id: saleId, visit_id: visitId, seller_id: f.control.userId,
    store_id: randomUUID(), sale_number: 1, status: 'cerrada', subtotal: 26, discount_total: 0, total: 26 });
  await f.seed('sale_item', 'saleItems', 'sale_items', { id: itemId, sale_id: saleId, product_id: productId,
    quantity: 2, unit_price: 13, subtotal: 26, discount_amount: 0 });
  let calls = 0, fail = mode !== 'normal';
  f.control.rpc = async (name, args) => {
    assert.equal(name, 'create_sale_with_items');
    assert.equal(args.p_sale.id, saleId);
    assert.equal(args.p_items.length, 1);
    assert.equal(args.p_items[0].sale_id, saleId);
    calls++;
    if (mode === 'missing' && fail) return { data: null, error: { code: 'PGRST202', message: 'Atomic sale contract missing' } };
    if (mode === 'product' && fail) return { data: null, error: { code: '23503', message: 'Product unavailable' } };
    f.remote.set('sales:' + saleId, { ...args.p_sale, updated_at: version });
    f.remote.set('sale_items:' + itemId, { ...args.p_items[0], updated_at: version });
    if (mode === 'lost' && fail) { fail = false; throw new Error('Sale response lost after commit'); }
    return { data: { id: saleId, updated_at: version, item_ids: [{ id: itemId, product_id: productId, updated_at: version }] }, error: null };
  };
  await f.processor.processSyncQueue();
  assert.equal(f.writes.length, 0, 'atomic creation never falls back to header or product inserts');
  if (mode === 'missing' || mode === 'product') {
    assert.equal(f.remote.has('sales:' + saleId), false);
    assert.equal(f.remote.has('sale_items:' + itemId), false);
    assert.equal((await f.db.sales.get(saleId)).total, 26);
    assert.equal((await f.db.saleItems.get(itemId)).quantity, 2);
    fail = false;
  }
  await f.processor.processSyncQueue({ retryErrors: true });
  const queue = await f.db.syncQueue.toArray();
  assert.ok(queue.every(row => row.status === 'synced'), JSON.stringify({ mode, queue }));
  assert.equal(f.writes.length, 0, 'exact replay acknowledges without rewriting financial state');
  assert.equal(f.remote.get('sale_items:' + itemId).quantity, 2);
  assert.equal(calls, mode === 'missing' || mode === 'product' ? 2 : 1);
}
async function run() {
  for (const mode of ['normal', 'lost', 'missing', 'product']) await scenario(mode);
  for (const mode of ['normal','lost','stale','busy']) await editScenario(mode);
  await legacyDocumentScenario(false);
  await legacyDocumentScenario(true);
  console.log('PASS: app atomic sale packet, response-loss recovery, missing RPC/product recovery and no partial-write fallback.');
}
async function legacyDocumentScenario(financialEdit) {
  const f=fixture({atomicSales:true,atomicUpdates:true,documentColumns:true});
  const id=randomUUID(),visit=randomUUID(),product=randomUUID(),item=randomUUID(),localId='sale:'+visit;
  const header={id,visit_id:visit,store_id:randomUUID(),seller_id:f.control.userId,
    sale_number:456,subtotal:416,discount_total:0,total:416,status:'capturada',sale_type:'contado'};
  const proof={seller_flow_remission_printed_at:'2026-10-06T22:51:53Z',seller_flow_remission_hash:'original printed note',
    seller_flow_receipt_printed_at:'2026-10-06T22:56:27Z',seller_flow_receipt_print_channel:'rawbt'};
  f.remote.set('sales:'+id,{...header,updated_at:'2026-10-06T23:04:56Z'});
  await f.db.sales.put({...header,...proof,local_id:localId,remote_id:id,sync_status:'synced'});
  // A historical detail alias does not need to be rewritten to upload print proof.
  await f.db.saleItems.put({id:item,local_id:item,sale_id:localId,product_id:product,
    quantity:1,unit_price:13,subtotal:13,sync_status:financialEdit?'pending':'synced'});
  await f.db.syncQueue.add({localId,entityName:'sale',tableName:'sales',operation:'update',
    payload:{...header,...proof,remote_id:id,sync_status:'synced'},status:'pending',retryCount:0,
    actorUserId:f.control.userId,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()});
  f.control.rpc=async()=>({data:null,error:{code:'23514',message:'Sale does not match its detail'}});
  await f.processor.processSyncQueue();
  if(financialEdit) {
    assert.equal(f.writes.length,0,'an actual pending detail cannot be silently treated as print-only');
    assert.ok((await f.db.syncQueue.toArray()).some(row=>row.status==='error'));
  } else {
    assert.equal(f.writes.length,1,JSON.stringify(await f.db.syncQueue.toArray()));
    assert.deepEqual(f.writes[0].payload,proof,'historical retry uploads only proof, not generated folio or finances');
    assert.ok((await f.db.syncQueue.toArray()).every(row=>row.status==='synced'));
    assert.equal(f.remote.get('sales:'+id).total,416);
    assert.equal((await f.db.saleItems.get(item)).quantity,1,'local historical detail remains preserved');
  }
}
async function editScenario(mode) {
  const f=fixture({atomicSales:true,atomicUpdates:true});
  const saleId=randomUUID(),itemId=randomUUID(),visitId=randomUUID(),productId=randomUUID(),store=randomUUID();
  const base='2026-10-10T08:00:00Z',version='2026-10-10T09:00:00Z';
  const header={id:saleId,visit_id:visitId,store_id:store,seller_id:f.control.userId,sale_number:1,status:'capturada',sale_type:'contado',subtotal:26,discount_total:0,total:26};
  const detail={id:itemId,sale_id:saleId,product_id:productId,quantity:2,unit_price:13,discount_amount:0,subtotal:26};
  f.remote.set('visits:'+visitId,{id:visitId});
  f.remote.set('sales:'+saleId,{...header,total:13,subtotal:13,updated_at:base});
  f.remote.set('sale_items:'+itemId,{...detail,quantity:1,subtotal:13,updated_at:base});
  await f.seed('sale','sales','sales',{...header,remote_id:saleId,server_updated_at:base});
  await f.seed('sale_item','saleItems','sale_items',{...detail,remote_id:itemId,server_updated_at:base});
  let lost=false,calls=0;
  f.control.rpc=async(name,args)=>{
    calls++;
    assert.equal(name,'update_sale_with_items');assert.equal(args.p_items.length,1);assert.equal(args.p_expected_items.length,1);
    if(mode==='stale')return {data:null,error:{code:'PT409',message:'Sale changed elsewhere'}};
    if(mode==='busy'&&calls===1)return {data:null,error:{code:'55P03',message:'canceling statement due to lock timeout'}};
    f.remote.set('sales:'+saleId,{...args.p_sale,updated_at:version});
    f.remote.set('sale_items:'+itemId,{...args.p_items[0],updated_at:version});
    if(mode==='lost'&&!lost){lost=true;throw new Error('Edit response lost');}
    return {data:{id:saleId,updated_at:version,item_ids:[{id:itemId,product_id:productId,updated_at:version}]},error:null};
  };
  await f.processor.processSyncQueue();
  if(mode==='busy') {
    assert.equal((await f.db.syncQueue.get(1)).status,'pending','busy server preserves the intent');
    assert.ok((await f.db.syncQueue.get(1)).nextAttemptAt,'lock timeout has delayed retry');
  }
  if(mode==='stale') {
    const count=calls;
    await f.processor.processSyncQueue();
    assert.equal(calls,count,'business conflicts are not retried automatically');
    assert.equal((await f.db.syncQueue.get(1)).status,'error','conflicting intent remains visible');
    assert.equal(f.load('@/lib/offline/sync-engine').classifySyncError((await f.db.syncQueue.get(1)).errorMessage).label,'Cambio en otro equipo');
  }
  await f.processor.processSyncQueue({retryErrors:true});
  assert.equal(f.writes.length,0,'existing edits never write header or detail independently');
  assert.equal((await f.db.sales.get(saleId)).total,26,'local change is retained for stale-version review');
  if(mode!=='stale')assert.ok((await f.db.syncQueue.toArray()).every(row=>row.status==='synced'));
  else assert.equal(f.remote.get('sales:'+saleId).total,13);
}
run().catch(error => { console.error(error); process.exitCode = 1; });
