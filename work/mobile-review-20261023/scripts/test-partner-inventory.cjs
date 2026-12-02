require('fake-indexeddb/auto');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {fixture}=require('./test-sync-recovery.cjs');
const {makeDb}=require('./test-sync-durability.cjs');
async function run(){
  const db=makeDb();await db.delete();await db.open();
  try{
    const f=fixture({realDb:db,online:false});const operator=randomUUID(),product=randomUUID(),target=randomUUID();
    const actor=f.control.userId;
    await db.authProfiles.put({user_id:actor,roles:['Socio']});
    await db.userOperatorMemberships.put({local_id:randomUUID(),user_id:actor,operator_id:operator,active:true,is_primary:true,operators:{id:operator,active:true}});
    await db.products.put({local_id:product,id:product,owner_operator_id:operator,current_stock:10,sync_status:'synced'});
    await db.operatorInventoryStock.put({local_id:product+':'+operator+':'+operator,product_id:product,owner_operator_id:operator,custodian_operator_id:operator,quantity:10,sync_status:'synced'});
    const api=f.load('@/domain/operators/operatorsApi');
    const input={operatorId:operator,productId:product,quantity:3,actorUserId:actor};
    await assert.rejects(api.registerFinishedGoodsEntry({...input,actorUserId:randomUUID()}),/cuenta actual/);
    await assert.rejects(api.registerFinishedGoodsEntry({...input,operatorId:target}),/acceso al operador/);
    const fail=()=>{throw new Error('Injected queue failure');};db.syncQueue.hook('creating',fail);
    await assert.rejects(api.registerFinishedGoodsEntry(input),/Injected queue failure/);
    db.syncQueue.hook('creating').unsubscribe(fail);
    assert.equal((await db.products.get(product)).current_stock,10);
    assert.equal(await db.warehouseMovements.count(),0);
    assert.equal((await db.operatorInventoryStock.toArray())[0].quantity,10);
    await api.registerFinishedGoodsEntry(input);
    assert.equal((await db.products.get(product)).current_stock,13);
    assert.equal((await db.operatorInventoryStock.toArray())[0].quantity,13);
    assert.equal((await db.syncQueue.toArray())[0].entityName,'warehouse_movement');
    const transfer={productId:product,ownerOperatorId:operator,sourceOperatorId:operator,targetOperatorId:target,quantity:2,actorUserId:actor};
    await assert.rejects(api.registerOperatorTransfer({...transfer,actorUserId:randomUUID()}),/cuenta actual/);
    await assert.rejects(api.registerOperatorTransfer({...transfer,targetOperatorId:operator}),/diferentes/);
    await api.registerOperatorTransfer(transfer);
    assert.equal((await db.operatorInventoryStock.where('custodian_operator_id').equals(operator).first()).quantity,11);
    assert.equal((await db.operatorInventoryStock.where('custodian_operator_id').equals(target).first()).quantity,2);
    assert.equal(await db.operatorInventoryTransfers.count(),1);
    console.log('PASS: partner offline entry updates both stock views atomically, queue rollback, actor/operator checks and paired transfer.');
  }finally{await db.delete();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
