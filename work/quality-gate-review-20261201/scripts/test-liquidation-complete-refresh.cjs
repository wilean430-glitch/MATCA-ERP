require('fake-indexeddb/auto');
const assert=require('node:assert/strict');
const {randomUUID,createHash}=require('node:crypto');
const Dexie=require('dexie');
const {makeDb}=require('./test-sync-durability.cjs');
const {fixture}=require('./test-sync-recovery.cjs');
async function run(){
 const db=makeDb();await db.delete();await db.open();
 const f=fixture({realDb:db,online:true,moduleOverrides:{dexie:Dexie}});
 const admin=f.control.userId,seller=randomUUID(),op=randomUUID(),v=randomUUID(),store=randomUUID(),product=randomUUID(),sale=randomUUID(),change=randomUUID(),move=randomUUID();
 const start='2026-10-19T21:00:00.000Z',end='2026-10-20T02:00:00.000Z',arrival='2026-10-19T22:00:00.000Z',sold='2026-10-19T22:01:00.000Z',paid='2026-10-19T22:02:00.000Z',departure='2026-10-19T22:03:00.000Z';
 const manifest={contract:'journey-v1',sellerId:seller,operatorId:op,startedAt:start,finishedAt:end,
 visits:[[v,store,'cerrada','FINALIZADA','VENTA_REALIZADA',arrival,departure]],
 sales:[[v,store,'contado','capturada',26,0,26,sold]],saleItems:[[v,product,2,13,0,26]],
 payments:[[v,store,'capturado',26,paid,null,null,null,null,null]],changes:[[change,v,store,'PRODUCTO_VENCIDO']],
 changeItems:[[change,product,'received',2],[change,product,'delivered',2]],movements:[[move,v,product,-2,'SALIDA_VENTA_VENDEDOR',seller]]};
 const closure={id:randomUUID(),seller_id:seller,operator_id:op,started_at:start,closed_at:end,sync_manifest:manifest};
 const rows={
  visits:[{id:v,seller_id:seller,operator_id:op,store_id:store,status:'cerrada',domain_state:'FINALIZADA',final_outcome:'VENTA_REALIZADA',arrival_at:arrival,departure_at:departure}],
  sales:[{id:sale,seller_id:seller,seller_operator_id:op,visit_id:v,store_id:store,status:'capturada',sale_type:'contado',subtotal:26,discount_total:0,total:26,sold_at:sold}],
  sale_items:[{id:randomUUID(),sale_id:sale,product_id:product,quantity:2,unit_price:13,discount_amount:0,subtotal:26}],
  payments:[{id:randomUUID(),seller_id:seller,visit_id:v,store_id:store,status:'capturado',amount:26,paid_at:paid}],
  change_headers:[{id:change,seller_id:seller,visit_id:v,store_id:store,change_type:'PRODUCTO_VENCIDO'}],
  change_items:[{id:randomUUID(),change_id:change,product_id:product,direction:'received',quantity:2},{id:randomUUID(),change_id:change,product_id:product,direction:'delivered',quantity:2}],
  movements:[{id:move,seller_id:seller,visit_id:v,product_id:product,quantity:-2,reason:'SALIDA_VENTA_VENDEDOR',created_at:sold}],
 };
 const snapshot=()=>Object.entries(rows).flatMap(([table,rs])=>rs.map(row=>({table,id:row.id,row,hash:createHash('md5').update(JSON.stringify(row)).digest('hex')})));
 let corrupt=false,switchAccount=false,calls=0;
 f.control.rpc=async(name,args)=>{
  assert.equal(name,'pull_sync_delta');assert.equal(args.p_include_team,true);assert.equal(args.p_include_planning,true);calls++;
  const entries=snapshot(),known=new Map(args.p_known.map(r=>[r.table+':'+r.id,r.hash])),keys=new Set(entries.map(r=>r.table+':'+r.id));
  const data={protocol:1,complete:!corrupt,scope:{userId:admin,includeTeam:true,includePlanning:true},snapshotAt:new Date().toISOString(),totalRows:entries.length,
   changes:entries.filter(r=>known.get(r.table+':'+r.id)!==r.hash),removed:args.p_known.filter(r=>!keys.has(r.table+':'+r.id)).map(({table,id})=>({table,id}))};
  if(switchAccount)f.load('@/lib/offline/syncIdentity').setSyncIdentity(randomUUID());return {data,error:null};
 };
 try{
  for(const [table,name]of [['visits','visits'],['sales','sales'],['sale_items','saleItems'],['payments','payments']])
   for(const row of rows[table])await db[name].put({...row,local_id:row.id,remote_id:row.id,sync_status:'synced',updated_offline_at:'2020-01-01T00:00:00Z'});
  const {buildJourneyManifest,getJourneyManifestIssue,journeyManifestDifferences}=f.load('@/lib/offline/journeyManifest');
  const {refreshAccessibleSellerActivity}=f.load('@/lib/offline/sharedCommercialData');
  assert.deepEqual(Array.from(journeyManifestDifferences(manifest,await buildJourneyManifest(closure))),['changes','changeItems','movements'],'reproduces zero phone queue plus incomplete admin cache');
  assert.equal(await db.syncQueue.count(),0);assert.ok(await getJourneyManifestIssue(closure));
  await refreshAccessibleSellerActivity();assert.equal(await getJourneyManifestIssue(closure),null);
  assert.equal(await db.changes.count(),1);assert.equal(await db.changeItems.count(),2);assert.equal((await buildJourneyManifest(closure)).movements.length,1);
  assert.equal(await db.syncQueue.count(),0);assert.equal(f.writes.length,0,'refresh never uploads or changes a real financial record');
  assert.equal((await db.sales.get(sale)).total,26);
  await refreshAccessibleSellerActivity();assert.equal(calls,2);assert.equal(await getJourneyManifestIssue(closure),null,'quiet deltas still project all collections');
  const oldScope='team:1;planning:0';
  await db.syncSourceRows.put({key:JSON.stringify([admin,oldScope,'movements',move]),userId:admin,scope:oldScope,table:'movements',recordId:move,hash:'old',available:true,row:{...rows.movements[0],quantity:-999}});
  await db.syncPullState.put({key:'old',userId:admin,scope:oldScope,protocol:1,revision:1,snapshotAt:'2020-01-01T00:00:00Z',lastSuccessAt:'2020-01-01T00:00:00Z'});
  assert.equal(await getJourneyManifestIssue(closure),null,'an older scope cannot replace latest complete movement evidence');
  rows.change_items.pop();await refreshAccessibleSellerActivity();assert.match((await getJourneyManifestIssue(closure)).message,/productos de cambios/,'truly missing data still blocks despite zero queue');
  const before=await db.syncSourceRows.toArray();corrupt=true;await assert.rejects(refreshAccessibleSellerActivity(),/completa|valida/);assert.deepEqual(await db.syncSourceRows.toArray(),before,'invalid snapshot never publishes partial data');corrupt=false;
  switchAccount=true;await assert.rejects(refreshAccessibleSellerActivity(),/cuenta|sesion|sesión/i);assert.deepEqual(await db.syncSourceRows.toArray(),before,'late result from the previous account is not applied');
  console.log('PASS: native IndexedDB reproduction with zero phone queue, complete team snapshot, quiet deltas, latest-scope movements, missing-data block, malformed download rollback, account isolation and no financial writes.');
 }finally{await db.delete();}
}
run().catch(error=>{console.error(error);process.exitCode=1});
