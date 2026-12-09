const fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const file=path.join(__dirname,'test-pull-sync-delta-postgres.cjs');
let source=fs.readFileSync(file,'utf8');
const anchor='assert.deepEqual(await catalog(), before);';
if(source.split(anchor).length!==2)throw Error('Fixture anchor changed');
const extra=`
    const candidate=sqlFile('outputs/history-sync-review-20261108/rejected-batch-permissions.sql');
    const rollbackSql=sqlFile('outputs/history-sync-review-20261108/rollback.sql');
    // Use the current published snapshot body and permission InitPlans.
    await db.exec(sqlFile('supabase/migrations/20261108060805_sync_snapshot_store_locations_once.sql'));
    await db.exec(sqlFile('supabase/migrations/20261106212050_statement_permission_initplans.sql'));
    // Local-only DML probes get real table grants; production grants never change.
    await db.exec('grant insert,update,delete on public.sale_items,public.sales to authenticated');
    const danglingSale=await insert('sales',{visit_id:randomUUID(),seller_id:seller,store_id:own.store.id,seller_operator_id:op,total:1});
    const nullSale=await insert('sales',{visit_id:null,seller_id:seller,store_id:own.store.id,seller_operator_id:op,total:2});
    const malformedItems=[];
    for(const parent of [randomUUID(),null,nullSale.id,danglingSale.id])malformedItems.push(await insert('sale_items',{sale_id:parent,product_id:own.product.id,quantity:1}));
    const scopeCases=[[admin,true,true],[supervisor,true,false],[seller,false,false],[colleague,false,false],[foreign,false,false],[production,false,true],[partner,false,false]];
    const stripTime=({snapshotAt,...rest})=>rest;
    const snapshotBefore=[];
    for(const[id,teamFlag,planFlag]of scopeCases){await actor(id);snapshotBefore.push(await pull([],teamFlag,planFlag));}
    const actors=[admin,supervisor,seller,colleague,foreign,production,partner,inactive,retired,noRole,null];
    async function visible(){const result={};for(const table of ['sales','sale_items','visits'])result[table]=(await db.query('select * from public.'+table+' order by id')).rows;return result;}
    async function probe(sql,params){await db.exec('begin');try{const r=await db.query(sql,params);return{rows:r.rows};}catch(error){return{code:error.code};}finally{await db.exec('rollback');}}
    const guessedSaleId=randomUUID();
    async function writes(){const result=[];
      for(const saleId of [own.sale.id,team.sale.id,outside.sale.id,null,guessedSaleId])result.push(await probe('insert into public.sale_items(id,sale_id,product_id,quantity) values($1,$2,$3,1) returning sale_id',[randomUUID(),saleId,own.product.id]));
      for(const item of [own.saleItem,team.saleItem,outside.saleItem,...malformedItems]){
        result.push(await probe('update public.sale_items set quantity=quantity+1 where id=$1 returning id',[item.id]));
        result.push(await probe('delete from public.sale_items where id=$1 returning id',[item.id]));
      }
      for(const parent of [own.sale.id,outside.sale.id,null])result.push(await probe('update public.sale_items set sale_id=$1 where id=$2 returning id',[parent,own.saleItem.id]));
      for(const sale of [own.sale,team.sale,outside.sale,nullSale,danglingSale])result.push(await probe('update public.sales set total=total+1 where id=$1 returning id',[sale.id]));
      return result;
    }
    const beforeRows=[],beforeWrites=[];
    for(const id of actors){await actor(id);beforeRows.push(await visible());beforeWrites.push(await writes());}
    assert.equal(beforeWrites[0][0].rows[0].sale_id,own.sale.id,'Admin valid INSERT succeeds in fixture');
    assert.equal(beforeWrites[2][0].rows[0].sale_id,own.sale.id,'Own valid INSERT succeeds in fixture');
    assert.equal(beforeWrites[2][1].code,'42501','Foreign seller INSERT is denied');
    await actor(admin,'postgres');const catalogBefore=await catalog();await db.exec(candidate);const catalogAfter=await catalog();
    const {policies:oldPolicies,...oldRest}=catalogBefore,{policies:newPolicies,...newRest}=catalogAfter;
    assert.deepEqual(newRest,oldRest,'No relations, grants, triggers, constraints or functions change');
    let changed=0;
    for(const p of newPolicies){const old=oldPolicies.find(x=>x.tablename===p.tablename&&x.policyname===p.policyname);assert(old);
      const{qual,with_check,...metadata}=p,{qual:oldQual,with_check:oldCheck,...oldMetadata}=old;assert.deepEqual(metadata,oldMetadata);
      if(qual!==oldQual||with_check!==oldCheck){changed++;assert(['sync_sales_read','sync_sale_items_read','sync_sale_items_write'].includes(p.policyname));assert.equal(oldCheck===null,with_check===null);}
    }assert.equal(changed,3);
    for(let i=0;i<actors.length;i++){await actor(actors[i]);assert.deepEqual(await visible(),beforeRows[i],'Identical direct historical rows for actor '+i);
      assert.deepEqual(await writes(),beforeWrites[i],'Identical INSERT/UPDATE/DELETE and reparent outcomes for actor '+i);
    }
    for(let i=0;i<scopeCases.length;i++){const[id,teamFlag,planFlag]=scopeCases[i];await actor(id);
      assert.deepEqual(stripTime(await pull([],teamFlag,planFlag)),stripTime(snapshotBefore[i]),'Full packet unchanged for scope '+i);
      const quiet=await pull(known(snapshotBefore[i]),teamFlag,planFlag);assert.deepEqual(quiet.changes,[]);assert.deepEqual(quiet.removed,[]);
    }
    // Check immediate role/membership/profile revocation, never cached across statements.
    for(const mutation of [
      ['update public.user_operator_memberships set active=false where user_id=$1',[seller]],
      ['update public.user_roles set deleted_at=now() where user_id=$1',[seller]],
      ['update public.user_profiles set is_active=false where user_id=$1',[seller]],
    ]){await actor(admin,'postgres');await db.exec('begin');await db.query(...mutation);await actor(seller);const afterRevocation=await visible();await actor(admin,'postgres');await db.exec(rollbackSql.replace('begin;','').replace('commit;',''));await actor(seller);assert.deepEqual(await visible(),afterRevocation,'Same immediate revocation boundary');await actor(admin,'postgres');await db.exec('rollback');}
    await actor(admin,'postgres');await db.exec(rollbackSql);assert.deepEqual(await catalog(),catalogBefore,'Exact original policy rollback');await db.exec(candidate);
    // Guard refuses unreviewed policy drift instead of overwriting it.
    await assert.rejects(db.exec(candidate),/policy drift/);await db.exec('rollback');
    // Remove local edge fixtures so the original 14-group snapshot suite remains meaningful.
    await db.query('delete from public.sale_items where id=any($1::uuid[])',[malformedItems.map(x=>x.id)]);
    await db.query('delete from public.sales where id=any($1::uuid[])',[[nullSale.id,danglingSale.id]]);
    check('historical permission sets: seven exact Sync scopes, eleven actor read/write probes, NULL/orphan parents, reparent denial, immediate revocation, unchanged catalog and exact rollback');
    if(process.env.MATCA_HISTORY_BENCH==='1'){
      await db.query("insert into public.visits(id,seller_id,operator_id,store_id,arrival_at) select md5('history-visit-'||i)::uuid,$1::uuid,$2::uuid,$3::uuid,'2025-01-01'::timestamptz+i*interval '1 day' from generate_series(1,150) i",[seller,op,own.store.id]);
      await db.query("insert into public.sales(id,seller_id,seller_operator_id,store_id,visit_id,total,sold_at) select md5('history-sale-'||i)::uuid,$1::uuid,$2::uuid,$3::uuid,md5('history-visit-'||i)::uuid,52,'2025-01-01'::timestamptz+i*interval '1 day' from generate_series(1,150) i",[seller,op,own.store.id]);
      await db.query("insert into public.sale_items(id,sale_id,product_id,quantity,subtotal) select md5('history-item-'||i||'-'||j)::uuid,md5('history-sale-'||i)::uuid,$1::uuid,1,13 from generate_series(1,150) i cross join generate_series(1,4) j",[own.product.id]);
      async function timing(sql,params=[]){await db.query(sql,params);const samples=[];for(let i=0;i<3;i++){const plan=(await db.query('explain(analyze,format json,timing false) '+sql,params)).rows[0]['QUERY PLAN'][0];samples.push(plan['Execution Time']);}return{medianMs:[...samples].sort((a,b)=>a-b)[1],samplesMs:samples};}
      const benchmark={environment:'isolated PGlite PostgreSQL, synthetic history; not phone timing',sales:150,saleItems:600,samples:3,roles:{}};
      const originalsByRole={};
      for(const[label,sql]of [['before',rollbackSql],['after',candidate],['rollbackControl',rollbackSql]]){
        await actor(admin,'postgres');await db.exec(sql);
        for(const[name,id,teamFlag,planFlag]of [['prospector',seller,false,false],['admin',admin,true,true]]){
          await actor(id);const full=await pull([],teamFlag,planFlag);
          if(originalsByRole[name])assert.deepEqual(stripTime(full),originalsByRole[name]);else originalsByRole[name]=stripTime(full);
          const result={full:await timing('select public.pull_sync_delta($1::jsonb,$2,$3)',['[]',teamFlag,planFlag]),quiet:await timing('select public.pull_sync_delta($1::jsonb,$2,$3)',[JSON.stringify(known(full)),teamFlag,planFlag]),singleItem:await timing('select * from public.sale_items where id=$1',[own.saleItem.id])};
          (benchmark.roles[name]??={})[label]=result;console.log(label,name,JSON.stringify(result));
        }
      }
      benchmark.identicalFullPackets=true;
      fs.writeFileSync(path.join(root,'outputs/history-sync-review-20261108/benchmark.json'),JSON.stringify(benchmark,null,2));
      return;
    }
`;
source=source.replace(anchor,()=>anchor+extra);
const compiled=new Module(file,module);compiled.filename=file;compiled.paths=Module._nodeModulePaths(path.dirname(file));compiled._compile(source,file);
