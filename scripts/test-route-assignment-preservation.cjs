const assert = require('node:assert/strict');
const { fixture } = require('./test-sync-recovery.cjs');
async function run() {
  const calls = [];
  let response;
  const supabase = { from() { throw Error('No direct-table fallback is permitted'); }, async rpc(name, args) { calls.push({ name, args }); return response; } };
  const f = fixture({ moduleOverrides: { '@/lib/supabase/client': { supabase } } });
  const api = f.load('@/domain/routes/routeAssignments');
  response = { data: { route_id:'monday', user_id:'seller', assigned_date:'2026-11-23' }, error:null };
  await api.assignSellerToRoute('monday','seller','2026-11-23');
  await api.assignSellerToRoute('monday','seller','2026-11-23');
  assert.equal(calls.length,2); assert.equal(calls[0].name,'assign_fixed_route_to_user');
  assert.deepEqual(calls[0].args,calls[1].args,'retry carries identical assignment identity');
  for (const code of ['42501','PGRST202','23505']) {
    response = { error:{code,message:'Rejected '+code} };
    await assert.rejects(api.assignSellerToRoute('monday','seller','2026-11-23'),new RegExp(code));
  }
  for (const data of [null,{}, {route_id:'other',user_id:'seller',assigned_date:'2026-11-23'}]) {
    response={data,error:null}; await assert.rejects(api.assignSellerToRoute('monday','seller','2026-11-23'),/confirmó/);
  }
  console.log('PASS: current assignment RPC, identical retry, no legacy table writes, permission/schema/conflict rejection and strict acknowledgement. PostgreSQL suite verifies fixed-route history.');
}
run().catch(error=>{console.error(error);process.exitCode=1;});
