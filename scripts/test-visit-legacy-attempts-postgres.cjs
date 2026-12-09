const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');

async function run() {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  const seller=randomUUID(),store=randomUUID(),operator=randomUUID();
  const basePath=path.join(__dirname,'../supabase/migrations/20261015052256_sync_visit_domain_contract.sql');
  const base=fs.readFileSync(basePath,'utf8');
  const baseHash=createHash('sha256').update(base).digest('hex');
  const followup=fs.readFileSync(path.join(__dirname,
    '../supabase/migrations/20261015053144_sync_visit_legacy_attempts_json.sql'),'utf8');
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth; create schema sync_private;
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      create function sync_private.can_sell(op uuid,seller uuid) returns boolean language sql stable as
        $$ select auth.uid()=seller and op='${operator}'::uuid $$;
      grant usage on schema auth,sync_private to authenticated;
      grant execute on all functions in schema auth,sync_private to authenticated;
    `);
    const schema=JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/public-schema-20261010.json'),'utf8'));
    for (const name of ['visits','sales','sale_items','payments','movements']) {
      const columns=schema.find(table=>table.name===name).columns.map(column=>{
        const suffix=column.name==='id' ? ' primary key' :
          ['visit_number','sale_number'].includes(column.name) ? ' generated always as identity' :
          column.name==='visit_id' ? ' references public.visits(id)' :
          column.name==='sale_id' ? ' references public.sales(id)' :
          ['created_at','updated_at'].includes(column.name) ? ' default now()' : '';
        return `${column.name} ${column.type}${suffix}`;
      });
      await db.exec(`create table public.${name}(${columns.join(',')})`);
    }
    await db.exec(`
      alter table public.visits add constraint visits_status_check check
        (status in ('pendiente','en_curso','cerrada','cancelada','synced','conflict'));
      alter table public.visits enable row level security;
      create policy visits_read on public.visits for select to authenticated using(seller_id=auth.uid());
      create policy visits_insert on public.visits for insert to authenticated
        with check(sync_private.can_sell(operator_id,seller_id));
      create policy visits_update on public.visits for update to authenticated
        using(sync_private.can_sell(operator_id,seller_id)) with check(sync_private.can_sell(operator_id,seller_id));
      grant select,insert,update on public.visits to authenticated;
      grant select on public.sales,public.sale_items,public.payments,public.movements to authenticated;
      grant usage,select on all sequences in schema public to authenticated;
    `);
    await db.exec(base);
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[seller]);
    await db.exec('set role authenticated');
    const packet=(id=randomUUID())=>({id,seller_id:seller,store_id:store,operator_id:operator,
      status:'en_curso',domain_state:'EN_PRIMER_INTENTO'});
    const attempt=id=>({id:randomUUID(),visitId:id,attemptNumber:1,startedAt:'2026-10-15T05:00:00Z'});
    const insert=(visit,attempts)=>db.query(`insert into public.visits
      (id,seller_id,store_id,operator_id,status,domain_state,attempts)
      values($1,$2,$3,$4,$5,$6,$7::jsonb) returning *`,
      [visit.id,visit.seller_id,visit.store_id,visit.operator_id,visit.status,visit.domain_state,JSON.stringify(attempts)]);
    const read=async id=>(await db.query('select * from public.visits where id=$1',[id])).rows[0];
    const visit=packet(),firstAttempt=attempt(visit.id);
    // Reproduce the applied contract rejecting the exact Stage 2 REST wire shape.
    await assert.rejects(insert(visit,JSON.stringify([firstAttempt])),{code:'23514'});
    await db.exec('reset role');
    const aclBefore=(await db.query("select proacl from pg_proc where oid='sync_private.guard_visit_operational_write()'::regprocedure")).rows[0].proacl;
    await db.exec(followup);
    const functionMeta=(await db.query("select prosecdef,proconfig,proacl from pg_proc where oid='sync_private.guard_visit_operational_write()'::regprocedure")).rows[0];
    assert.equal(functionMeta.prosecdef,false);
    assert.ok(functionMeta.proconfig.includes('lock_timeout=3s'));
    assert.deepEqual(functionMeta.proacl,aclBefore,'replacement preserves existing execution permissions');
    const oldGuard=base.match(/create function sync_private\.guard_visit_operational_write\(\)[\s\S]*?end \$\$;/)[0];
    const newGuard=followup.match(/create or replace function sync_private\.guard_visit_operational_write\(\)[\s\S]*?end \$\$;/)[0];
    assert.equal(newGuard.slice(newGuard.indexOf("  if tg_op='UPDATE'")),oldGuard.slice(oldGuard.indexOf("  if tg_op='UPDATE'")),
      'all pre-existing checks remain byte-for-byte unchanged');
    await db.exec('set role authenticated');
    const saved=(await insert(visit,JSON.stringify([firstAttempt]))).rows[0];
    assert.deepEqual(saved.attempts,[firstAttempt],'direct legacy INSERT stores an array, not a JSON string');
    const finished={...firstAttempt,finishedAt:'2026-10-15T05:05:00Z',reason:'TIENDA_CERRADA'};
    await db.query('update public.visits set attempts=$2::jsonb where id=$1',[visit.id,JSON.stringify(JSON.stringify([finished]))]);
    assert.deepEqual((await read(visit.id)).attempts,[finished],'direct legacy UPDATE normalizes its JSON string');
    await db.query(`insert into public.visits(id,seller_id,store_id,operator_id,status,domain_state,attempts)
      values($1,$2,$3,$4,'en_curso','EN_PRIMER_INTENTO',$5::jsonb)
      on conflict(id) do update set attempts=excluded.attempts`,
      [visit.id,seller,store,operator,JSON.stringify(JSON.stringify([firstAttempt]))]);
    assert.deepEqual((await read(visit.id)).attempts,[firstAttempt],'direct legacy UPSERT remains compatible');
    const modern=packet();
    await insert(modern,[attempt(modern.id)]);
    const empty=packet();
    await insert(empty,'[]');
    assert.deepEqual((await read(empty.id)).attempts,[]);
    for (const bad of ['not json','[','{}','null','123','true',JSON.stringify('[]'),JSON.stringify([{}]),
      JSON.stringify([attempt(randomUUID())])]) {
      const invalid=packet();
      await assert.rejects(insert(invalid,bad),{code:'23514'},'invalid serialized attempts must not create a visit');
      assert.equal(await read(invalid.id),undefined);
      const before=await read(visit.id);
      await assert.rejects(db.query('update public.visits set attempts=$2::jsonb where id=$1',
        [visit.id,JSON.stringify(bad)]),{code:'23514'},'invalid serialized attempts must not alter an existing visit');
      assert.deepEqual(await read(visit.id),before,'failed normalization or validation rolls back completely');
    }
    await assert.rejects(db.query('update public.visits set seller_id=$2,attempts=$3::jsonb where id=$1',
      [visit.id,randomUUID(),JSON.stringify('[]')]),{code:'23514'},'legacy normalization cannot bypass identity guards');
    await db.query("update public.visits set status='cerrada',domain_state='FINALIZADA',final_outcome='SIN_VENTA',attempts=$2::jsonb where id=$1",
      [visit.id,JSON.stringify(JSON.stringify([finished]))]);
    await assert.rejects(db.query("update public.visits set status='en_curso',domain_state='EN_PRIMER_INTENTO',attempts=$2::jsonb where id=$1",
      [visit.id,JSON.stringify('[]')]),{code:'23514'},'legacy normalization cannot reopen a terminal visit');
    await assert.rejects(db.query("update public.visits set final_outcome='VENTA_REALIZADA',attempts=$2::jsonb where id=$1",
      [empty.id,JSON.stringify('[]')]),{code:'23514'},'state/outcome guards still run');
    const missingFinance=packet();
    await insert({...missingFinance,status:'cerrada',domain_state:'FINALIZADA'},'[]');
    await assert.rejects(db.query("update public.visits set final_outcome='VENTA_REALIZADA' where id=$1",[missingFinance.id]),
      {code:'23514'},'completion validation still rejects a sale outcome without finance');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[randomUUID()]);
    await assert.rejects(insert(packet(),'[]'),{code:'42501'},'direct legacy writes still obey RLS');
    assert.equal(createHash('sha256').update(fs.readFileSync(basePath,'utf8')).digest('hex'),baseHash,
      'the applied base migration stays untouched');
    console.log('PASS: applied base reproduction, direct legacy INSERT/UPDATE/UPSERT normalization, modern arrays, empty arrays, malformed/non-array JSON rollback, identity/terminal/completion guards, RLS and unchanged existing function checks/ACL.');
  } finally { await db.close(); }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
