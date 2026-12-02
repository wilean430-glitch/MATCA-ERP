// Entirely offline: synthetic rows in isolated PostgreSQL/PGlite.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {fixture}=require('./test-journey-liquidation-connection-postgres.cjs');
const base=path.resolve(__dirname,'..');
async function run(){
 const f=await fixture();let checks=0;
 const owner=()=>f.db.exec('reset role');
 const hash=async id=>{await owner();return (await f.q('select md5(sync_private.historical_liquidation_evidence($1)::text) h',[id]))[0].h;};
 const record=async(id,h,batch='test-historical-batch',note='Administración confirma la recepción histórica y sus diferencias; no repetir movimientos.')=>{
  await owner();return f.q('select sync_private.record_historical_liquidation($1,$2,$3,$4)',[id,h,batch,note]);
 };
 const unchanged=async()=>{await owner();return JSON.stringify((await f.q(`select jsonb_build_object(
 'base',$1::jsonb,'sales',(select jsonb_agg(to_jsonb(x) order by id) from sales x),
 'payments',(select jsonb_agg(to_jsonb(x) order by id) from payments x),
 'movements',(select jsonb_agg(to_jsonb(x) order by id) from movements x),
 'operatorMovements',(select jsonb_agg(to_jsonb(x) order by id) from operator_inventory_movements x),
 'journeys',(select jsonb_agg(to_jsonb(x) order by id) from seller_journeys x)) v`,[await f.snapshot()]))[0].v);};
 try{
  await owner();await f.db.exec(`create function sync_private.has_role(text[]) returns boolean language sql stable as $$select auth.uid()='${f.admin}'::uuid$$;`);
  await f.db.exec(fs.readFileSync(path.join(base,'supabase/patches/historical_liquidation_reconciliation.sql'),'utf8'));
  await f.db.exec(fs.readFileSync(path.join(base,'supabase/patches/historical_liquidation_read_integration.sql'),'utf8'));
  await f.actor(f.admin);await f.load(10);await f.load(99,'2026-02-01T10:00:00Z');
  const ids=[];for(let i=2;i<=14;i++)ids.push(await f.closure(10,null,`2026-01-${String(i).padStart(2,'0')}T10:00:00Z`,`2026-01-${String(i).padStart(2,'0')}T18:00:00Z`));
  assert.equal((await f.preview(ids.at(-1))).relatedLiquidations.length,12);checks++;
  // Existing financial data is preserved byte-for-byte, not just row counts.
  await owner();await f.q("insert into sales(id,total,seller_id,visit_id) values(gen_random_uuid(),112,$1,null)",[f.seller]);
  await f.q("insert into payments(id,amount,seller_id) values(gen_random_uuid(),112,$1)",[f.seller]);
  const hashes=[];for(const id of ids)hashes.push(await hash(id));
  const before=await unchanged();
  await f.actor(f.seller);await assert.rejects(record(ids[0],hashes[0]),{code:'42501'});checks++;
  await f.actor(f.admin);await assert.rejects(f.q('select sync_private.record_historical_liquidation($1,$2,$3,$4)',[ids[0],hashes[0],'test-historical-batch','Administración confirma que ya recibió y revisó esta entrega.']),{code:'42501'});checks++;
  await owner();await assert.rejects(record(ids[0],'0'.repeat(32)),{code:'PT409'});assert.equal(await unchanged(),before);checks++;
  await f.db.exec('begin isolation level serializable');
  for(let i=0;i<ids.length;i++)await record(ids[i],hashes[i]);
  await f.db.exec('commit');assert.equal(await unchanged(),before);checks++;
  assert.equal((await f.q('select count(*)::int n from liquidation_historical_reconciliations'))[0].n,13);checks++;
  for(let i=0;i<ids.length;i++)await record(ids[i],hashes[i]);
  assert.equal((await f.q('select count(*)::int n from liquidation_historical_reconciliations'))[0].n,13);assert.equal(await unchanged(),before);checks++;
  await assert.rejects(record(ids[0],hashes[0],'other-batch'),{code:'PT409'});checks++;
  await assert.rejects(f.q('update liquidation_historical_reconciliations set attestation=$1 where closure_id=$2',['Cambiar comprobante',ids[0]]),{code:'PT409'});checks++;
  await assert.rejects(f.q('delete from liquidation_historical_reconciliations where closure_id=$1',[ids[0]]),{code:'PT409'});checks++;
  await f.actor(f.admin);const done=await f.preview(ids[0]);assert.equal(done.ready,false);assert.ok(done.issues.some(i=>i.code==='HISTORICALLY_RECONCILED'));checks++;
  const stockBefore=await unchanged();await f.actor(f.admin);await assert.rejects(f.confirm(ids[0],await f.packet(ids[0])),{code:'PT409'});assert.equal(await unchanged(),stockBefore);checks++;
  await f.actor(f.seller);assert.deepEqual((await f.q('select read_historical_liquidations($1) r',[ids]))[0].r,[]);checks++;
  await f.actor(f.admin);assert.equal((await f.q('select read_historical_liquidations($1) r',[ids]))[0].r.length,13);checks++;
  const later=await f.closure(10,null,'2026-01-15T10:00:00Z','2026-01-15T18:00:00Z');
  assert.equal((await f.preview(later)).relatedLiquidations.length,0);assert.equal((await f.preview(later)).ready,true);checks++;
  // A normal future close still performs exactly one legitimate stock return.
  const packet=await f.packet(later);await f.confirm(later,packet);
  assert.equal((await f.q('select current_stock from products where id=$1',[f.product]))[0].current_stock,'110.00');checks++;
  assert.equal((await f.q("select current_quantity from seller_load_items where current_quantity=99" )).length,1);checks++;
  // Active/no closure and already received are explicitly excluded.
  await assert.rejects(record(later,await hash(later)),{code:'PT409'});checks++;
  await f.actor(f.admin);const active=await f.closure(0,null,'2026-01-16T10:00:00Z','2026-01-16T18:00:00Z');
  await owner();await f.q("update seller_journeys set status='active' where id=(select journey_id from route_closures where id=$1)",[active]);
  await assert.rejects(record(active,await hash(active)),{code:'PT409'});checks++;
  await f.actor(f.admin);const a=await f.closure(0,null,'2026-01-17T10:00:00Z','2026-01-17T18:00:00Z');
  const b=await f.closure(0,null,'2026-01-18T10:00:00Z','2026-01-18T18:00:00Z');
  const ah=await hash(a),batchBefore=await unchanged();await f.db.exec('begin isolation level serializable');
  await record(a,ah);await assert.rejects(record(b,'0'.repeat(32)),{code:'PT409'});await f.db.exec('rollback');
  assert.equal((await f.q('select count(*)::int n from liquidation_historical_reconciliations'))[0].n,13);
  assert.equal(await unchanged(),batchBefore);checks++;
  // Commercial evidence changing after review must invalidate the packet.
  await owner();const visit=(await f.q("insert into visits(id,seller_id,operator_id,arrival_at) values(gen_random_uuid(),$1,$2,'2026-01-17T12:00:00Z') returning id",[f.seller,f.op]))[0].id;
  const sale=(await f.q('insert into sales(id,total,seller_id,visit_id) values(gen_random_uuid(),14,$1,$2) returning id',[f.seller,visit]))[0].id;
  const old=await hash(a);await f.q('update sales set total=28 where id=$1',[sale]);assert.notEqual(await hash(a),old);
  await assert.rejects(record(a,old),{code:'PT409'});checks++;
  console.log(`PASS ${checks} checks: no financial/inventory changes, replay, permissions, immutable evidence, old return blocked, future normal close and later load preserved.`);
 } finally{await f.db.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1});
