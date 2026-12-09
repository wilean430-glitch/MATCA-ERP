const fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const file=path.join(__dirname,'test-pull-sync-delta-postgres.cjs');
let source=fs.readFileSync(file,'utf8');
const anchor='assert.deepEqual(await catalog(), before);';
if(source.split(anchor).length!==2)throw Error('Fixture anchor changed');
const extra=`
    const oldSql=sqlFile('outputs/sync-server-review-20261108/rollback.sql');
    const optimizedSql=sqlFile('supabase/migrations/20261108060805_sync_snapshot_store_locations_once.sql');
    await db.exec(oldSql);
    const withoutTime=({snapshotAt,...rest})=>rest;
    const cases=[[admin,true,true],[supervisor,true,false],[seller,false,false],[colleague,false,false],[foreign,false,false],[production,false,true],[partner,false,false]];
    const originals=[];
    for(const[id,teamFlag,planFlag]of cases){await actor(id);originals.push(await pull([],teamFlag,planFlag));}
    await actor(admin,'postgres');const catalogBefore=await catalog();await db.exec(optimizedSql);
    assert.deepEqual(await catalog(),catalogBefore,'Only snapshot function changes, no policies, grants, triggers or other functions');
    for(let i=0;i<cases.length;i++){
      const[id,teamFlag,planFlag]=cases[i];await actor(id);
      assert.deepEqual(withoutTime(await pull([],teamFlag,planFlag)),withoutTime(originals[i]),'Exact full packet for role '+i);
      assert.deepEqual((await pull(known(originals[i]),teamFlag,planFlag)).changes,[],'Existing manifests stay quiet');
    }
    await actor(admin,'postgres');
    const extraLocation=await insert('store_locations',{store_id:own.store.id,address:'Second visible location',deleted_at:null});
    const deletedLocation=await insert('store_locations',{store_id:own.store.id,address:'Must not appear',deleted_at:'2026-01-01T00:00:00Z'});
    await db.exec(oldSql);await actor(seller);const twoLocations=await pull();
    await actor(admin,'postgres');await db.exec(optimizedSql);await actor(seller);
    assert.deepEqual(withoutTime(await pull()),withoutTime(twoLocations),'Multiple and soft-deleted locations preserve exact ordering/content');
    await actor(admin,'postgres');await db.query('update public.store_locations set deleted_at=now() where id=$1',[extraLocation.id]);
    await db.exec(oldSql);await actor(seller);const removalBaseline=await pull(known(twoLocations));
    await actor(admin,'postgres');await db.exec(optimizedSql);await actor(seller);
    assert.deepEqual(withoutTime(await pull(known(twoLocations))),withoutTime(removalBaseline),'Deleted nested locations update both store and stop hashes identically');
    await actor(admin,'postgres');await db.query('delete from public.store_locations where id=any($1::uuid[])',[[extraLocation.id,deletedLocation.id]]);
    await db.exec(optimizedSql);assert.deepEqual(await catalog(),catalogBefore,'Idempotent replacement');
    const metadataNew=(await db.query("select prosecdef,provolatile,proconfig from pg_proc where oid='public.pull_sync_delta(jsonb,boolean,boolean)'::regprocedure")).rows[0];
    assert.equal(metadataNew.prosecdef,false);assert.equal(metadataNew.provolatile,'s');assert(metadataNew.proconfig.includes('row_security=on'));
    check('request-local shared locations: exact packets for seven role/operator scopes, quiet manifests, multiple locations, child deletion and unchanged security catalog');
    if(process.env.MATCA_LOCATION_BENCH==='1'){
      await db.exec(sqlFile('supabase/migrations/20261106212050_statement_permission_initplans.sql'));
      await db.query("insert into public.stores(id,name,owner_operator_id) select md5('bench-store-'||i)::uuid,'Synthetic benchmark store',$1::uuid from generate_series(1,120) i",[op]);
      await db.query("insert into public.store_locations(id,store_id,address) select md5('bench-location-'||i)::uuid,md5('bench-store-'||i)::uuid,'Synthetic benchmark address' from generate_series(1,120) i");
      await db.query("insert into public.route_stores(id,store_id,route_id,is_active) select md5('bench-stop-'||r||'-'||i)::uuid,md5('bench-store-'||i)::uuid,r,true from unnest($1::uuid[]) r cross join generate_series(1,120) i",[[own.route.id,team.route.id]]);
      async function time(k){const values=[];await pull(k,true,true);for(let i=0;i<3;i++){const rows=await db.query('explain(analyze,format json,timing false) select public.pull_sync_delta($1::jsonb,true,true)',[JSON.stringify(k)]);values.push(rows.rows[0]['QUERY PLAN'][0]['Execution Time']);}return{medianMs:[...values].sort((a,b)=>a-b)[1],samplesMs:values};}
      const benchmark={environment:'isolated PGlite PostgreSQL; synthetic stores, not phone timing',stores:120,routeCopies:2,samples:3};
      for(const[label,sql]of [['before',oldSql],['after',optimizedSql],['rollbackControl',oldSql]]){
        await actor(admin,'postgres');await db.exec(sql);await actor(admin);
        const packet=await pull([],true,true);
        if(benchmark.packet)assert.deepEqual(withoutTime(packet),benchmark.packet);else benchmark.packet=withoutTime(packet);
        benchmark[label]={full:await time([]),quiet:await time(known(packet))};console.log(label,JSON.stringify(benchmark[label]));
      }
      delete benchmark.packet;benchmark.exactPackets=true;
      fs.writeFileSync(path.join(root,'outputs/sync-server-review-20261108/benchmark.json'),JSON.stringify(benchmark,null,2));
      return;
    }
`;
source=source.replace(anchor,()=>anchor+extra);
const compiled=new Module(file,module);compiled.filename=file;compiled.paths=Module._nodeModulePaths(path.dirname(file));compiled._compile(source,file);
