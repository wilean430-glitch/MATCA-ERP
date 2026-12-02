const fs=require('node:fs');
const path=require('node:path');
const Module=require('node:module');
const root=path.resolve(__dirname,'..');
const file=path.join(__dirname,'test-pull-sync-delta-postgres.cjs');
let source=fs.readFileSync(file,'utf8');
const anchor='assert.deepEqual(await catalog(), before);';
if(!source.includes(anchor))throw Error('Snapshot suite anchor changed; refusing partial coverage');
const extra=`
    const permissionSql=sqlFile('supabase/migrations/20261106203932_statement_permission_initplans.sql');
    const permissionCatalogBefore=await catalog();
    const permissionCases=[[admin,true,true],[supervisor,true,false],[seller,false,false],[colleague,false,false],[foreign,false,false],[production,false,true],[partner,false,false]];
    const withoutTimestamp=snapshot=>{const{snapshotAt,...rest}=snapshot;return rest;};
    const permissionSnapshots=[];
    for(const [id,team,plan]of permissionCases){await actor(id);permissionSnapshots.push(withoutTimestamp(await pull([],team,plan)));}
    await actor(admin,'postgres');await db.exec(permissionSql);
    const permissionCatalogAfter=await catalog();
    const {policies:policiesBefore,...restBefore}=permissionCatalogBefore;
    const {policies:policiesAfter,...restAfter}=permissionCatalogAfter;
    assert.deepEqual(restAfter,restBefore,'No relation, constraint, trigger, function or grant is changed');
    const policyKey=p=>p.tablename+':'+p.policyname;
    let optimized=0;
    for(const p of policiesAfter){const old=policiesBefore.find(x=>policyKey(x)===policyKey(p));assert(old);
      const{qual,with_check,...metadata}=p;const{qual:oldQual,with_check:oldCheck,...oldMetadata}=old;
      assert.deepEqual(metadata,oldMetadata,'Policy command, roles and restrictive mode preserved');
      if(qual!==oldQual){optimized++;assert(['sync_active_profile_boundary','sync_admin_access','sync_catalog_read'].includes(p.policyname));assert(qual.includes('SELECT sync_private.has_role'));assert.equal(with_check===null,oldCheck===null);}
      else assert.equal(with_check,oldCheck);
    }
    assert(optimized>0,'Existing hot-table constant predicates optimized');
    for(let i=0;i<permissionCases.length;i++){const[id,team,plan]=permissionCases[i];await actor(id);assert.deepEqual(withoutTimestamp(await pull([],team,plan)),permissionSnapshots[i],'Complete snapshot unchanged for '+id);}
    await actor(admin,'postgres');await db.exec(permissionSql);assert.deepEqual(await catalog(),permissionCatalogAfter,'Migration is idempotent');
    await actor(seller);const explain=(await db.query('explain(format json) select count(*) from public.products')).rows;
    assert(JSON.stringify(explain).includes('InitPlan'),'Postgres plans statement-local permission checks');
    await actor(admin,'postgres');
    check('statement-local authorization: identical snapshots across seven role/operator scopes, unchanged policy metadata/catalog, idempotency and InitPlan');
`;
source=source.replace(anchor,anchor+extra);
const testModule=new Module(file,module);testModule.filename=file;testModule.paths=Module._nodeModulePaths(path.dirname(file));testModule._compile(source,file);
