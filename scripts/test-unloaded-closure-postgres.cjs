const assert=require('node:assert/strict'),fs=require('node:fs'),{randomUUID}=require('node:crypto');
async function run(){
 const {PGlite}=await import('@electric-sql/pglite');const db=new PGlite();
 try{
  await db.exec(`create table public.route_closures(id uuid primary key,seller_load_id uuid not null,
   journey_id uuid,operator_id uuid,seller_id uuid,sync_manifest jsonb,started_at timestamptz,closed_at timestamptz);`);
  const ids=Array.from({length:4},()=>randomUUID()),[seller,operator,journey,load]=ids;
  await db.query('insert into route_closures(id,seller_load_id,seller_id) values($1,$2,$3)',[randomUUID(),load,seller]);
  await db.exec(fs.readFileSync('scripts/fixtures/migrations/20261128191716_audit_journey_closure_without_load.sql','utf8'));
  const start='2026-11-28T15:00:00Z',end='2026-11-28T18:00:00Z';
  const manifest={contract:'journey-v1',sellerId:seller,operatorId:operator,startedAt:start,finishedAt:end};
  const insert=(m,j=journey,op=operator,rawStart=start,rawEnd=end)=>db.query('insert into route_closures values($1,null,$2,$3,$4,$5,$6,$7)',[randomUUID(),j,op,seller,m,rawStart,rawEnd]);
  await insert(manifest);
  for(const bad of [null,{}, {...manifest,contract:'unknown'}, {...manifest,sellerId:randomUUID()}, {...manifest,operatorId:randomUUID()}, {...manifest,finishedAt:start}]) await assert.rejects(insert(bad),{code:'23514'});
  await assert.rejects(insert(manifest,null),{code:'23514'});await assert.rejects(insert(manifest,journey,null),{code:'23514'});
  await insert(manifest,journey,operator,'2026-11-28T15:00:00.000987Z','2026-11-28T18:00:00.000987Z');
  await assert.rejects(insert(manifest,journey,operator,'2026-11-28T15:00:00.001Z'),{code:'23514'});
  assert.equal((await db.query('select count(*)::int n from route_closures')).rows[0].n,3,'existing loaded closure is preserved and server microseconds match the established manifest contract');
  console.log('PASS: actual migration allows scoped complete no-load evidence, rejects NULL/partial/wrong identity and preserves loaded history.');
 }finally{await db.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
