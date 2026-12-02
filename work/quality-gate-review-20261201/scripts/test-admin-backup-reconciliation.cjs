require('fake-indexeddb/auto');
const fs=require('node:fs'),assert=require('node:assert/strict');
const {makeDb}=require('./test-sync-durability.cjs'),{fixture}=require('./test-sync-recovery.cjs');
async function run(){const db=makeDb();await db.delete();await db.open();
 try{
  let backup=JSON.parse(fs.readFileSync('outputs/admin-sync-repair-20261108/pending-packet.json','utf8'));
  if(process.env.MATCA_ADMIN_BACKUP){const raw=JSON.parse(fs.readFileSync(process.env.MATCA_ADMIN_BACKUP,'utf8').replace(/^\uFEFF/,''));backup={actor:raw.userId,tables:raw.tables,records:raw.records.filter(r=>r.status!=='synced')};}
  const result=JSON.parse(fs.readFileSync('outputs/admin-sync-repair-20261108/dryrun-result.json','utf8'))[0].jsonb_build_object;
  if(process.env.MATCA_ADMIN_BACKUP) result.receipts=JSON.parse(fs.readFileSync('outputs/admin-sync-repair-20261108/live-receipts.json','utf8'));
  const f=fixture({realDb:db});f.control.userId=backup.actor;f.load('@/lib/offline/syncIdentity').setSyncIdentity(backup.actor);
  for(const [table,rows] of Object.entries(backup.tables))if(db.tables.some(t=>t.name===table))await db.table(table).bulkPut(rows);
  await db.syncQueue.bulkPut(backup.records);
  for(const receipt of result.receipts)f.remote.set('sync_repair_receipts:'+receipt.id,receipt);
  const oldPayments=await db.payments.count(),oldSales=await db.sales.count(),alreadyDownloaded=Boolean(await db.sales.get(result.newSale.id));
  const repair=f.load('@/lib/offline/confirmedSyncRepairs').applyConfirmedSyncRepairs;
  assert.equal(await repair(()=>{}),31,'all original 21 errors and 10 dependencies acknowledge the exact server receipts');
  assert.equal((await db.syncQueue.toArray()).filter(r=>r.status!=='synced').length,backup.records.length-31);
  assert.equal((await db.sales.get('0c860471-0626-472b-baf1-9fd410af0244')).total,52);
  assert.equal((await db.sales.get(result.newSale.id)).total,468);
  assert.equal(await db.sales.count(),oldSales+(alreadyDownloaded?0:1));assert.equal(await db.payments.count(),oldPayments,'local existing payment is rebound, never collected again');
  const canonical=f.load('@/domain/seller-operation/journeyPeriod').canonicalCommercialRows;
  const paid=canonical((await db.payments.toArray()).filter(p=>p.visit_id===result.newSale.visit_id));assert.equal(paid.length,1);assert.equal(paid[0].amount,468);
  const newItems=canonical((await db.saleItems.toArray()).filter(i=>i.sale_id===result.newSale.id&&!i.deleted_at&&!i.superseded_by));
  assert.equal(newItems.length,6);assert.equal(newItems.reduce((s,i)=>s+i.subtotal,0),468);
  assert.equal((await db.saleItems.get('6da7b080-21e1-4d61-8d14-884509cfd0aa')).quantity,4);
  assert.equal(await repair(()=>{}),0);assert.equal(f.writes.length,0);
  console.log('PASS: exact real-backup dry-run receipts reconcile 31 intents once; old 52-peso sale unchanged, independent 468-peso sale with six products, existing payment preserved and no device financial writes.');
 }finally{await db.delete();}}
run().catch(e=>{console.error(e);process.exitCode=1;});
