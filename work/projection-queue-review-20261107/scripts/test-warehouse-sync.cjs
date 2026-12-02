const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {fixture}=require('./test-sync-recovery.cjs');
async function scenario(lost){
  const f=fixture(); const order=randomUUID(),operator=randomUUID(),product=randomUUID(),movement=randomUUID();
  const version='2026-10-10T10:00:00Z'; let applied=0,failed=false;
  await f.seed('warehouse_order','warehouseOrders','warehouse_orders',{id:order,kind:'purchase',operator_id:operator,created_by:f.control.userId,document:{id:order,status:'received'}});
  await f.seed('warehouse_movement','warehouseMovements','warehouse_movements',{id:movement,batch_id:order,product_id:product,operator_id:operator,delta:3,actor_user_id:f.control.userId,reason:'QA'});
  f.control.rpc=async(name,args)=>{
    assert.equal(name,'commit_warehouse_order');assert.equal(args.p_movements.length,1);assert.equal(args.p_order.id,order);
    if(!f.remote.has('warehouse_orders:'+order)){applied++;f.remote.set('warehouse_orders:'+order,{...args.p_order,updated_at:version});}
    if(lost&&!failed){failed=true;throw new Error('Response lost');}
    return {data:{id:order,updated_at:version,movements:args.p_movements.map(row=>({id:row.id}))},error:null};
  };
  await f.processor.processSyncQueue();await f.processor.processSyncQueue({retryErrors:true});
  assert.equal(applied,1);assert.ok((await f.db.syncQueue.toArray()).every(row=>row.status==='synced'));
  assert.equal(f.writes.length,0,'no independent header, stock, or ledger writes');
}
async function transfer(){
  const f=fixture();const id=randomUUID(),product=randomUUID(),source=randomUUID(),target=randomUUID();
  await f.seed('operator_inventory_transfer','operatorInventoryTransfers','operator_inventory_transfers',{id,product_id:product,owner_operator_id:source,source_operator_id:source,target_operator_id:target,quantity:2,status:'CONFIRMED',requested_by:f.control.userId,confirmed_by:f.control.userId});
  for(const direction of ['OUT','IN']) await f.seed('operator_inventory_movement','operatorInventoryMovements','operator_inventory_movements',{
    id:randomUUID(),product_id:product,owner_operator_id:source,custodian_operator_id:direction==='OUT'?source:target,quantity:2,direction,
    movement_type:'TRANSFER_'+direction,reference_type:'operator_inventory_transfer',reference_id:id,
    source_operator_id:source,target_operator_id:target,actor_user_id:f.control.userId,
  });
  f.control.rpc=async(name,args)=>{assert.equal(name,'confirm_operator_transfer');assert.equal(args.p_out.direction,'OUT');assert.equal(args.p_in.direction,'IN');return {data:{id,updated_at:'2026-10-10T10:00:00Z'},error:null};};
  await f.processor.processSyncQueue();assert.ok((await f.db.syncQueue.toArray()).every(row=>row.status==='synced'),JSON.stringify(await f.db.syncQueue.toArray()));
  assert.equal(f.writes.length,0);
}
async function sellerLoad(mode){
  const f=fixture({atomicLoads:true}); const id=randomUUID(),product=randomUUID(),operator=randomUUID(),item=randomUUID(),movement=randomUUID();
  const base='2026-10-10T10:00:00Z',version='2026-10-10T10:10:00Z'; let debits=0,lost=false;
  const header={id,seller_id:f.control.userId,operator_id:operator,status:'received',received_at:version,created_at:base};
  const detail={id:item,seller_load_id:id,product_id:product,expected_quantity:4,received_quantity:4,current_quantity:4};
  await f.seed('route_load','routeLoads','seller_loads',header);
  await f.seed('route_load_item','routeLoadItems','seller_load_items',detail);
  await f.seed('warehouse_movement','warehouseMovements','warehouse_movements',{id:movement,batch_id:id,product_id:product,operator_id:operator,
    delta:-4,actor_user_id:f.control.userId,reason:'SALIDA_ALMACEN_CARGA'});
  f.control.rpc=async(name,args)=>{
    const packet={id,load_plan_id:id,route_plan_id:null,item_ids:[{id:item,product_id:product,updated_at:name==='create_seller_load_with_items'?base:version}]};
    if(name==='create_seller_load_with_items'){
      assert.equal(args.p_items.length,1);
      if(!f.remote.has('seller_loads:'+id)) f.remote.set('seller_loads:'+id,{...header,status:'pendiente_recepcion',received_at:null,load_plan_id:id,updated_at:base});
      if(mode==='lost-create'&&!lost){lost=true;throw new Error('Allocation response lost');}
      return {data:{...packet,status:'pendiente_recepcion',updated_at:base},error:null};
    }
    assert.equal(name,'receive_seller_load');assert.equal(args.p_movements.length,1);assert.equal(args.p_load_id,id);
    if(f.remote.get('seller_loads:'+id).status==='pendiente_recepcion') debits++;
    f.remote.set('seller_loads:'+id,{...header,status:'recibida_conforme',load_plan_id:id,updated_at:version});
    f.remote.set('seller_load_items:'+item,{...detail,updated_at:version});
    if(mode==='lost-receive'&&!lost){lost=true;throw new Error('Receipt response lost');}
    return {data:{...packet,status:'recibida_conforme',updated_at:version,movements:[{id:movement}]},error:null};
  };
  await f.processor.processSyncQueue();await f.processor.processSyncQueue({retryErrors:true});
  assert.equal(debits,1);
  assert.ok((await f.db.syncQueue.toArray()).every(row=>row.status==='synced'),JSON.stringify(await f.db.syncQueue.toArray()));
  assert.equal(f.writes.length,0,'seller allocation and receiving never fall back to partial row writes');
}
async function smartProduction(lostResponse){
  const f=fixture({atomicPlanning:true});const id=randomUUID(),item=randomUUID(),product=randomUUID(),operator=randomUUID(),movement=randomUUID();
  let entries=0,lost=false;const version='2026-10-10T10:00:00Z';
  await f.seed('product','products','products',{id:product,owner_operator_id:operator,current_stock:5});
  // The product is already remote; this operation tests only the production packet.
  f.remote.set('products:'+product,{id:product,owner_operator_id:operator,current_stock:5});
  await f.seed('smart_production_order','smartProductionOrders','smart_production_orders',
    {id,operator_id:operator,order_number:'QA',date:'2026-10-10',status:'completed',responsible:'QA',created_by:'QA',observations:''});
  await f.seed('smart_production_order_item','smartProductionOrderItems','smart_production_order_items',
    {id:item,production_order_id:id,product_id:product,product_name:'QA',product_sku:'',suggested_quantity:2,demand_suggested_quantity:2,
      stock_at_planning:3,produced_quantity:2,inventory_applied_at:version,inventory_movement_ids:[movement]});
  await f.seed('warehouse_movement','warehouseMovements','warehouse_movements',
    {id:movement,batch_id:id,product_id:product,operator_id:operator,delta:2,actor_user_id:f.control.userId,reason:'ENTRADA_PRODUCCION'});
  f.control.rpc=async(name,args)=>{
    assert.equal(name,'commit_smart_production');assert.equal(args.p_items.length,1);assert.equal(args.p_movements.length,1);
    if(!f.remote.has('smart_production_orders:'+id)){entries++;f.remote.set('smart_production_orders:'+id,{...args.p_order,updated_at:version});}
    f.remote.set('smart_production_order_items:'+item,{...args.p_items[0],updated_at:version});
    if(lostResponse&&!lost){lost=true;throw new Error('Production response lost');}
    return {data:{id,updated_at:version,operator_id:operator,item_ids:[{id:item,product_id:product,updated_at:version}],movements:[{id:movement}]},error:null};
  };
  await f.processor.processSyncQueue();await f.processor.processSyncQueue({retryErrors:true});
  assert.equal(entries,1);
  assert.ok((await f.db.syncQueue.toArray()).every(row=>row.status==='synced'),JSON.stringify(await f.db.syncQueue.toArray()));
  assert.ok(f.writes.every(row=>row.table==='products'),'no independent production header, item or stock writes');
}
(async()=>{await scenario(false);await scenario(true);await transfer();await smartProduction(false);await smartProduction(true);for(const mode of ['normal','lost-create','lost-receive'])await sellerLoad(mode);
  console.log('PASS: warehouse packets, paired transfers and atomic seller receiving, allocation/receipt response-loss recovery and no partial fallback.');})().catch(e=>{console.error(e);process.exitCode=1;});
