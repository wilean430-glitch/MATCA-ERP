const assert = require('node:assert/strict');
const fs = require('node:fs');

async function run() {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  const migration = fs.readFileSync('supabase/migrations/20261015013940_sync_bounded_business_conflicts.sql','utf8');
  const targets = [
    ['sync_private.update_sale_with_items','jsonb,jsonb,timestamptz,jsonb',false],
    ['public.confirm_route_liquidation','uuid,jsonb,jsonb,jsonb,timestamptz',false],
    ['public.commit_warehouse_order','jsonb,jsonb,timestamptz',true],
    ['public.commit_smart_production','jsonb,jsonb,jsonb,jsonb',true],
    ['public.receive_seller_load','uuid,jsonb,timestamptz,timestamptz',true],
  ];
  try {
    await db.exec('create role anon; create role authenticated; create schema sync_private;');
    for (const [name,args,definer] of targets) {
      const extra = name.endsWith('commit_smart_production') ? "if false then raise exception 'item conflict' using errcode='40001'; end if;" : '';
      await db.exec(`create function ${name}(${args}) returns jsonb language plpgsql security ${definer?'definer':'invoker'}
        set search_path='' as $$ begin ${extra} raise exception 'version conflict' using errcode = '40001'; end $$;
        revoke all on function ${name}(${args}) from public;
        grant execute on function ${name}(${args}) to authenticated;`);
    }
    await db.exec("create function public.genuine_serialization_failure() returns void language plpgsql as $$ begin raise serialization_failure; end $$;");
    const read = () => db.query(`select n.nspname,p.proname,p.prosecdef,p.proacl::text acl,p.prosrc,p.proconfig
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','sync_private') order by n.nspname,p.proname`);
    const before=(await read()).rows;
    await db.exec(migration);
    await db.exec(migration);
    const after=(await read()).rows;
    for (const [name,args] of targets) {
      const [schema,fn]=name.split('.');
      const old=before.find(row=>row.nspname===schema&&row.proname===fn);
      const current=after.find(row=>row.nspname===schema&&row.proname===fn);
      assert.equal(current.prosecdef,old.prosecdef);
      assert.equal(current.acl,old.acl,'migration must not broaden grants');
      assert.ok(current.proconfig.includes('lock_timeout=3s'));
      assert.ok(current.proconfig.includes('search_path=""'));
      assert.equal(current.prosrc.replace(/errcode\s*=\s*'PT409'/g,"errcode='40001'"),
        old.prosrc.replace(/errcode\s*=\s*'40001'/g,"errcode='40001'"),'only the business error code changes');
      const params=args.split(',').map(()=>'null').join(',');
      await assert.rejects(db.query(`select ${name}(${params})`),{code:'PT409'});
      assert.equal((await db.query('show lock_timeout')).rows[0].lock_timeout,'0','function-local limit restored after error');
    }
    await assert.rejects(db.query('select public.genuine_serialization_failure()'),{code:'40001'});
    console.log('PASS: five conflict contracts return PT409, preserve privileges/security/body, use local bounded locks and migrate idempotently; genuine serialization failures remain unchanged.');
  } finally { await db.close(); }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
