require('fake-indexeddb/auto');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {fixture}=require('./test-sync-recovery.cjs');
const {makeDb}=require('./test-sync-durability.cjs');
async function run(){
  const db=makeDb();await db.delete();await db.open();
  let operator=randomUUID();let f;
  try{
    f=fixture({realDb:db,moduleOverrides:{'@/lib/offline/localWarehouseRepository':{
      getWarehouseScope:async()=>({operatorId:operator,identity:f.load('@/lib/offline/syncIdentity').getSyncIdentity(),admin:false})}}});
    await db.authProfiles.put({user_id:f.control.userId,roles:['Produccion'],profile:{},updated_at:new Date().toISOString()});
    const rows=Array.from({length:6001},(_,id)=>({id:String(id),product_id:randomUUID(),quantity:1,kind:'sale'}));
    let mode='normal';
    f.control.rpc=async(name,args)=>{
      assert.equal(name,'get_production_demand');assert.equal(args.p_operator,operator);
      if(args.p_offset===500 && mode==='failure') return {data:null,error:new Error('Offline')};
      if(args.p_offset===500 && mode==='switch') f.load('@/lib/offline/syncIdentity').setSyncIdentity(randomUUID());
      return {data:rows.slice(args.p_offset,args.p_offset+args.p_limit),error:null};
    };
    const api=f.load('@/features/planning/planningService');
    const complete=await api.fetchProductionDemand();assert.equal(complete.rows.length,6001);assert.equal(complete.source,'supabase');
    assert.equal((await db.authProfiles.get(f.control.userId)).planningDemand.rows.length,6001);
    mode='failure';const fallback=await api.fetchProductionDemand();assert.equal(fallback.rows.length,6001);assert.equal(fallback.source,'indexeddb');
    operator=randomUUID();await assert.rejects(api.fetchProductionDemand(),/este operador/);
    mode='switch';await assert.rejects(api.fetchProductionDemand(),e=>e.code==='SYNC_SESSION_CHANGED');
    console.log('PASS: scoped production demand full pagination, durable complete fallback, operator change and account-switch rejection.');
  }finally{await db.delete();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
