require('fake-indexeddb/auto');
const assert=require('node:assert/strict'),fs=require('node:fs'),{randomUUID}=require('node:crypto');
const {makeDb}=require('./test-sync-durability.cjs'),{fixture}=require('./test-sync-recovery.cjs');
async function run(){
 const db=makeDb();await db.delete();await db.open();
 try{
  const f=fixture({realDb:db}),repo=f.load('@/lib/offline/localSalesRepository');
  const sale=randomUUID(),remote=randomUUID(),product=randomUUID(),detail=randomUUID(),operator=randomUUID();
  await db.sales.put({id:sale,local_id:sale,remote_id:remote,seller_id:f.control.userId,seller_operator_id:operator,sync_status:'synced'});
  await db.saleItems.put({id:detail,local_id:detail,remote_id:detail,sale_id:remote,product_id:product,quantity:4,unit_price:13,subtotal:52,sync_status:'synced',server_updated_at:'2026-11-01T00:00:00Z'});
  await repo.saveLocalSaleItem({id:'sale_item:'+sale+':'+product,sale_id:sale,product_id:product,quantity:3,unit_price:13,subtotal:39});
  assert.equal(await db.saleItems.count(),1,'a synthetic form ID cannot duplicate its acknowledged remote product');
  assert.equal((await db.saleItems.get(detail)).quantity,3);assert.equal((await db.saleItems.get(detail)).remote_id,detail);
  await db.saleItems.put({id:'ambiguous',local_id:'ambiguous',sale_id:sale,product_id:product,quantity:2,sync_status:'pending'});
  await assert.rejects(()=>repo.saveLocalSaleItem({id:detail,sale_id:sale,product_id:product,quantity:1}),/dos partidas/);
  assert.equal((await db.saleItems.get(detail)).quantity,3);
  await db.saleItems.delete('ambiguous');
  f.remote.set('products:'+product,{id:product,name:'Natural',owner_operator_id:operator,current_stock:50});
  f.remote.set('operator_inventory_stock:'+product,{product_id:product,owner_operator_id:operator,custodian_operator_id:operator,quantity:4});
  const check=f.load('@/lib/offline/directWarehouseAvailability').assertDirectWarehouseAvailability;
  await db.saleItems.update(detail,{quantity:12});
  await assert.rejects(()=>check(sale,operator),/Disponible confirmado: 4/);
  f.remote.get('operator_inventory_stock:'+product).quantity=20;
  const movement=randomUUID();await db.warehouseMovements.put({id:movement,local_id:movement,product_id:product,operator_id:operator,delta:-10,sync_status:'error'});
  await assert.rejects(()=>check(sale,operator),/Disponible confirmado: 10/);
  f.remote.set('warehouse_movements:'+movement,{id:movement});await check(sale,operator);
  await db.products.put({id:product,local_id:product,owner_operator_id:operator,current_stock:2,sync_status:'synced'});
  f.remote.get('products:'+product).current_stock=77;f.remote.get('operator_inventory_stock:'+product).quantity=77;
  const queueBefore=JSON.stringify(await db.syncQueue.toArray());
  await check(sale,operator,{refreshLocal:true});
  assert.equal((await db.products.get(product)).current_stock,77,'closing refreshes stale local stock from 2 to 77 without another sale or payment');
  assert.equal(JSON.stringify(await db.syncQueue.toArray()),queueBefore,'stock projection does not queue an inventory adjustment');
  const q=(await db.syncQueue.toArray()).find(r=>r.entityName==='sale_item');
  const old=await db.saleItems.get(detail),receipt=randomUUID(),confirmed={...old,quantity:3,sync_status:'synced'};
  f.remote.set('sync_repair_receipts:'+receipt,{id:receipt,actor_user_id:f.control.userId,packet:{intents:[{entityName:q.entityName,localId:q.localId,payload:q.payload,revision:q.revision??0,confirmedPayload:{...q.payload,quantity:3}}],rows:[{table:'saleItems',localId:detail,expected:old,confirmed}]}});
  const repair=f.load('@/lib/offline/confirmedSyncRepairs').applyConfirmedSyncRepairs;
  await db.saleItems.update(detail,{quantity:13});
  assert.equal(await repair(()=>{}),0,'newer financial edits cannot be overwritten by an old receipt');
  await db.saleItems.put(old);assert.equal(await repair(()=>{}),1);
  assert.equal((await db.saleItems.get(detail)).quantity,3);assert.equal((await db.syncQueue.get(q.id)).status,'synced');
  assert.equal(await repair(()=>{}),0,'receipt replay does not charge or debit twice');
  assert.equal(await db.recoverySnapshots.count(),1,'the original local data is retained in the audit');
  assert.equal(f.writes.length,0,'reconciliation never issues financial writes from the device');
 }finally{await db.delete();}
 const {PGlite}=await import('@electric-sql/pglite');const pg=new PGlite();
 try{await pg.exec(`create role authenticated;create role anon;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;grant usage on schema auth to authenticated;`);
  await pg.exec(fs.readFileSync('supabase/migrations/20261108150551_sync_repair_receipts.sql','utf8'));
  const actor=randomUUID(),other=randomUUID();await pg.query('insert into auth.users values($1),($2)',[actor,other]);
  await pg.query("insert into sync_repair_receipts(actor_user_id,repair_key,packet) values($1,'one','{}'),($2,'two','{}')",[actor,other]);
  await pg.query("select set_config('request.jwt.claim.sub',$1,false)",[actor]);await pg.exec('set role authenticated');
  assert.equal((await pg.query('select * from sync_repair_receipts')).rows.length,1);
  await assert.rejects(()=>pg.query("update sync_repair_receipts set packet='{}'"),{code:'42501'});
  await pg.exec('reset role;set role anon');await assert.rejects(()=>pg.query('select * from sync_repair_receipts'),{code:'42501'});
 }finally{await pg.close();}
 console.log('PASS: remote/synthetic item identity, conflicting aliases preserved, authoritative warehouse balances and outstanding debits, exact guarded reconciliation, no repeat financial writes, owner-only receipt RLS and no client writes.');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
