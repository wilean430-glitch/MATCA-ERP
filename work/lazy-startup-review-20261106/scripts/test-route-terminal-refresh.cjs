const assert = require('node:assert/strict');
const fs = require('node:fs');
const {fixture} = require('./test-sync-recovery.cjs');

async function run() {
  const f = fixture();
  f.load('@/lib/offline/syncIdentity').setSyncIdentity(f.control.userId);
  const routes = f.load('@/domain/routes/routeExecution');
  const local = {id:'visit', local_id:'visit', remote_id:'visit', store_id:'mercedes',
    route_id:'route', seller_id:f.control.userId, status:'en_curso', sync_status:'pending',
    arrival_at:'2026-10-20T22:44:49Z', updated_at:'2026-10-20T22:45:00Z'};
  await f.db.visits.put(local);
  await f.db.syncQueue.put({id:1, localId:'visit', entityName:'visit', tableName:'visits',
    status:'pending', payload:local});
  const terminal = {...local, status:'cerrada', domain_state:'FINALIZADA', final_outcome:'SIN_VENTA',
    no_sale_reason:'Solo cambios', departure_at:'2026-10-20T22:57:29Z', updated_at:'2026-10-20T22:57:29Z'};
  f.remote.set('visits:visit', terminal);
  const visits = await routes.getRouteVisitsOfflineFirst('route',f.control.userId);
  assert.equal(visits[0].status,'cerrada','stale pending cache cannot cover a terminal server visit');
  const stops = ['mercedes','next'].map((store_id,i)=>({id:store_id,store_id,sequence:i+1}));
  assert.equal(routes.calculateRouteProgress(stops,visits).nextStop.store_id,'next');
  assert.equal((await f.db.visits.get('visit')).status,'en_curso','pending local evidence is preserved');
  assert.equal((await f.db.syncQueue.toArray()).length,1,'no pending operation discarded');
  assert.equal(f.writes.length,0,'no sales, payments, changes or inventory writes');
  assert.equal((await routes.getRouteVisitsOfflineFirst('route',f.control.userId,true))[0].status,'en_curso','offline reads stay local');
  await f.db.syncQueue.update(1,{status:'synced'});
  await f.db.visits.update('visit',{sync_status:'synced'});
  const fresh = await routes.getRouteVisitsOfflineFirst('route',f.control.userId);
  assert.equal(fresh[0].final_outcome,'SIN_VENTA');
  assert.equal((await f.db.visits.get('visit')).domain_state,'FINALIZADA','complete terminal state reaches cache');
  assert.equal(routes.calculateRouteProgress(stops,[{...local,status:'cerrada'}]).nextStop.store_id,'next','pending local completion still advances');
  const page=fs.readFileSync('src/pages/RouteExecutionPage.tsx','utf8');
  for(const event of ['focus','visibilitychange','offline-sync-finished'])assert.ok(page.includes(event));
  assert.ok(page.includes('window.clearInterval(timer)'));
  console.log('PASS: server no-sale closure advances route over stale pending cache, preserves queue/evidence, caches complete state and refreshes visible routes without financial writes.');
}
run().catch(error=>{console.error(error);process.exitCode=1;});
