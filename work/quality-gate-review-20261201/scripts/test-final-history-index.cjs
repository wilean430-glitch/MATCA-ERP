require('fake-indexeddb/auto');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),Dexie=require('dexie');
const root=path.resolve(__dirname,'..'),stamp='2026-11-08T12:00:00.000Z';
async function measure(relative){
  const source=path.join(root,relative),{fixture}=require(source+'/scripts/test-sync-recovery.cjs'),{makeDb}=require(source+'/scripts/test-sync-durability.cjs');
  const db=makeDb();await db.delete();await db.open();const count={parents:0};
  const f=fixture({realDb:db,online:false,moduleOverrides:{dexie:require(source+'/node_modules/dexie')},browserEnvironment:{__qaHistory:count}});
  f.control.userId='11111111-1111-4111-8111-111111111111';f.load('@/lib/offline/syncIdentity').setSyncIdentity(f.control.userId);
  const read=fs.readFileSync;let project;
  try{fs.readFileSync=function(file,...args){let value=read.call(this,file,...args);if(String(file).replaceAll('\\','/').endsWith('/src/lib/offline/syncSnapshotProjection.ts')){assert.equal(typeof value,'string');const old='.some(candidate => !dirty(candidate)';assert(value.includes(old));value=value.replace(old,'.some(candidate => (++globalThis.__qaHistory.parents, !dirty(candidate))');}return value;};project=f.load('@/lib/offline/syncSnapshotProjection').projectSyncSnapshot;}finally{fs.readFileSync=read;}
  const actor=f.control.userId,rows=Array.from({length:500},(_,i)=>({id:'sale-'+i,local_id:'sale-'+i,remote_id:'sale-'+i,seller_id:actor,total:39,sync_status:'synced',updated_offline_at:stamp}));
  const items=rows.flatMap(row=>Array.from({length:3},(_,i)=>({id:row.id+'-item-'+i,local_id:row.id+'-item-'+i,remote_id:row.id+'-item-'+i,sale_id:row.id,quantity:1,sync_status:'synced',updated_offline_at:stamp})));
  const pending={id:'protected',local_id:'protected',sale_id:rows[0].id,quantity:9,sync_status:'pending',updated_offline_at:stamp};
  await db.sales.bulkPut(rows);await db.saleItems.bulkPut([...items,pending]);
  const start=performance.now();await db.transaction('rw',db.tables,()=>project({}, {userId:actor,scope:'team:0;planning:0',readStartedAt:Date.parse(stamp)+1000}));const ms=performance.now()-start;
  assert.deepEqual(await db.saleItems.get('protected'),pending,'Unsent child remains exact');
  assert.equal((await db.sales.get(rows[0].id)).sync_unavailable_at,undefined,'Pending child protects its parent');
  const clean=row=>{const {deleted_at,sync_unavailable_at,updated_offline_at,...rest}=row;return rest;};
  const result={parents:count.parents,ms,sales:(await db.sales.toArray()).map(clean),items:(await db.saleItems.toArray()).map(clean)};
  await db.delete();return result;
}
(async()=>{const before=await measure('work/projection-queue-review-20261107'),after=await measure('work/final-optimization-review-20261108');assert.deepEqual(after.sales,before.sales);assert.deepEqual(after.items,before.items);assert(after.parents<before.parents/10,'Avoid repeated full historical parent scans');const result={passed:true,environment:'isolated fake IndexedDB; operation counts are not phone timings',sales:500,items:1501,exactResults:true,pendingChildProtected:true,before:{parentChecks:before.parents,ms:before.ms},after:{parentChecks:after.parents,ms:after.ms}};fs.writeFileSync(path.join(root,'outputs/final-optimization-review-20261108/history-index.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));})().catch(e=>{console.error(e);process.exitCode=1;});
