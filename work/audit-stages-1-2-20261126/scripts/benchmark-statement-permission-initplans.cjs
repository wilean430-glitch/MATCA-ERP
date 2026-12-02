const fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const file=path.join(__dirname,'test-pull-sync-delta-postgres.cjs');
let source=fs.readFileSync(file,'utf8');
const anchor='assert.deepEqual(await catalog(), before);';
if(!source.includes(anchor))throw Error('Fixture anchor changed');
const benchmark=`
    const permissionSql=sqlFile('supabase/migrations/20261106203932_statement_permission_initplans.sql');
    const beforePolicies=(await catalog()).policies;
    const quote=value=>'"'+value.replaceAll('"','""')+'"';
    const stripTime=packet=>{const{snapshotAt,...rest}=packet;return rest;};
    const results=[];
    const median=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
    async function timings(sql,parameters=[]){
      await db.query(sql,parameters);
      const values=[];
      for(let repeat=0;repeat<3;repeat++){
        const response=await db.query('explain(analyze,format json,timing false) '+sql,parameters);
        values.push(response.rows[0]['QUERY PLAN'][0]['Execution Time']);
      }
      return{medianMs:median(values),samplesMs:values};
    }
    async function restore(){
      await actor(admin,'postgres');
      for(const old of beforePolicies){
        if(!['sync_active_profile_boundary','sync_admin_access','sync_catalog_read'].includes(old.policyname))continue;
        const current=(await db.query('select qual,with_check from pg_policies where schemaname=$1 and tablename=$2 and policyname=$3',['public',old.tablename,old.policyname])).rows[0];
        if(current.qual===old.qual&&current.with_check===old.with_check)continue;
        await db.exec('alter policy '+quote(old.policyname)+' on public.'+quote(old.tablename)
          +(old.qual===null?'':' using ('+old.qual+')')+(old.with_check===null?'':' with check ('+old.with_check+')'));
      }
      assert.deepEqual((await catalog()).policies,beforePolicies,'Rollback restores exact original policy definitions');
    }
    for(const size of [750,3000]){
      await actor(admin,'postgres');
      await db.query(\"insert into public.products(id,name,sku,owner_operator_id) select md5('matca-perf-product-'||i)::uuid,'Benchmark product','BENCH-'||i,$1::uuid from generate_series(1,$2::int) i on conflict(id) do nothing\",[op,size]);
      await actor(admin);
      const original=await pull([],true,true),manifest=known(original);
      const statements=[
        ['catalog','select count(*) from public.products',[]],
        ['fresh-sync',\"select jsonb_array_length(public.pull_sync_delta('[]'::jsonb,true,true)->'changes')\",[]],
        ['quiet-sync',\"select jsonb_array_length(public.pull_sync_delta($1::jsonb,true,true)->'changes')\",[JSON.stringify(manifest)]],
      ];
      const baseline={};
      for(const[name,sql,params]of statements)baseline[name]=await timings(sql,params);
      await actor(admin,'postgres');await db.exec(permissionSql);await actor(admin);
      assert.deepEqual(stripTime(await pull([],true,true)),stripTime(original),'Same data at size '+size);
      assert.equal((await pull(manifest,true,true)).changes.length,0,'Unchanged data remains a quiet delta');
      const optimized={};for(const[name,sql,params]of statements)optimized[name]=await timings(sql,params);
      for(const[name]of statements){const before=baseline[name].medianMs,after=optimized[name].medianMs;
        const row={fixtureProducts:size,query:name,before:baseline[name],after:optimized[name],improvementPercent:Math.round((before-after)/before*10000)/100};results.push(row);console.log(JSON.stringify(row));}
      await restore();await actor(admin);assert.deepEqual(stripTime(await pull([],true,true)),stripTime(original),'Rollback preserves packet');
      for(const[name,sql,params]of statements){const control=await timings(sql,params);results.find(r=>r.fixtureProducts===size&&r.query===name).rollbackControl=control;console.log('ROLLBACK CONTROL '+JSON.stringify({fixtureProducts:size,query:name,...control}));}
    }
    await actor(admin,'postgres');
    const unchangedFunction=await db.query(\"select prosecdef,provolatile from pg_proc where oid='public.pull_sync_delta(jsonb,boolean,boolean)'::regprocedure\");
    assert.equal(unchangedFunction.rows[0].prosecdef,false);assert.equal(unchangedFunction.rows[0].provolatile,'s');
    fs.mkdirSync(path.join(root,'outputs/query-permission-review-20261106'),{recursive:true});
    fs.writeFileSync(path.join(root,'outputs/query-permission-review-20261106/benchmark.json'),JSON.stringify({environment:'PGlite isolated PostgreSQL fixture, not the real server or phone',samples:3,warmup:true,design:'baseline / optimized / exact rollback control',results,identicalData:true,exactRollback:true,productionApplied:false},null,2));
    console.log('PASS isolated before/after query benchmark, identical packets and exact policy rollback.');
    return;
`;
source=source.replace(anchor,anchor+benchmark);
const testModule=new Module(file,module);testModule.filename=file;testModule.paths=Module._nodeModulePaths(path.dirname(file));testModule._compile(source,file);
