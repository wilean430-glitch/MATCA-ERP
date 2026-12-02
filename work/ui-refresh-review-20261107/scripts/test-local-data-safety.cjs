require('fake-indexeddb/auto');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const ts=require('typescript');
const {makeDb}=require('./test-sync-durability.cjs');
const {fixture}=require('./test-sync-recovery.cjs');
async function run(){
  const db=makeDb();await db.delete();await db.open();
  let confirmed=0;
  const epoch={isCurrentDataEpochConfirmed:()=>false,confirmCurrentDataEpoch:()=>confirmed++};
  const f=fixture({realDb:db,moduleOverrides:{'@/lib/offline/dataEpoch':epoch}});
  const safety=f.load('@/lib/offline/localDataSafety');
  try{
    await db.authProfiles.put({user_id:f.control.userId,profile:{},roles:[],updated_at:'now'});
    await safety.initializeEmptyDeviceEpoch();
    assert.equal(confirmed,1,'fresh authenticated installation needs no destructive reset');
    await db.sales.put({local_id:'old',seller_id:f.control.userId,total:13,sync_status:'synced'});
    await safety.initializeEmptyDeviceEpoch();assert.equal(confirmed,1,'existing historical data cannot silently confirm a new epoch');
    for(const status of ['pending','error','syncing','waiting_for_dependency']){
      await db.sales.update('old',{sync_status:status});
      await assert.rejects(db.transaction('rw',db.tables,()=>safety.assertLocalResetSafe()),/protegidos/);
      assert.equal((await db.sales.get('old')).total,13);
    }
    await db.sales.update('old',{sync_status:'synced'});
    await db.syncQueue.add({localId:'foreign',actorUserId:'another',status:'pending'});
    await assert.rejects(db.transaction('rw',db.tables,()=>safety.assertLocalResetSafe()),/protegidos/,'all accounts protected');
    await db.syncQueue.clear();
    await db.liquidationDrafts.put({key:'draft',userId:f.control.userId});
    await assert.rejects(db.transaction('rw',db.tables,()=>safety.assertLocalResetSafe()),/protegidos/);
    const source=fs.readFileSync('src/lib/offline/localStorageHealth.ts','utf8');
    function load(storage){
      const module={exports:{}};
      vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:module.exports,navigator:{storage},window:{dispatchEvent(){}},CustomEvent:class{}});
      return module.exports;
    }
    assert.equal((await load(undefined).getLocalStorageHealth()).persistent,null);
    const denied=load({persisted:async()=>false,persist:async()=>false,estimate:async()=>({usage:90,quota:100})});
    const deniedResult=await denied.getLocalStorageHealth(true);
    assert.equal(deniedResult.persistent,false);assert.equal(deniedResult.warning,true);
    const granted=load({persist:async()=>true,estimate:async()=>({usage:1,quota:100})});
    assert.equal((await granted.getLocalStorageHealth(true)).persistent,true);
    await assert.rejects(load({persist:async()=>{throw new Error('Denied');}}).getLocalStorageHealth(true),/Denied/);
    console.log('PASS: empty-device initialization, retained historical epochs, all pending states/accounts/drafts block cleanup, persistence granted/denied/unsupported and quota warning.');
  }finally{await db.delete();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
