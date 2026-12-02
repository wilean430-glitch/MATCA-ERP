require('fake-indexeddb/auto');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { randomUUID: uuid, createHash } = require('node:crypto');
const { makeDb } = require('./test-sync-durability.cjs');
const { fixture } = require('./test-sync-recovery.cjs');
function canonical(v) { return Array.isArray(v) ? '['+v.map(canonical).join(',')+']' : v&&typeof v==='object' ? '{'+Object.keys(v).sort().filter(k=>v[k]!==undefined).map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}' : JSON.stringify(v)??'null'; }
function signed(input) { const {checksum,...body}=structuredClone(input); return {...body,checksum:createHash('sha256').update(canonical(body)).digest('hex')}; }
async function run() {
  const db=makeDb(); await db.delete(); await db.open();
  let checks=0;
  try {
    const storage={length:0,key:()=>null,getItem:()=>null,setItem(){},removeItem(){}};
    const f=fixture({realDb:db,storage}),recovery=f.load('@/lib/offline/localRecovery'),user=f.control.userId,op=uuid(),event=uuid();
    const context={operator_id:op,admin_id:user,captured_at:new Date().toISOString(),workers:[{id:user,name:'Test',roles:['Prospector']}],stores:[],routes:[],stops:[],prospects:[],source:{edition:'test'}};
    const workspace={key:`denue:workspace:${user}:${op}`,userId:user,value:JSON.stringify({context,catalog:[],plans:[]})};
    const contact={key:`denue:contact:${user}:${op}:${event}`,userId:user,value:JSON.stringify({planId:uuid(),id:'10001',eventId:event,outcome:'closed',note:'Volver',followUp:null,version:1,occurredAt:new Date().toISOString()})};
    await db.recoverySnapshots.bulkPut([workspace,contact]);
    const backup=await recovery.createRecoveryBackup('stage-3-test'); await recovery.validateRecoveryBackup(backup); checks++;
    assert.equal(backup.tables.recoverySnapshots.filter(r=>r.key.startsWith('denue:')).length,2); checks++;
    for (const mutate of [
      b=>b.tables.recoverySnapshots[0].userId=uuid(),
      b=>b.tables.recoverySnapshots[0].key=`denue:workspace:${user}:${uuid()}`,
      b=>b.tables.recoverySnapshots[0].value='{broken',
      b=>b.tables.recoverySnapshots[0].value=JSON.stringify({context:{...context,operator_id:uuid()},plans:[],catalog:[]}),
      b=>b.tables.recoverySnapshots[0].value=JSON.stringify({context,catalog:[],plans:[{id:'broken'}]}),
      b=>b.tables.recoverySnapshots[1].key=`denue:contact:${user}:${op}:${uuid()}`,
      b=>b.tables.recoverySnapshots[1].value=JSON.stringify({...JSON.parse(contact.value),eventId:uuid()}),
      b=>b.tables.recoverySnapshots[1].value=JSON.stringify({...JSON.parse(contact.value),outcome:'create_sale'}),
      b=>b.tables.recoverySnapshots[1].value=JSON.stringify({...JSON.parse(contact.value),version:-1}),
      b=>b.tables.recoverySnapshots[1].value=JSON.stringify({...JSON.parse(contact.value),followUp:'2026-02-31'}),
    ]) { const bad=structuredClone(backup);mutate(bad);await assert.rejects(recovery.validateRecoveryBackup(signed(bad)));checks++; }
    const damaged=structuredClone(backup); damaged.tables.recoverySnapshots[1].value='{}';await assert.rejects(recovery.validateRecoveryBackup(damaged),/alterado/);checks++;
    await db.recoverySnapshots.clear();
    const restored=await recovery.restoreRecoveryBackup(backup);assert(restored.added>=2);checks++;
    assert.equal(await db.recoverySnapshots.count(),2);checks++;
    await recovery.restoreRecoveryBackup(backup);assert.equal(await db.recoverySnapshots.count(),2);checks++;
    assert.equal(await db.syncQueue.count(),0);assert.equal(await db.inventory.count(),0);checks+=2;
    const futureKey='matca:future-unsupported:'+user;
    await db.recoverySnapshots.put({key:futureKey,userId:user,value:'{}'});
    await assert.rejects(recovery.createRecoveryBackup('future-contract'),/invalida/);checks++;
    assert(await db.recoverySnapshots.get(futureKey),'unsupported data is retained, never silently dropped');checks++;
    await db.recoverySnapshots.delete(futureKey);
    if(process.argv[2]) {
      const real=JSON.parse(fs.readFileSync(process.argv[2],'utf8').replace(/^\uFEFF/,''));
      f.control.userId=real.userId;f.load('@/lib/offline/syncIdentity').setSyncIdentity(real.userId);
      await recovery.validateRecoveryBackup(real);checks++;
      assert(real.tables.recoverySnapshots.some(r=>r.key.startsWith('denue:workspace:')));checks++;
    }
    fs.mkdirSync('outputs/verification',{recursive:true});fs.writeFileSync(process.argv[2]?'outputs/verification/denue-recovery-real.json':'outputs/verification/denue-recovery.json',JSON.stringify({passed:true,checks,realBackupValidated:!!process.argv[2],realBackupModified:false,hostedWrites:0,duplicateRestoreSafe:true,inventoryReplay:false},null,2));
    console.log(`PASS: ${checks} DENUE recovery checks; scoped snapshots, checksum, invalid payload rejection, duplicate restore and no inventory replay.`);
  } finally { await db.delete(); }
}
run().catch(error=>{console.error(error);process.exitCode=1;});

