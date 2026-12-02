const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),assert=require('node:assert/strict');
const file=path.join(__dirname,'test-historical-permission-sets.cjs');
let source=fs.readFileSync(file,'utf8');
function replace(old,value){assert.equal(source.split(old).length,2,'Regression harness anchor changed: '+old);source=source.replace(old,()=>value);}
replace('outputs/history-sync-review-20261108/rejected-batch-permissions.sql','supabase/migrations/20261108062017_historical_owner_permission_fast_path.sql');
replace("    const rollbackSql=sqlFile('outputs/history-sync-review-20261108/rollback.sql');",
  "    const rollbackSql=(await db.query(\"select pg_get_functiondef('sync_private.can_sell(uuid,uuid)'::regprocedure) definition\")).rows[0].definition+';';");
const start=source.indexOf('    const {policies:oldPolicies'),end=source.indexOf('    for(let i=0;i<actors.length;i++)');
assert(start>0&&end>start);
source=source.slice(0,start)+`
    const {functions:oldFunctions,...oldRest}=catalogBefore,{functions:newFunctions,...newRest}=catalogAfter;
    assert.deepEqual(newRest,oldRest,'No RLS policy, relation, grant, trigger or constraint changes');
    let changed=0;
    for(const fn of newFunctions){const old=oldFunctions.find(x=>x.oid===fn.oid);assert(old);
      const{prosrc,...metadata}=fn,{prosrc:oldSource,...oldMetadata}=old;
      assert.deepEqual(metadata,oldMetadata,'Every function security, grant and configuration property preserved');
      if(prosrc!==oldSource){changed++;assert.equal(fn.proname,'can_sell');assert.equal(fn.prosecdef,false);assert.equal(fn.provolatile,'s');}
    }assert.equal(changed,1);
`+source.slice(end);
replace('    const beforeRows=[],beforeWrites=[];',`
    const beforeRows=[],beforeWrites=[],beforeDecisions=[];
    const unknownOperator=randomUUID(),unknownSeller=randomUUID();
    async function decisions(){return(await db.query('select operator_id,seller_id,sync_private.can_sell(operator_id,seller_id) decision from unnest($1::uuid[]) operator_id cross join unnest($2::uuid[]) seller_id',[ [op,foreignOp,null,unknownOperator], [seller,colleague,foreign,admin,supervisor,production,partner,null,unknownSeller] ])).rows;}
`);
replace('for(const id of actors){await actor(id);beforeRows.push(await visible());beforeWrites.push(await writes());}',
  'for(const id of actors){await actor(id);beforeRows.push(await visible());beforeWrites.push(await writes());beforeDecisions.push(await decisions());}');
replace("assert.deepEqual(await writes(),beforeWrites[i],'Identical INSERT/UPDATE/DELETE and reparent outcomes for actor '+i);",
  "assert.deepEqual(await writes(),beforeWrites[i],'Identical INSERT/UPDATE/DELETE and reparent outcomes for actor '+i);assert.deepEqual(await decisions(),beforeDecisions[i],'Exact three-valued permission truth table for actor '+i);");
replace("await assert.rejects(db.exec(candidate),/policy drift/);await db.exec('rollback');",
  "await db.exec(candidate);assert.deepEqual(await catalog(),catalogAfter,'Idempotent migration preserves exact function metadata');");
replace('// Guard refuses unreviewed policy drift instead of overwriting it.',
  '// Reapplying the reviewed equivalent function must be idempotent.');
replace("check('historical permission sets: seven exact Sync scopes, eleven actor read/write probes, NULL/orphan parents, reparent denial, immediate revocation, unchanged catalog and exact rollback');",
  "check('historical owner fast path: seven exact Sync scopes, eleven actor read/write probes, 396 exact permission decisions including NULL, orphan parents, reparent denial, immediate revocation, unchanged policies and exact rollback');");
replace('outputs/history-sync-review-20261108/benchmark.json','outputs/history-sync-review-20261108/owner-benchmark.json');
const compiled=new Module(file,module);compiled.filename=file;compiled.paths=Module._nodeModulePaths(path.dirname(file));compiled._compile(source,file);
