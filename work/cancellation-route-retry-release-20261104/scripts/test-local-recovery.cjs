require('fake-indexeddb/auto');
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const { makeDb } = require('./test-sync-durability.cjs');
const { fixture } = require('./test-sync-recovery.cjs');
const fs = require('node:fs');
function canonical(value) {
  if (Array.isArray(value)) return '['+value.map(canonical).join(',')+']';
  if (value && typeof value==='object') return '{'+Object.keys(value).sort().filter(key=>value[key]!==undefined).map(key=>JSON.stringify(key)+':'+canonical(value[key])).join(',')+'}';
  return JSON.stringify(value)??'null';
}
function signed(input) { const {checksum,...body}=JSON.parse(JSON.stringify(input)); return {...body,checksum:createHash('sha256').update(canonical(body)).digest('hex')}; }
function storage() {
  const values=new Map();
  return { get length(){return values.size;},key:i=>[...values.keys()][i]??null,getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key) };
}
async function run() {
  const db=makeDb(); await db.delete(); await db.open();
  const local=storage(), f=fixture({realDb:db,storage:local,online:false});
  const recovery=f.load('@/lib/offline/localRecovery'), owner=f.control.userId;
  const sale=randomUUID(), visit=randomUUID(), product=randomUUID(), store=randomUUID(), foreign=randomUUID(), orphan=randomUUID();
  try {
    await db.authProfiles.put({user_id:owner,profile:{secret:'NEVER_EXPORT_SESSION'},roles:['Vendedor'],updated_at:new Date().toISOString()});
    await f.seed('visit','visits','visits',{id:visit,seller_id:owner,store_id:store,status:'en_curso'});
    await f.load('@/lib/offline/localSalesRepository').saveLocalSaleWithItems({
      sale:{id:sale,seller_id:owner,visit_id:visit,store_id:store,total:26,subtotal:26},
      items:[{id:randomUUID(),product_id:product,quantity:2,unit_price:13,subtotal:26}],
    });
    await db.products.put({id:product,local_id:product,name:'Papa Natural',sync_status:'synced'});
    await db.stores.put({id:store,local_id:store,name:'QA store',sync_status:'synced'});
    await db.inventory.put({local_id:'stock',seller_id:owner,product_id:product,quantity:8,sync_status:'synced'});
    await db.inventoryApplications.put({key:'sale:'+sale,signature:'original',movementIds:['m'],appliedAt:'2026-10-14T20:00:00Z'});
    await db.sales.put({id:orphan,local_id:orphan,seller_id:owner,total:13,sync_status:'pending'});
    const otherUser=randomUUID();
    await f.seed('payment','payments','payments',{id:foreign,seller_id:otherUser,amount:999});
    await db.syncQueue.where('localId').equals(foreign).modify({actorUserId:otherUser});
    const flowKey='matca:visit-flow:'+owner+':route:'+store;
    local.setItem(flowKey,JSON.stringify({version:1,sellerId:owner,visitId:visit,saleId:sale,saleDraftItems:[],updatedAt:'now'}));
    local.setItem('matca:visit-flow:another:route:store','FOREIGN_FLOW');
    local.setItem('matca:paid-visit-inventory:'+visit,'done');
    local.setItem('sb-secret-auth-token','NEVER_EXPORT_TOKEN');
    local.setItem('matca-purchase-orders','[{"id":"legacy-order","quantity":3}]');
    const drafts=f.load('@/lib/offline/localLiquidationDraft');
    await drafts.saveLiquidationDraft({userId:owner,operatorId:'op',closureId:'closure',source:'source',cash:'',counts:{[product]:'0'},notes:'Conservar',step:2},0);
    await db.syncSourceRows.put({key:'derived-secret',userId:otherUser,scope:'team:1;planning:0',table:'sales',recordId:foreign,hash:'0'.repeat(32),row:{id:foreign,secret:'NEVER_EXPORT_SOURCE'},available:true});
    await db.syncPullState.put({key:'derived-state',userId:owner,scope:'team:0;planning:0',protocol:1,revision:1,snapshotAt:new Date().toISOString(),lastSuccessAt:new Date().toISOString()});
    const backup=await recovery.createRecoveryBackup('QA');
    assert.equal(backup.databaseVersion,19);
    assert.equal(backup.tables.syncSourceRows,undefined);
    assert.equal(backup.tables.syncPullState,undefined);
    assert.equal(JSON.stringify(backup).includes('NEVER_EXPORT'),false);
    assert.equal(JSON.stringify(backup).includes('FOREIGN_FLOW'),false);
    assert.equal(backup.records.some(row=>row.localId===foreign),false);
    assert.equal(backup.tables.payments.some(row=>row.id===foreign),false);
    assert.ok(backup.tables.products.some(row=>row.id===product));
    assert.ok(backup.tables.saleItems.length);
    assert.ok(backup.tables.inventoryApplications.length);
    assert.ok(backup.tables.recoverySnapshots.some(row=>row.key==='matca:legacy-recovery:'+owner+':matca-purchase-orders'));
    assert.ok(backup.records.some(row=>row.localId===orphan),'orphan local intent is preserved for manual review');
    await recovery.validateRecoveryBackup(backup);
    await recovery.validateRecoveryBackup(signed({...backup,databaseVersion:18}));
    await assert.rejects(recovery.validateRecoveryBackup(signed({...backup,databaseVersion:17})),/version|estructura|compatible/i);
    const damaged=JSON.parse(JSON.stringify(backup)); damaged.tables.sales[0].total=999;
    await assert.rejects(recovery.validateRecoveryBackup(damaged),/alterado/);
    const secret=signed({...backup,tables:{...backup.tables,authProfiles:[]}});
    await assert.rejects(recovery.validateRecoveryBackup(secret),/tablas/);
    const badEndpoint=JSON.parse(JSON.stringify(backup));badEndpoint.records[0].tableName='user_roles';
    await assert.rejects(recovery.validateRecoveryBackup(signed(badEndpoint)),/movimientos invalidos/);
    await assert.rejects(recovery.validateRecoveryBackup({version:'old',records:[]}),/antiguos/);
    const identity=f.load('@/lib/offline/syncIdentity');
    identity.setSyncIdentity(randomUUID());
    await assert.rejects(recovery.validateRecoveryBackup(backup),/otra cuenta/);
    identity.setSyncIdentity(owner);
    await db.delete();await db.open(); local.removeItem(flowKey);local.removeItem('matca:paid-visit-inventory:'+visit);
    const preview=await recovery.inspectRecoveryBackup(backup);
    assert.ok(preview.added>0);assert.equal(await db.sales.count(),0,'preview never writes');
    const fail=()=>{throw new Error('QuotaExceededError');};
    db.syncQueue.hook('creating',fail);
    await assert.rejects(recovery.restoreRecoveryBackup(backup),/QuotaExceeded/);
    db.syncQueue.hook('creating').unsubscribe(fail);
    assert.equal(await db.sales.count(),0);assert.equal(await db.inventory.count(),0);
    assert.equal(await db.recoverySnapshots.count(),0,'failed restore rolls back capture markers too');
    await db.syncMetadata.put({key:'outbox',owner:'other-tab',expiresAt:Date.now()+90000});
    await assert.rejects(recovery.restoreRecoveryBackup(backup),/otra pestana/);
    await db.syncMetadata.clear();
    const switchAccount=()=>{identity.setSyncIdentity(randomUUID());};
    db.sales.hook('creating',switchAccount);
    await assert.rejects(recovery.restoreRecoveryBackup(backup),/cuenta cambio/);
    db.sales.hook('creating').unsubscribe(switchAccount);identity.setSyncIdentity(owner);
    assert.equal(await db.sales.count(),0,'account change rolls back the entire restore');
    await db.inventory.put({local_id:'new-alias-stock',seller_id:owner,product_id:product,quantity:99,sync_status:'synced'});
    await assert.rejects(recovery.restoreRecoveryBackup(backup),/datos distintos/);
    assert.equal(await db.inventory.count(),1,'a different key for the same seller/product is never duplicated');
    await db.inventory.clear();
    const result=await recovery.restoreRecoveryBackup(backup);assert.ok(result.added>0);
    db.close();await db.open();
    assert.equal((await db.sales.get(sale)).total,26);
    assert.equal((await db.inventory.get('stock')).quantity,8);
    assert.equal((await db.recoverySnapshots.get(flowKey)).userId,owner);
    assert.equal((await drafts.loadLiquidationDraft(owner,'op','closure')).cash,'');
    assert.ok((await db.syncQueue.toArray()).every(row=>row.status==='error'));
    assert.equal(f.load('@/lib/offline/sync-engine').classifySyncError((await db.syncQueue.toArray())[0].errorMessage).label,'Recuperacion pendiente de revision');
    const count=await db.syncQueue.count();
    assert.equal((await recovery.restoreRecoveryBackup(backup)).added,0,'restoring twice never duplicates intents');
    assert.equal(await db.syncQueue.count(),count);
    const stockBefore=(await db.products.get(product)).current_stock;
    const inventoryResult=await f.load('@/lib/offline/localSalesRepository').applySaleToInventoryIfNeeded(sale,owner);
    assert.equal(inventoryResult.applied,false,'legacy inventory marker prevents a second deduction after restore');
    assert.equal((await db.products.get(product)).current_stock,stockBefore);
    await db.inventory.update('stock',{quantity:7});
    await assert.rejects(recovery.restoreRecoveryBackup(backup),/datos distintos/);
    assert.equal((await db.inventory.get('stock')).quantity,7,'newer existing stock is never replaced by backup');
    assert.equal(await db.syncQueue.count(),count);
    const safety=f.load('@/lib/offline/localDataSafety');
    await assert.rejects(db.transaction('rw',db.tables,()=>safety.assertLocalResetSafe()),/protegidos/);
    await assert.rejects(f.load('@/lib/offline/day1LocalReset').resetDay1LocalOperationalData(owner),/retirada/);
    assert.equal((await db.inventory.get('stock')).quantity,7);
    assert.match(fs.readFileSync('src/pages/SyncPage.tsx','utf8'),/Confirmar recuperacion/);
    assert.match(fs.readFileSync('src/pages/VisitPage.tsx','utf8'),/await readVisitFlowSnapshot/);
    console.log('PASS: scoped complete recovery, no auth tokens/other-account intents, checksum/schema/endpoint checks, preview, quota rollback, tab lock, durable restart, explicit retry, inventory markers, duplicate restore and no overwrite/reset.');
  } finally { await db.delete(); }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
