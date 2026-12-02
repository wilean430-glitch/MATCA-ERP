require('fake-indexeddb/auto');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { fixture } = require('./test-sync-recovery.cjs');
const { makeDb } = require('./test-sync-durability.cjs');

async function run() {
  const db=makeDb(); await db.delete(); await db.open();
  try {
    const operator=randomUUID(), product=randomUUID(), storage=new Map();
    const f=fixture({realDb:db,online:false,storage:{getItem:key=>storage.get(key)??null},moduleOverrides:{
      '@/domain/operators/operatorsApi': { getOperatorContext:async()=>({primaryOperator:{id:operator},memberships:[]}) },
      '@/features/recipes/recipesRepository': { getActiveRecipeByProductId:()=>({ingredients:[]}) },
    }});
    await db.authProfiles.put({user_id:f.control.userId,profile:{},roles:['Produccion'],updated_at:new Date().toISOString()});
    await db.products.put({id:product,local_id:product,remote_id:product,name:'QA',owner_operator_id:operator,current_stock:10,sync_status:'synced'});
    const input={date:'2026-10-10',responsible:'QA',observations:'',supplier:'QA',invoice:'',productId:product,
      productName:'QA',productSku:'QA',quantity:3,items:[{productId:product,productName:'QA',productSku:'QA',quantity:3,unitCost:2}]};
    for (const kind of ['purchase','production']) {
      const purchase=kind==='purchase';
      const repo=f.load(purchase?'@/features/purchases/purchasesRepository':'@/features/production/productionRepository');
      const create=purchase?repo.createPurchaseOrder:repo.createProductionOrder;
      const list=purchase?repo.listPurchaseOrders:repo.listProductionOrders;
      const update=purchase?repo.updatePurchaseOrderStatus:repo.updateProductionOrderStatus;
      const order=await create(input);
      if (!purchase) await update(order.id,'in_progress','QA');
      const finished=purchase?'received':'completed';
      const outcomes=await Promise.allSettled([update(order.id,finished,'QA'),update(order.id,'cancelled','QA'),create(input)]);
      assert.equal(outcomes[0].status,'fulfilled',outcomes[0].reason?.stack); assert.equal(outcomes[1].status,'rejected');
      assert.equal((await list()).length,2,'concurrent creation survives');
      const entriesBefore=await db.warehouseMovements.count();
      const retry=await create(input); if (!purchase) await update(retry.id,'in_progress','QA');
      const stockBefore=(await db.products.get(product)).current_stock;
      const fail=changes=>{if((changes['payload.document.status']??changes['payload.document']?.status??changes.payload?.document?.status)===finished) throw new Error('Outbox full');};
      db.syncQueue.hook('updating',fail);
      await assert.rejects(update(retry.id,finished,'QA'),/Outbox full/);
      db.syncQueue.hook('updating').unsubscribe(fail);
      assert.equal((await db.products.get(product)).current_stock,stockBefore,'order+stock+outbox roll back together');
      assert.equal(await db.warehouseMovements.count(),entriesBefore);
      await update(retry.id,finished,'QA');
      assert.equal((await db.products.get(product)).current_stock,stockBefore+3);
      db.close(); await db.open();
      assert.equal((await list()).find(row=>row.id===retry.id).status,finished,'order survives restart');
      const key=purchase?'matca-purchase-orders':'matca-production-orders';
      for (const damaged of ['{bad json','{}','[null]','[{}]']) {
        storage.set(key,damaged);
        await assert.rejects(create(input)); assert.equal(storage.get(key),damaged,'legacy data never overwritten');
      }
      storage.delete(key);
    }
    assert.equal(f.writes.length,0);
    console.log('PASS: durable shared-order cache, atomic order/inventory/outbox rollback, concurrent actions, restart and untouched legacy storage.');
  } finally {await db.delete();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
