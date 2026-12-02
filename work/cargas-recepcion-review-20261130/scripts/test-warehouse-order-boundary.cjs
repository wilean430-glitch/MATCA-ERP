require('fake-indexeddb/auto');
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {fixture}=require('./test-sync-recovery.cjs'),{makeDb}=require('./test-sync-durability.cjs');
async function run(){const db=makeDb();await db.delete();await db.open();try{
 const op=randomUUID(),other=randomUUID(),product=randomUUID(),foreignProduct=randomUUID(),storage=new Map();let ingredients=[];
 const f=fixture({realDb:db,online:false,storage:{getItem:k=>storage.get(k)??null},browserEnvironment:{Promise},moduleOverrides:{
 '@/domain/operators/operatorsApi':{getOperatorContext:async()=>({primaryOperator:{id:op},memberships:[]})},
 '@/features/recipes/recipesRepository':{getActiveRecipeByProductId:()=>({ingredients})}}});
 await db.authProfiles.put({user_id:f.control.userId,profile:{},roles:['Produccion'],updated_at:new Date().toISOString()});
 for(const[id,owner]of[[product,op],[foreignProduct,other]])await db.products.put({id,local_id:id,owner_operator_id:owner,name:owner,remote_id:id,sync_status:'synced',current_stock:10});
 const purchase=f.load('@/features/purchases/purchasesRepository'),production=f.load('@/features/production/productionRepository');
 const input={date:'2026-11-28',responsible:'QA',supplier:'QA',invoice:'',observations:'',productId:product,productName:'QA',productSku:'QA',quantity:3,items:[{productId:product,productName:'QA',productSku:'QA',quantity:3,unitCost:2}]};
 const order=await purchase.createPurchaseOrder(input),otherOrder=await production.createProductionOrder(input);
 const fingerprint=async()=>JSON.stringify(await Promise.all(['warehouseOrders','warehouseMovements','products','inventoryApplications','syncQueue'].map(t=>db[t].toArray())));
 let before=await fingerprint();
 await assert.rejects(production.updateProductionOrderStatus(order.id,'cancelled','QA'),/apartado/);
 await assert.rejects(purchase.updatePurchaseOrderStatus(otherOrder.id,'cancelled','QA'),/apartado/);
 assert.equal(await fingerprint(),before,'wrong kind never changes either document or stock');
 const warehouse=f.load('@/lib/offline/localWarehouseRepository'),scope=await warehouse.getWarehouseScope();
 await assert.rejects(warehouse.saveWarehouseOrder('production',order,scope),/apartado/);
 await db.warehouseOrders.update(order.id,{operator_id:other});before=await fingerprint();
 await assert.rejects(purchase.updatePurchaseOrderStatus(order.id,'received','QA'),/otro operador/);assert.equal(await fingerprint(),before);
 await db.warehouseOrders.update(order.id,{operator_id:op});
 const wrongProduct=await purchase.createPurchaseOrder({...input,items:[{...input.items[0],productId:foreignProduct}]});before=await fingerprint();
 await assert.rejects(purchase.updatePurchaseOrderStatus(wrongProduct.id,'received','QA'),/producto del operador/);assert.equal(await fingerprint(),before);
 await production.updateProductionOrderStatus(otherOrder.id,'in_progress','QA');
 ingredients=[{rawMaterialId:foreignProduct,quantity:1,rawMaterialName:'Foreign',rawMaterialSku:'F'}];before=await fingerprint();
 await assert.rejects(production.updateProductionOrderStatus(otherOrder.id,'completed','QA'),/producto del operador/);assert.equal(await fingerprint(),before);
 ingredients=[{rawMaterialId:product,quantity:NaN}];await assert.rejects(production.updateProductionOrderStatus(otherOrder.id,'completed','QA'),/receta/);assert.equal(await fingerprint(),before);
 ingredients=[];await production.updateProductionOrderStatus(otherOrder.id,'completed','QA');assert.equal((await db.products.get(product)).current_stock,13);
 const legacy={...order,id:randomUUID(),purchaseNumber:'LEGACY-PRIVATE'};storage.set('matca-purchase-orders',JSON.stringify([legacy]));
 assert(!(await purchase.listPurchaseOrders()).some(x=>x.id===legacy.id),'unscoped legacy order not shown to production worker');
 before=await fingerprint();await assert.rejects(purchase.updatePurchaseOrderStatus(legacy.id,'received','QA'),/antigua necesita/);assert.equal(await fingerprint(),before);assert.equal(JSON.parse(storage.get('matca-purchase-orders'))[0].id,legacy.id);
 await db.authProfiles.update(f.control.userId,{roles:['Administrador']});assert((await purchase.listPurchaseOrders()).some(x=>x.id===legacy.id),'administrator retains read-only recovery access');
 const bound=await purchase.getPurchaseOrderById(order.id);assert(bound);
 const rowsBefore=await fingerprint();await db.warehouseOrders.update(order.id,{sync_unavailable_at:new Date().toISOString()});
 await assert.rejects(purchase.updatePurchaseOrderStatus(order.id,'received','QA'),/disponible/);await db.warehouseOrders.update(order.id,{sync_unavailable_at:undefined});assert.equal(await fingerprint(),rowsBefore);
 assert.equal(f.writes.length,0);console.log('PASS: wrong kind, foreign operator/product, malformed recipe, retired document and unscoped legacy fail before stock mutation; normal production and admin recovery remain.');
}finally{await db.delete();}}
run().catch(e=>{console.error(e);process.exitCode=1;});
