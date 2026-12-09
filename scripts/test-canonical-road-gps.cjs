const fs=require('node:fs'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {fixture}=require('./test-sync-recovery.cjs');
async function run(){const {PGlite}=await import('@electric-sql/pglite'),db=new PGlite();
const admin=randomUUID(),seller=randomUUID(),other=randomUUID(),op=randomUUID(),route=randomUUID(),a=randomUUID(),b=randomUUID();try{
 const source=fs.readFileSync('scripts/test-road-route-postgres.cjs','utf8');const setup=source.slice(source.indexOf('await db.exec(`'),source.indexOf('const day='));
 await new (Object.getPrototypeOf(async function(){}).constructor)('db','fs','admin','seller','other','op','route','a','b',setup)(db,fs,admin,seller,other,op,route,a,b);
 await db.exec('create table prospects(id uuid,store_id uuid,prospectist_user_id uuid,suggested_route_id uuid,status text,trial_decision text,deleted_at timestamptz,latitude double precision,longitude double precision)');
 await db.exec(fs.readFileSync('supabase/migrations/20261105151748_canonical_prospect_road_gps.sql','utf8'));
 const day=(await db.query("select (clock_timestamp() at time zone 'America/Mexico_City')::date::text d")).rows[0].d;
 const actor=async id=>{await db.exec('reset role');await db.query("select set_config('test.actor',$1,false)",[id]);await db.exec('set role authenticated');};
 const claim=async()=>{await db.exec('reset role');await db.exec('delete from sync_private.road_route_usage');await actor(seller);return (await db.query('select road_route_context($1,$2,$3,$4,$5,$6::uuid[]) r',[route,seller,op,day,'prospector','{'+a+','+b+'}'])).rows[0].r;};
 const prospect=async(who,rt=route,deleted=null)=>{await db.exec('reset role');await db.query("insert into prospects values($1,$2,$3,$4,'EN_PRUEBA',null,$5,$6,$7)",[randomUUID(),b,who,rt,deleted,20.91704,-89.6466872]);};
 await prospect(other);assert.equal((await claim()).stops[1].position,null,'never borrow another prospectist GPS');
 await prospect(seller,randomUUID());assert.equal((await claim()).stops[1].position,null,'never borrow another route GPS');
 await prospect(seller,route,new Date().toISOString());assert.equal((await claim()).stops[1].position,null,'ignore deleted prospect');
 await prospect(seller);let context=await claim();assert.deepEqual(context.stops[1].position,[20.91704,-89.6466872]);
 await db.exec('reset role');await db.query("insert into visits values($1,$2,$3,$4,$5,'cerrada',now(),now(),now(),null,null)",[randomUUID(),seller,op,a,route]);
 context=await claim();assert.equal(context.stops[0].locked,'completed','mid-route visit stays locked');
 const {calculateRoadRoute}=await import('../server/road-routing.js');const road=await calculateRoadRoute(context,[20.92,-89.65],async(url,payload)=>{
  assert.ok(url.includes('/directions/'));const coords=payload.coordinates;return {features:[{geometry:{type:'LineString',coordinates:coords},properties:{segments:coords.slice(1).map(()=>({distance:100,duration:60})),way_points:coords.map((_,i)=>i)}}]};});
 const f=fixture(),model=f.load('@/features/routes/roadRouteModel'),map=f.load('@/features/routes/routeMapModel');
 const scope={routeId:route,sellerId:seller,operatorId:op,workDate:day,mode:'prospector'},dto={...road,...scope};
 assert.ok(model.validRoadRoute(dto,scope,[{storeId:a,position:[20.96,-89.65]},{storeId:b,position:[20.91704,-89.6466872]}]),'real SQL -> engine -> phone validation accepts prospect fallback mid-route');
 assert.deepEqual(road.storeIds,[a,b]);assert.equal(road.segments[0].toStoreId,b);assert.equal(road.segments[0].kind,'prospect');
 const loc=(id,latitude,is_primary=true,deleted_at=null)=>({id,latitude,longitude:-89.65,is_primary,deleted_at});
 assert.equal(map.selectRouteMapLocation([loc('z',20),loc('a',21),loc('0',22,true,'deleted')]).id,'a','same stable primary tie-break as SQL');
 assert.equal(map.selectRouteMapLocation([loc('a',200),loc('b',20,false)]).id,'b','use valid secondary rather than invalid primary');
 await db.exec('reset role');await db.query('insert into store_locations values($1,$2,20.93,-89.66,false,null)',[randomUUID(),b]);assert.deepEqual((await claim()).stops[1].position,[20.93,-89.66],'valid store location takes precedence');
 assert.equal((await db.query('select count(*)::int n from visits')).rows[0].n,1,'no operational writes by routing');
 console.log('PASS canonical GPS: scoped prospect fallback, deleted/foreign exclusion, store precedence, deterministic valid map location, completed visit locks and real SQL/engine/phone DTO round trip.');
 }finally{await db.close();}}
run().catch(e=>{console.error(e);process.exitCode=1});
