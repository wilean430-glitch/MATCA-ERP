const assert = require('node:assert/strict');
const fs = require('node:fs');
const { randomUUID: uuid, createHash } = require('node:crypto');
const baseline = require('./fixtures/security-functions-baseline.json');
async function run() {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  const op = uuid(), foreign = uuid(), route = uuid(), store = uuid();
  const people = Object.fromEntries(['Administrador', 'Supervisor', 'Prospector', 'Vendedor', 'Produccion', 'Socio', 'foreignSupervisor', 'inactiveAdmin', 'inactiveProspector', 'withdrawnProspector'].map(role => [role, uuid()]));
  let assertions = 0;
  const check = (actual, expected, message) => { assert.deepEqual(actual, expected, message); assertions++; };
  try {
    await db.exec(`create role authenticated; create role anon; create role service_role; create schema auth; create schema sync_private;
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.actor',true),'')::uuid $$;`);
    for (const table of baseline.tables) await db.exec(`create table public."${table.table_name}" (${table.columns.map(c => '"' + c.name + '" ' + c.type).join(',')});`);
    await db.exec('alter table operator_inventory_stock add unique(product_id,owner_operator_id,custodian_operator_id);');
    for (const f of baseline.functions) await db.exec(f.definition);
    for (const f of baseline.functions.filter(f=>f.proacl)) {
      const signature = `${f.nspname || (['has_role','is_member'].includes(f.proname)?'sync_private':'public')}.${f.proname}(${f.args})`;
      await db.exec(`revoke all on function ${signature} from public,anon; grant execute on function ${signature} to authenticated;`);
    }
    await db.exec(baseline.canSupervise);
    await db.exec(`grant usage on schema public,auth,sync_private to authenticated;
      grant select,insert,update,delete on all tables in schema public to authenticated;
      alter table routes enable row level security;
      create policy member_select on routes for select to authenticated using(sync_private.is_member(owner_operator_id));
      create policy old_member_update on routes for update to authenticated using(sync_private.is_member(owner_operator_id)) with check(sync_private.is_member(owner_operator_id));
      create policy old_admin on routes to authenticated using(sync_private.has_role(array['Administrador','Supervisor'])) with check(sync_private.has_role(array['Administrador','Supervisor']));
      create policy active_boundary on routes as restrictive to authenticated using(sync_private.has_role(array['Administrador','Supervisor','Prospector','Vendedor','Produccion','Socio'])) with check(sync_private.has_role(array['Administrador','Supervisor','Prospector','Vendedor','Produccion','Socio']));
      create policy operator_boundary on routes as restrictive to authenticated using(sync_private.has_role(array['Administrador']) or sync_private.is_member(owner_operator_id)) with check(sync_private.has_role(array['Administrador']) or sync_private.is_member(owner_operator_id));`);
    await db.query("insert into operators(id,code,name,type,active) values($1,'MATCA','MATCA','PRODUCER',true),($2,'OTHER','Other','PRODUCER',true)",[op,foreign]);
    for (const [key,id] of Object.entries(people)) {
      const roleName = key.endsWith('Admin') ? 'Administrador' : key.endsWith('Prospector') ? 'Prospector' : key === 'foreignSupervisor' ? 'Supervisor' : key;
      const roleId = uuid();
      await db.query('insert into roles(id,name) values($1,$2)',[roleId,roleName]);
      await db.query('insert into user_profiles(user_id,is_active) values($1,$2)',[id,!key.startsWith('inactive')]);
      await db.query('insert into user_roles(user_id,role_id) values($1,$2)',[id,roleId]);
      await db.query('insert into user_operator_memberships(user_id,operator_id,active,is_primary) values($1,$2,$3,true)',[id,key==='foreignSupervisor'?foreign:op,key!=='withdrawnProspector']);
    }
    await db.query("insert into routes(id,owner_operator_id,name,code,visit_day,max_stores,is_active) values($1,$2,'Original','ROUTE','Lunes',40,true)",[route,op]);
    await db.query("insert into stores(id,owner_operator_id,name,code) values($1,$2,'Shop','SHOP')",[store,op]);
    const sale = uuid(); await db.query('insert into sales(id,total) values($1,112)',[sale]);
    const actor = async key => { await db.exec('reset role'); await db.query("select set_config('test.actor',$1,false)",[key?people[key]:'']); await db.exec('set role authenticated'); };
    const update = () => db.query("update routes set name='Changed' where id=$1 returning id",[route]);
    await actor('Prospector'); check((await update()).rows.length,1,'reproduce original permission hole');
    await db.exec('reset role'); await db.query("update routes set name='Original' where id=$1",[route]);
    const beforeBodies = (await db.query("select proname,prosrc from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and proname=any($1::text[]) order by proname",[baseline.functions.slice(0,9).map(f=>f.proname)])).rows;
    // Versioned, local-only input. Never depend on an untracked review directory.
    const sql = fs.readFileSync('scripts/fixtures/security/route-permissions.sql','utf8');
    await db.exec(sql); await db.exec(sql); // candidate must be safely repeatable
    for (const key of ['Prospector','Vendedor','Produccion','Socio','foreignSupervisor','inactiveAdmin','inactiveProspector','withdrawnProspector',null]) {
      await actor(key); check((await update()).rows.length,0,key+' cannot update routes');
    }
    for (const key of ['Administrador','Supervisor']) { await actor(key); check((await update()).rows.length,1,key+' keeps route editing'); }
    await actor('Supervisor');
    await assert.rejects(db.query('update routes set owner_operator_id=$1 where id=$2',[foreign,route]),{code:'42501'}); assertions++;
    // The existing invoker RPC remains usable, including removing a fixed seller.
    await actor('Administrador');
    const saved = await db.query("select save_fixed_route($1,null,'{\"name\":\"Reviewed\"}'::jsonb) result",[route]);
    check(saved.rows[0].result.name,'Reviewed','fixed-route RPC preserved');
    await actor('Prospector'); await assert.rejects(db.query('select save_fixed_route($1,null,null)',[route]),{code:'42501'}); assertions++;
    // Trial insertion is unaffected: this patch does not change route-store policies/triggers.
    await db.query('insert into route_stores(id,route_id,store_id,is_active,sequence) values($1,$2,$3,true,1)',[uuid(),route,store]);
    check((await db.query('select count(*)::integer n from route_stores')).rows[0].n,1,'trial route stop remains insertable');
    await actor('Prospector'); check((await db.query('select * from get_commercial_store_map()')).rows.length,1,'active member sees commercial reference');
    for (const key of ['inactiveProspector','withdrawnProspector',null]) { await actor(key); check((await db.query('select * from get_commercial_store_map()')).rows.length,0,key+' no map access'); }
    await db.exec('reset role');
    const request = uuid();
    await db.query("insert into store_edit_permission_requests(id,store_id,operator_id,requested_by,status) values($1,$2,$3,$4,'PENDING')",[request,store,op,people.Prospector]);
    await actor('inactiveAdmin'); await assert.rejects(db.query('select review_store_edit_permission_request($1,true,null)',[request]),{code:'42501'}); assertions++;
    await actor('foreignSupervisor'); await assert.rejects(db.query('select review_store_edit_permission_request($1,true,null)',[request])); assertions++;
    await db.exec('reset role'); await db.query('update operators set active=false where id=$1',[op]);
    await actor('Administrador'); await assert.rejects(db.query('select review_store_edit_permission_request($1,true,null)',[request])); assertions++;
    await db.exec('reset role'); await db.query('update operators set active=true where id=$1',[op]);
    await actor('Administrador'); await db.query('select review_store_edit_permission_request($1,true,null)',[request]);
    await db.exec('reset role'); await db.query('update operators set active=false where id=$1',[op]);
    await actor('Prospector'); await assert.rejects(db.query("select update_store_with_permission($1,'{\"phone\":\"updated\"}',null,null)",[store])); assertions++;
    await db.exec('reset role'); await db.query('update operators set active=true where id=$1',[op]);
    await db.exec('reset role'); await db.query('update user_profiles set is_active=false where user_id=$1',[people.Prospector]);
    await actor('Prospector'); await assert.rejects(db.query("select update_store_with_permission($1,'{\"phone\":\"updated\"}',null,null)",[store]),{code:'42501'}); assertions++;
    await db.exec('reset role');
    check((await db.query('select consumed_at from store_edit_permission_requests where id=$1',[request])).rows[0].consumed_at,null,'inactive retry did not consume permission');
    await db.query('update user_profiles set is_active=true where user_id=$1',[people.Prospector]);
    await actor('Prospector'); await db.query("select update_store_with_permission($1,'{\"phone\":\"updated\"}',null,null)",[store]);
    await db.exec('reset role'); check((await db.query('select phone from stores where id=$1',[store])).rows[0].phone,'updated','active approved user still edits');
    const afterBodies = (await db.query("select proname,prosrc from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and proname=any($1::text[]) order by proname",[baseline.functions.slice(0,9).map(f=>f.proname)])).rows;
    check(afterBodies,beforeBodies,'all nine operational function bodies unchanged');
    for (const signature of ['get_commercial_store_map()','review_store_edit_permission_request(uuid,boolean,text)','update_store_with_permission(uuid,jsonb,numeric,numeric)']) {
      check((await db.query("select has_function_privilege('anon',$1,'execute') allowed",[signature])).rows[0].allowed,false,'anonymous access remains denied');
      check((await db.query("select has_function_privilege('authenticated',$1,'execute') allowed",[signature])).rows[0].allowed,true,'authenticated RPC entry remains available');
    }
    check((await db.query('select total::text total from sales where id=$1',[sale])).rows[0].total,'112.00','sale unchanged');
    const config = await db.query("select proname,proconfig from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and proname=any($1::text[])",[baseline.functions.filter(f=>f.nspname==='public'||!f.nspname).filter(f=>f.proname!=='save_fixed_route').map(f=>f.proname)]);
    for (const row of config.rows) check(row.proconfig?.some(v=>/^search_path=/.test(v)),true,row.proname+' fixed search path');
    await db.exec(fs.readFileSync('scripts/fixtures/security/rollback-route-permissions.sql','utf8'));
    check((await db.query("select count(*)::integer n from pg_policies where schemaname='public' and tablename='routes' and policyname='route_editor_update_boundary'")).rows[0].n,0,'rollback removes only the new policy');
    await actor('Prospector'); check((await update()).rows.length,1,'rollback restores original permission behavior in the isolated fixture');
    await db.exec('reset role'); check((await db.query('select total::text total from sales where id=$1',[sale])).rows[0].total,'112.00','rollback also leaves sale unchanged');
    const report = { passed:true, assertions, database:'isolated in-memory PGlite', hostedWrites:0, roleMatrix:Object.keys(people), reviewSql:'scripts/fixtures/security/route-permissions.sql', sqlSha256:createHash('sha256').update(sql).digest('hex'), routeHoleReproducedBeforeFix:true, repeatable:true, normalRpcPreserved:true, accountWithdrawalCovered:true, inactiveOperatorCovered:true, rollbackTested:true };
    fs.mkdirSync('outputs/verification',{recursive:true}); fs.writeFileSync('outputs/verification/security.json',JSON.stringify(report,null,2)); console.log(JSON.stringify(report));
  } finally { await db.close(); }
}
run().catch(error=>{console.error({message:error.message,code:error.code,position:error.position,detail:error.detail,stack:error.stack?.split("\n").slice(0,3).join("\n")});process.exitCode=1;});
