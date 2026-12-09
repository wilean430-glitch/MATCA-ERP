// Embedded PostgreSQL only. No Supabase client, credentials or network calls.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const patchFile = 'supabase/migrations/20261207191606_visit_recoveries_combined_compatible.sql';
const fixture = require('./fixtures/reprogramming/hosted-functions.json');

async function run() {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  const admin = randomUUID(), seller = randomUUID(), other = randomUUID(), op = randomUUID(), route = randomUUID();
  const storeIds = Array.from({ length: 5 }, randomUUID);
  const passed = [];
  async function check(name, action) { await action(); passed.push(name); console.log('PASS ' + name); }
  const patch = fs.readFileSync(patchFile, 'utf8');
  const actor = async id => {
    await db.exec('reset role');
    await db.query("select set_config('test.actor',$1,false)", [id ?? '']);
    await db.exec('set role authenticated');
  };
  try {
    const baseline = fs.readFileSync('scripts/test-prospector-itinerary-postgres.cjs', 'utf8');
    const setup = baseline.slice(baseline.indexOf(' await db.exec(`'), baseline.indexOf(' const actor='));
    await new (Object.getPrototypeOf(async function () {}).constructor)(
      'db','fs','randomUUID','admin','seller','other','op','route','storeIds',setup
    )(db, fs, randomUUID, admin, seller, other, op, route, storeIds);
    await db.exec(`alter table visits add column final_outcome text;
      alter table stores add column code text;
      alter table routes add column name text;
      alter table route_stores add column visit_cycle_start_date date;
      alter table user_profiles add column display_name text,add column full_name text;
      create table store_locations(id uuid,store_id uuid,deleted_at timestamptz);
      create table seller_journeys(id uuid,status text,deleted_at timestamptz);
      create table sales(id uuid,total numeric);
      create table collections(id uuid,amount numeric);
      create table inventory(id uuid,quantity integer);
      create table sync_private.route_combinations(id uuid,seller_id uuid,operator_id uuid,work_date date,
        primary_route_id uuid,name text,stops jsonb,status text,created_at timestamptz,journey_id uuid);
      alter table sync_private.route_combinations enable row level security;
      revoke all on sync_private.route_combinations from public,anon,authenticated;
      grant select on store_locations,seller_journeys to authenticated;`);
    const calendar = fs.readFileSync('supabase/migrations/20261021193511_explicit_route_visit_calendar.sql','utf8');
    await db.exec(calendar.slice(calendar.indexOf('create or replace function sync_private.next_route_date'), calendar.indexOf('create table public.route_visit_calendar_audit')));
    const byName = name => fixture.functions.find(r => r.proname === name);
    for (const name of ['combination_manager','combination_person','combination_base_owns_route','owns_prospector_route',
      'combination_base_trial_date','trial_visit_date','combination_base_day_stores','prospector_day_stores','guard_prospect_trial_review']) {
      const r = byName(name);
      assert.equal(createHash('sha256').update(r.definition).digest('hex'),r.sha256,'Captured contract integrity: '+name);
      await db.exec(r.definition);
      await db.exec(`revoke all on function sync_private.${name}(${r.arguments}) from public,anon; grant execute on function sync_private.${name}(${r.arguments}) to authenticated;`);
    }
    const dayDefinition = byName('prospector_day_stores').definition;
    const trialDefinition = byName('trial_visit_date').definition;
    const functionBody = async name => (await db.query('select prosrc from pg_proc where proname=$1',[name])).rows[0].prosrc;
    const previousDayBody = await functionBody('prospector_day_stores');
    const previousTrialBody = await functionBody('trial_visit_date');
    await check('unknown server contract aborts the entire migration without partial installation', async () => {
      await db.exec(dayDefinition.replace('declare p sync_private.route_combinations%rowtype; op uuid;', 'declare p sync_private.route_combinations%rowtype; op uuid; unexpected boolean;'));
      await assert.rejects(db.exec(patch), /lector de rutas cambió/);
      await db.exec('rollback');
      const r = (await db.query("select to_regclass('public.visit_recoveries') recovery,to_regprocedure('sync_private.recovery_previous_day_stores(uuid,uuid,date)') backup")).rows[0];
      assert.equal(r.recovery,null); assert.equal(r.backup,null);
      await db.exec(dayDefinition);
    });
    await db.exec(patch);
    await check('normal and combined implementations survive byte for byte', async () => {
      assert.equal(await functionBody('recovery_previous_day_stores'),previousDayBody);
      assert.equal(await functionBody('recovery_previous_trial_date'),previousTrialBody);
    });
    const today = (await db.query("select (clock_timestamp() at time zone 'America/Mexico_City')::date::text d")).rows[0].d;
    const day = offset => new Date(Date.parse(today+'T12:00:00Z')+offset*86400000).toISOString().slice(0,10);
    const weekday = d => ['domingo','lunes','martes','miercoles','jueves','viernes','sabado'][new Date(d+'T12:00:00Z').getUTCDay()];
    const target = randomUUID(), nextRoute = randomUUID(), combinedPrimary = randomUUID(), combo = randomUUID();
    const addRoute = async (id,d) => db.query('insert into routes(id,owner_operator_id,default_seller_id,visit_day,is_active,name) values($1,$2,$3,$4,true,$5)',[id,op,seller,weekday(d),'Ruta ficticia']);
    await db.query('update routes set visit_day=$1 where id=$2',[weekday(day(-1)),route]);
    await addRoute(target,today); await addRoute(nextRoute,day(1)); await addRoute(combinedPrimary,day(-2));
    for (const table of ['sales','collections','inventory']) await db.query(`insert into ${table} values($1,17)`,[randomUUID()]);
    const businessSnapshot = async () => {
      await db.exec('reset role');
      const data = {};
      for (const table of ['route_stores','routes','sales','collections','inventory'])
        data[table]=(await db.query(`select to_jsonb(t) value from ${table} t order by to_jsonb(t)::text`)).rows;
      return JSON.stringify(data);
    };
    const originalBusiness = await businessSnapshot();
    const source = { seller_id:seller,operator_id:op,store_id:storeIds[0],source_route_id:route,
      source_date:day(-1),source_visit_id:null,reason:'not_reached',proposed_date:today,note:'Ejemplo aislado' };
    const request = async (p=source) => (await db.query('select to_jsonb(public.request_visit_recovery($1::jsonb)) r',[JSON.stringify(p)])).rows[0].r;
    const review = async (r, decision='approved', date=today, rt=target, note='Revisión ficticia') =>
      (await db.query('select to_jsonb(public.review_visit_recovery($1,$2,$3,$4,$5,$6)) r',[r.id,r.revision,decision,date,rt,note])).rows[0].r;
    const due = async (rt=target,d=today,person=seller) => (await db.query('select * from sync_private.prospector_day_stores($1,$2,$3)',[rt,person,d])).rows;
    const snapshot = async () => (await db.query('select public.visit_recovery_snapshot() r')).rows[0].r;
    await actor(seller); let r;
    await check('prospectist requests once; identical response-loss retry returns the same request',async () => {
      r=await request(); assert.equal(r.status,'pending'); assert.equal((await request()).id,r.id);
      assert.equal((await snapshot()).requests.length,1);
      assert.equal(Number((await db.query('select count(*) n from visit_recovery_audit')).rows[0].n),0,'audit is supervisor-only');
      await assert.rejects(request({...source,note:'Different payload'}),{code:'PT409'});
      await assert.rejects(review(r),{code:'42501'});
    });
    await check('other accounts and operators cannot read or propose this recovery',async () => {
      await actor(other); assert.equal((await snapshot()).requests.length,0);
      await assert.rejects(request(),{code:'42501'});
      await actor(seller);
      await assert.rejects(request({...source,store_id:storeIds[1],operator_id:randomUUID()}),{code:'42501'});
      await assert.rejects(db.query('select * from sync_private.prospector_day_stores($1,$2,$3)',[route,other,day(-1)]),{code:'42501'});
    });
    await actor(admin); let approved;
    await check('supervisor approval is revision-checked and an identical retry never duplicates audit',async () => {
      await assert.rejects(review(r,'approved',today,route),{code:'23514'});
      approved=await review(r); assert.equal(approved.revision,2);
      assert.equal((await review(r)).revision,2);
      assert.equal(Number((await db.query('select count(*) n from visit_recovery_audit')).rows[0].n),2);
      await assert.rejects(review(r,'approved',today,target,'Changed note'),{code:'PT409'});
    });
    await actor(seller);
    await check('approved stop appears exactly once, only on its date and destination',async () => {
      assert.equal((await due()).filter(d=>d.store_id===storeIds[0]).length,1);
      assert.equal((await due(target,day(1))).some(d=>d.store_id===storeIds[0]),false);
      assert.equal((await due(route,today)).some(d=>d.store_id===storeIds[0]),false);
      await assert.rejects(db.query('delete from visit_recoveries where id=$1',[r.id]),{code:'42501'});
    });
    await db.exec('reset role');
    const comboStops = [
      {store_id:storeIds[1],stop_kind:'route',combination_sources:[{route_id:route,source_date:day(-1),kind:'route'}]},
      {store_id:storeIds[3],stop_kind:'prospect',combination_sources:[{route_id:route,source_date:day(-1),kind:'prospect'}]},
      {store_id:storeIds[2],stop_kind:'route',combination_sources:[{route_id:route,source_date:day(-1),kind:'route'}]},
    ];
    await db.query('insert into sync_private.route_combinations values($1,$2,$3,$4,$5,$6,$7,$8,clock_timestamp(),null)',
      [combo,seller,op,today,combinedPrimary,'Combinada ficticia',JSON.stringify(comboStops),'confirmed']);
    await check('combined off-weekday primary route is offered for its exact date only',async () => {
      await actor(admin);
      const combos=(await snapshot()).routes.filter(rt=>rt.work_date===today);
      assert.equal(combos.length,1); assert.equal(combos[0].id,combinedPrimary);
      assert.equal((await db.query('select sync_private.recovery_route_on_day($1,$2,$3,$4) ok',[combinedPrimary,seller,op,today])).rows[0].ok,true);
      assert.equal((await db.query('select sync_private.recovery_route_on_day($1,$2,$3,$4) ok',[target,seller,op,today])).rows[0].ok,false);
      await review(approved,'approved',today,combinedPrimary);
      await actor(other); assert.equal((await snapshot()).routes.filter(rt=>rt.work_date).length,0);
    });
    await actor(seller);
    await check('mixed route/prospect/route order and extras persist without duplicated stores',async () => {
      const rows=await due(combinedPrimary);
      assert.deepEqual(rows.map(s=>s.store_id),[storeIds[1],storeIds[3],storeIds[2],storeIds[0]]);
      assert.deepEqual(rows.map(s=>Number(s.ordinal)),[1,2,3,4]);
      assert.equal((await due(target)).some(s=>s.store_id===storeIds[0]),false);
    });
    await check('audit is immutable and cannot be forged directly',async () => {
      await actor(admin);
      await assert.rejects(db.query('insert into visit_recovery_audit(recovery_id,operator_id,actor_id,confirmed_value) values($1,$2,$3,$4)',[r.id,op,admin,'{}']),{code:'42501'});
      await assert.rejects(db.exec('delete from visit_recovery_audit'),{code:'42501'});
      await assert.rejects(db.query('update visit_recoveries set seller_id=$1 where id=$2',[admin,r.id]),{code:'23514'});
    });
    const makeVisit = async (sid,rt,date,outcome,offset='-2 minutes') => {
      await db.exec('reset role'); const id=randomUUID();
      const arrival=date===today ? `case when $6::date is not null then clock_timestamp()+interval '${offset}' end` : `($6::date+time '12:00') at time zone 'America/Mexico_City'`;
      await db.query(`insert into visits(id,seller_id,operator_id,store_id,route_id,status,arrival_at,departure_at,created_at,final_outcome)
        values($1,$2,$3,$4,$5,'cerrada',${arrival},clock_timestamp(),clock_timestamp(),$7)`,[id,seller,op,sid,rt,date,outcome]);
      return id;
    };
    const visitDate = async id => (await db.query('select sync_private.trial_visit_date(v)::text d from visits v where id=$1',[id])).rows[0].d;
    await check('closed/absent/future attempts do not advance trial; combined logical date is preserved',async () => {
      const closed=await makeVisit(storeIds[3],combinedPrimary,today,'TIENDA_CERRADA');
      await actor(seller); assert.equal(await visitDate(closed),null);
      await db.exec('reset role'); await db.query("update visits set final_outcome='NO_ESTABA_TENDERO' where id=$1",[closed]);
      await actor(seller); assert.equal(await visitDate(closed),null);
      await db.exec('reset role'); await db.query("update visits set final_outcome='SIN_VENTA' where id=$1",[closed]);
      await actor(seller); assert.equal(await visitDate(closed),day(-1));
      const future=await makeVisit(storeIds[3],combinedPrimary,today,'VENTA_REALIZADA','1 day');
      await actor(seller); assert.equal(await visitDate(future),null);
    });
    await check('completed approved visit is recognized without inventing a sale',async () => {
      const completed=await makeVisit(storeIds[0],combinedPrimary,today,'TIENDA_CERRADA','0 seconds');
      await actor(admin);
      assert.equal((await snapshot()).requests.find(x=>x.id===r.id).completed_visit_id,null);
      await db.exec('reset role'); await db.query("update visits set final_outcome='SIN_VENTA' where id=$1",[completed]);
      await actor(admin); const row=(await snapshot()).requests.find(x=>x.id===r.id);
      assert.equal(row.completed_visit_id,completed);
      await assert.rejects(review(row,'cancelled',null,null),{code:'PT409'});
    });
    await check('recovery from a combined day retains the original prospect calendar through another missed attempt',async () => {
      await db.exec('reset role'); const trialStore=randomUUID(), trial=randomUUID();
      await db.query("insert into stores(id,owner_operator_id,name,operative_status,visit_frequency) values($1,$2,'Prospecto ficticio','activa','Quincenal')",[trialStore,op]);
      await db.query("insert into prospects(id,store_id,prospectist_user_id,status,first_sale_at,visit_day,suggested_route_id) values($1,$2,$3,'EN_PRUEBA',clock_timestamp()-interval '30 days',$4,$5)",[trial,trialStore,seller,weekday(day(-2)),route]);
      await db.query('insert into sync_private.route_combinations values($1,$2,$3,$4,$5,$6,$7,$8,clock_timestamp(),null)',
        [randomUUID(),seller,op,day(-1),combinedPrimary,'Combinada de ayer',JSON.stringify([
          {store_id:trialStore,stop_kind:'prospect',combination_sources:[{route_id:route,source_date:day(-2),kind:'prospect'}]},
        ]),'confirmed']);
      await actor(seller);
      const pending=await request({...source,store_id:trialStore,source_route_id:combinedPrimary});
      assert.equal(pending.prospect_id,trial); assert.equal(pending.calendar_date,day(-2));
      await actor(admin); const first=await review(pending,'approved',today,combinedPrimary);
      const closed=await makeVisit(trialStore,combinedPrimary,today,'TIENDA_CERRADA','0 seconds');
      await actor(seller);
      const again=await request({...source,store_id:trialStore,source_route_id:combinedPrimary,source_date:today,
        source_visit_id:closed,reason:'temporarily_closed',proposed_date:day(1)});
      assert.equal(again.calendar_date,day(-2),'second attempt retains first calendar slot');
      await actor(admin); await review(again,'approved',day(1),nextRoute);
      const firstProjection=(await snapshot()).requests.find(x=>x.id===first.id);
      assert.equal(firstProjection.continued_by_id,again.id); assert.equal(firstProjection.completed_visit_id,null);
      await actor(seller); assert.equal((await due(nextRoute,day(1))).filter(x=>x.store_id===trialStore).length,1);
    });
    await check('cancelled request stays in history and cannot be silently approved again',async () => {
      await actor(seller); const pending=await request({...source,store_id:storeIds[1]});
      await actor(admin); const cancelled=await review(pending,'cancelled',null,null);
      assert.equal((await review(pending,'cancelled',null,null)).revision,cancelled.revision);
      await assert.rejects(review(cancelled,'approved',today,combinedPrimary),{code:'PT409'});
      assert.equal((await snapshot()).requests.find(x=>x.id===pending.id).status,'cancelled');
    });
    await check('patch can be replayed without losing requests, reviews, audit or original readers',async () => {
      await db.exec('reset role');
      const before=(await db.query('select to_jsonb(r) r from visit_recoveries r order by id')).rows;
      const audits=(await db.query('select to_jsonb(a) a from visit_recovery_audit a order by id')).rows;
      await db.exec(patch);
      assert.deepEqual((await db.query('select to_jsonb(r) r from visit_recoveries r order by id')).rows,before);
      assert.deepEqual((await db.query('select to_jsonb(a) a from visit_recovery_audit a order by id')).rows,audits);
      assert.equal(await functionBody('recovery_previous_day_stores'),previousDayBody);
      assert.equal(await functionBody('recovery_previous_trial_date'),previousTrialBody);
    });
    await check('RLS enabled, anonymous denied, public RPCs do not elevate privileges',async () => {
      assert.equal((await db.query("select count(*)::int n from pg_class where oid in ('visit_recoveries'::regclass,'visit_recovery_audit'::regclass) and relrowsecurity")).rows[0].n,2);
      assert.equal((await db.query("select count(*)::int n from pg_proc where proname in ('request_visit_recovery','review_visit_recovery','visit_recovery_snapshot') and prosecdef")).rows[0].n,0);
      await db.exec('set role anon');
      await assert.rejects(db.exec('select public.visit_recovery_snapshot()'),{code:'42501'});
      await db.exec('reset role');
      assert.equal((await db.query("select has_function_privilege('anon','sync_private.recovery_combined_routes()','execute') allowed")).rows[0].allowed,false);
    });
    await check('routes, assignments, sales, collections and inventory remain identical',async () => {
      assert.equal(await businessSnapshot(),originalBusiness);
    });
    fs.mkdirSync('outputs/reprogramming-review',{recursive:true});
    fs.writeFileSync('outputs/reprogramming-review/database-results.json',JSON.stringify({
      passed:true,cases:passed,patch:patchFile,engine:'PGlite embedded PostgreSQL',
      hostedApplied:false,productionRowsRead:false,productionRowsChanged:false,
    },null,2));
    console.log(`PASS ${passed.length} isolated PostgreSQL cases; no hosted changes.`);
  } finally { await db.close(); }
}
run().catch(error => { console.error(error); process.exitCode=1; });
