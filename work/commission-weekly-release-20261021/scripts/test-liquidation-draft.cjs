require('fake-indexeddb/auto');
const assert=require('node:assert/strict');
const {fixture}=require('./test-sync-recovery.cjs');
const {makeDb}=require('./test-sync-durability.cjs');
const fs=require('node:fs');
async function run(){
  const db=makeDb(); await db.delete(); await db.open();
  try{
    const f=fixture({realDb:db});
    const repository=f.load('@/lib/offline/localLiquidationDraft');
    const issues=f.load('@/domain/routes/liquidationIssues');
    assert.equal(issues.requiresLiquidationJustification({type:'documents',code:'MISSING_REMISSIONS'}),false);
    assert.equal(issues.requiresLiquidationJustification({type:'cash',code:'CASH_SHORTAGE'}),true);
    assert.equal(issues.isTechnicalLiquidationBlock({type:'documents',code:'PAYMENT_WITHOUT_SALE'}),true);
    const source=repository.liquidationDraftSource(91,[{productId:'p',quantity:3},{productId:'z',quantity:0}]);
    const input={userId:'supervisor',operatorId:'matca',closureId:'closure',source,cash:'91.00',counts:{p:'2',z:'0'},notes:'Una pieza faltante',step:4};
    const saved=await repository.saveLiquidationDraft(input,0);
    assert.equal(saved.revision,1);
    db.close();await db.open();
    assert.equal((await repository.loadLiquidationDraft('supervisor','matca','closure')).counts.z,'0');
    assert.equal((await repository.loadLiquidationDraft('supervisor','matca','closure')).notes,input.notes);
    assert.equal(await repository.loadLiquidationDraft('other','matca','closure'),undefined);
    assert.equal(await repository.loadLiquidationDraft('supervisor','other','closure'),undefined);
    await assert.rejects(repository.saveLiquidationDraft({...input,cash:'0'},0),/otra pestana/);
    assert.equal((await repository.loadLiquidationDraft('supervisor','matca','closure')).cash,'91.00');
    const latest=await repository.saveLiquidationDraft({...input,cash:'',counts:{p:'',z:'0'}},1);
    assert.equal(latest.cash,'','blank stays blank, never silently becomes zero');
    const fail=()=>{throw new Error('Disk full');};
    db.liquidationDrafts.hook('updating',fail);
    await assert.rejects(repository.saveLiquidationDraft(input,2),/Disk full/);
    db.liquidationDrafts.hook('updating').unsubscribe(fail);
    assert.equal((await repository.loadLiquidationDraft('supervisor','matca','closure')).revision,2);
    assert.notEqual(source,repository.liquidationDraftSource(104,[{productId:'p',quantity:3},{productId:'z',quantity:0}]),'changed source must require review');
    assert.equal(source,repository.liquidationDraftSource(91,[{productId:'z',quantity:0},{productId:'p',quantity:3}]),'cosmetic row order is not a conflict');
    assert.equal(await db.routeReceptions.count(),0);
    assert.equal(await db.syncQueue.count(),0,'draft saving is not a financial confirmation');
    const otherDb=makeDb();await otherDb.open();
    try{
      const other=fixture({realDb:otherDb}).load('@/lib/offline/localLiquidationDraft');
      const concurrent={...input,closureId:'concurrent'};
      const attempts=await Promise.allSettled([repository.saveLiquidationDraft(concurrent,0),other.saveLiquidationDraft({...concurrent,cash:'90'},0)]);
      assert.equal(attempts.filter(result=>result.status==='fulfilled').length,1,'two independent tabs cannot overwrite one another');
    }finally{otherDb.close();}
    const corruptKey=repository.liquidationDraftKey('supervisor','matca','corrupt');
    await db.liquidationDrafts.put({...input,key:corruptKey,closureId:'corrupt',cash:null,revision:1});
    await assert.rejects(repository.loadLiquidationDraft('supervisor','matca','corrupt'),/no es valida/);
    assert.ok(await db.liquidationDrafts.get(corruptKey),'invalid draft is preserved for backup, never silently discarded');
    const page=fs.readFileSync('src/pages/RouteReceptionDetailPage.tsx','utf8');
    assert.match(page,/await persistDraftBeforeClose\(\)/);
    assert.match(page,/Reintentar sincronizacion/);
    assert.match(page,/processSyncQueue\(\{retryErrors:true\}\)/);
    assert.match(page,/getRouteReceptionDetail\(routeClosureId, true\)/);
    assert.match(fs.readFileSync('src/pages/SyncPage.tsx','utf8'),/createRecoveryBackup\(APP_RELEASE\)/);
    console.log('PASS: liquidation draft restart, exact blanks/zeros/notes, account/operator isolation, concurrent-tab rejection, storage rollback, changed-source detection and separate confirmation retry.');
  }finally{await db.delete();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
