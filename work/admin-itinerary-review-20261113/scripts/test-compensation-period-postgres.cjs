const fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const file=path.resolve('scripts/test-weekly-compensation-postgres.cjs');let source=fs.readFileSync(file,'utf8');
const anchor="const sql=fs.readFileSync('supabase/migrations/20261022041715_prospectist_weekly_compensation.sql','utf8');await db.exec(sql);";
if(!source.includes(anchor))throw Error('Ledger fixture changed');
const setup=`
const beforeDefinition=(await db.query("select pg_get_functiondef('sync_private.compensation_person(uuid,timestamptz)'::regprocedure) definition")).rows[0].definition;
await db.exec(beforeDefinition.replace('sync_private.compensation_person(', 'sync_private.compensation_person_baseline('));
await db.exec('grant execute on function sync_private.compensation_person_baseline(uuid,timestamptz) to authenticated');
const catalog=async()=>({policies:(await db.query('select * from pg_policies order by schemaname,tablename,policyname')).rows,
 constraints:(await db.query("select conname,pg_get_constraintdef(oid) definition from pg_constraint where connamespace='public'::regnamespace order by conname")).rows,
 triggers:(await db.query("select tgname,pg_get_triggerdef(oid) definition from pg_trigger where not tgisinternal order by tgname")).rows});
const dataFingerprint=async()=>{const result={};for(const name of ['sales','sale_items','prospectist_compensation_accounts','prospectist_compensation_rules','prospectist_commission_payments','prospectist_compensation_reconciliations'])result[name]=(await db.query("select md5(coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text)::text,'null')) digest from public."+name+" t")).rows[0].digest;return result};
const metaBefore=await catalog(),dataBefore=await dataFingerprint();
const periodSql=fs.readFileSync('supabase/migrations/20261108053243_compensation_period_read_optimization.sql','utf8');
await db.exec(periodSql);await db.exec(periodSql);
assert.deepEqual(await catalog(),metaBefore,'RLS, constraints and audit triggers unchanged');
assert.deepEqual(await dataFingerprint(),dataBefore,'Migration makes no business-row changes');
const helperMeta=(await db.query("select prosecdef,provolatile,has_function_privilege('anon',oid,'execute') anon_execute from pg_proc where oid='sync_private.compensation_sales(uuid,timestamptz,date)'::regprocedure")).rows[0];
assert.equal(helperMeta.prosecdef,false);assert.equal(helperMeta.provolatile,'s');assert.equal(helperMeta.anon_execute,false);
let comparisons=0;
`;
source=source.replace(anchor,anchor+setup);
const oldView="const view=async at=>(await db.query('select sync_private.compensation_person($1,$2) result',[seller,at])).rows[0].result;";
if(!source.includes(oldView))throw Error('View fixture changed');
source=source.replace(oldView,`const view=async at=>{const expected=(await db.query('select sync_private.compensation_person_baseline($1,$2) result',[seller,at])).rows[0].result;const actual=(await db.query('select sync_private.compensation_person($1,$2) result',[seller,at])).rows[0].result;assert.deepEqual(actual,expected,'Entire history and money unchanged at '+at);comparisons++;return actual;};`);
const finish="console.log('PASS: actual commission ledger";
if(!source.includes(finish))throw Error('Final fixture changed');
const stress=`
await db.exec('reset role');
await db.query(\`insert into public.sales(id,store_id,seller_id,seller_operator_id,sold_at,created_at,status,total,subtotal,discount_total)
select ('10000000-0000-4000-8000-'||lpad(g::text,12,'0'))::uuid,$1,$2,$3,'2026-09-01T18:00:00Z','2026-09-01T18:00:00Z','capturada',13,13,0 from generate_series(1,3000) g\`,[store,seller,op]);
await db.query(\`insert into public.sale_items(id,sale_id,quantity,unit_price,subtotal,discount_amount)
select ('20000000-0000-4000-8000-'||lpad(g::text,12,'0'))::uuid,('10000000-0000-4000-8000-'||lpad(g::text,12,'0'))::uuid,1,13,13,0 from generate_series(1,3000) g\`);
await actor(admin);
const fallback=await sale('2026-10-20',3);await db.query('update public.sales set sold_at=null where id=$1',[fallback]);
for(const at of ['2026-10-05T05:59:59Z','2026-10-19T05:59:59Z','2026-10-19T06:00:00Z','2026-10-22T04:00:00Z','2026-10-26T06:00:00Z'])await view(at);
const originalHistory=(await db.query('select count(*)::int n from sync_private.compensation_sales($1,$2)',[seller,'2026-10-22T04:00:00Z'])).rows[0].n;
const selectedHistory=(await db.query('select count(*)::int n from sync_private.compensation_sales($1,$2,$3)',[seller,'2026-10-22T04:00:00Z','2026-10-19'])).rows[0].n;
assert(originalHistory-selectedHistory>=3000,'Old full reader remains available; period reader avoids old detail');
const samples={before:[],after:[]};
for(let i=0;i<4;i++)for(const [name,fn]of [['before','compensation_person_baseline'],['after','compensation_person']]){const t=performance.now();await db.query('select sync_private.'+fn+'($1,$2)',[seller,'2026-10-22T04:00:00Z']);if(i)samples[name].push(performance.now()-t)}
for(const user of [seller,supervisor,other]){await actor(user);await view('2026-10-22T04:00:00Z')}
await db.exec('reset role');
const second=randomUUID(),op2=randomUUID(),store2=randomUUID();
await db.exec(\`create or replace function sync_private.has_role(text[]) returns boolean language sql stable as $$select auth.uid()='\${admin}'::uuid and 'Administrador'=any($1) or auth.uid() in ('\${seller}'::uuid,'\${second}'::uuid) and 'Prospector'=any($1) or auth.uid()='\${supervisor}'::uuid and 'Supervisor'=any($1)$$;
create or replace function sync_private.is_member(uuid) returns boolean language sql stable as $$select auth.uid() in ('\${admin}'::uuid,'\${seller}'::uuid,'\${supervisor}'::uuid) and $1='\${op}'::uuid or auth.uid()='\${second}'::uuid and $1='\${op2}'::uuid$$;\`);
await db.query('insert into auth.users values($1)',[second]);await db.query('insert into operators values($1)',[op2]);await db.query('insert into stores values($1,$2)',[store2,op2]);await db.query('insert into user_profiles values($1,$2,null)',[second,'Second prospectist']);
await db.query('insert into user_operator_memberships(user_id,operator_id,active,is_primary) values($1,$2,true,true)',[second,op2]);
await db.query("insert into prospectist_rules(user_id,commission_mode,commission_percent,commission_fixed_amount,weekly_support) values($1,'fixed',1,2,100)",[second]);
const start=(await db.query('select start_date::text d from prospectist_compensation_accounts where user_id=$1',[second])).rows[0].d,id2=randomUUID();
await db.query("insert into sales values($1,$2,$3,$4,$5,$5,'capturada',195,195,0,null,null)",[id2,store2,second,op2,start+'T12:00:00Z']);await db.query('insert into sale_items values($1,$2,15,13,195,0,null,null)',[randomUUID(),id2]);
await db.query("insert into prospectist_commission_payments values($1,$2,7,7,'Second worker partial pay',$3,$4)",[randomUUID(),second,start+'T13:00:00Z',admin]);
await actor(second);const secondNew=(await db.query('select sync_private.compensation_person($1,$2) result',[second,start+'T18:00:00Z'])).rows[0].result,secondOld=(await db.query('select sync_private.compensation_person_baseline($1,$2) result',[second,start+'T18:00:00Z'])).rows[0].result;assert.deepEqual(secondNew,secondOld);assert.equal(secondNew.pending,123);comparisons++;
assert.equal((await db.query('select sync_private.compensation_person($1,$2) result',[seller,start+'T18:00:00Z'])).rows[0].result,null);
await actor(seller);assert.equal((await db.query('select sync_private.compensation_person($1,$2) result',[second,start+'T18:00:00Z'])).rows[0].result,null);
await db.exec('reset role');await db.exec(\`create or replace function sync_private.is_member(uuid) returns boolean language sql stable as $$select auth.uid() in ('\${admin}'::uuid,'\${seller}'::uuid,'\${supervisor}'::uuid) and $1='\${op}'::uuid$$;\`);await actor(second);assert.equal((await db.query('select sync_private.compensation_person($1,$2) result',[second,start+'T18:00:00Z'])).rows[0].result,null,'Membership withdrawal is effective on the next statement');
await db.exec('reset role');const finalFingerprint=await dataFingerprint();await db.exec(periodSql);assert.deepEqual(await dataFingerprint(),finalFingerprint);
const median=x=>[...x].sort((a,b)=>a-b)[1];
fs.mkdirSync('outputs/server-queries-review-20261107',{recursive:true});fs.writeFileSync('outputs/server-queries-review-20261107/postgres-results.json',JSON.stringify({passed:true,completePacketComparisons:comparisons,multipleProspectistsAndOperators:true,immediateMembershipWithdrawal:true,syntheticOldSales:3000,fullHistoryRows:originalHistory,periodHistoryRows:selectedHistory,formulaAndHistoricalRatesPreserved:true,oldPaymentsAndSupportsPreserved:true,permissionsPreserved:true,policyConstraintAndTriggerMetadataPreserved:true,businessRowsUnchanged:true,idempotent:true,benchmark:{environment:'isolated PGlite, not physical phone',samples,beforeMedianMs:median(samples.before),afterMedianMs:median(samples.after)},productionWrites:0},null,2));
console.log('PASS period optimization: exact packets, old/new rates, local-date boundaries, old paid history, 3000 old sales, roles, invoker permissions and unchanged rows.');
`;
source=source.replace(finish,()=>stress+finish);
const test=new Module(file,module);test.filename=file;test.paths=Module._nodeModulePaths(path.dirname(file));test._compile(source,file);
