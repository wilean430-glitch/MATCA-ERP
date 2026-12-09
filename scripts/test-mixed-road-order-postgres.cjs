const fs=require('node:fs'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
async function run(){const {PGlite}=await import('@electric-sql/pglite'),db=new PGlite();
 const admin=randomUUID(),seller=randomUUID(),other=randomUUID(),op=randomUUID(),route=randomUUID(),a=randomUUID(),b=randomUUID();
 try{
  const source=fs.readFileSync('scripts/test-road-route-postgres.cjs','utf8');const setup=source.slice(source.indexOf('await db.exec(`'),source.indexOf('const day='));
  await new (Object.getPrototypeOf(async function(){}).constructor)('db','fs','admin','seller','other','op','route','a','b',setup)(db,fs,admin,seller,other,op,route,a,b);
  await db.exec(fs.readFileSync('supabase/migrations/20261104222354_mixed_prospector_road_order.sql','utf8'));
  await db.exec('create trigger guard_prospector_itinerary before insert or update on prospector_day_itineraries for each row execute function sync_private.guard_prospector_itinerary();grant insert,update on prospector_day_itineraries to authenticated;');
  const day=(await db.query("select (clock_timestamp() at time zone 'America/Mexico_City')::date::text d")).rows[0].d;
  const actor=async id=>{await db.exec('reset role');await db.query("select set_config('test.actor',$1,false)",[id]);await db.exec('set role authenticated');};
  await actor(seller);await db.query('insert into prospector_day_itineraries(route_id,seller_id,operator_id,work_date,store_ids) values($1,$2,$3,$4,$5)',[route,seller,op,day,[b,a]]);
  assert.deepEqual((await db.query('select store_ids from prospector_day_itineraries')).rows[0].store_ids,[b,a],'prospect can precede a route store');
  const update=(ids,revision=1)=>db.query('update prospector_day_itineraries set store_ids=$1,expected_revision=$2 returning revision',[ids,revision]);
  await db.exec('reset role');await db.query('insert into prospector_route_controls(route_id,seller_id,can_optimize,pinned_store_ids) values($1,$2,true,$3)',[route,seller,[a]]);
  await actor(seller);await assert.rejects(update([a,b]),{code:'PT409'},'pin stays at mixed-order position, not regrouped baseline');
  await db.exec('reset role');await db.exec("update prospector_route_controls set pinned_store_ids='{}'");
  await db.query("insert into visits(id,seller_id,operator_id,store_id,route_id,status,arrival_at,created_at) values($1,$2,$3,$4,$5,'en_curso',now(),now())",[randomUUID(),seller,op,b,route]);
  await actor(seller);await assert.rejects(update([a,b]),{code:'PT409'},'current prospect remains locked');
  await db.exec('reset role');await db.exec("update visits set status='cerrada',departure_at=now()");await actor(seller);await assert.rejects(update([a,b]),{code:'PT409'},'completed prospect remains locked');
  await db.exec('reset role');await db.exec('delete from visits');await actor(seller);assert.equal((await update([a,b])).rows[0].revision,2);
  await assert.rejects(update([b,a]),{code:'PT409'});await assert.rejects(update([a,a],2),{code:'PT409'});
  await actor(other);await assert.rejects(update([b,a],2),{code:'42501'});
  await db.exec('reset role');assert.equal((await db.query('select count(*)::int n from route_stores')).rows[0].n,1);
  console.log('PASS mixed road order: prospect before store accepted; exact membership, original pin/current/completed positions, CAS and actor boundaries retained; fixed routes unchanged.');
 }finally{await db.close();}}
run().catch(e=>{console.error(e);process.exitCode=1});
