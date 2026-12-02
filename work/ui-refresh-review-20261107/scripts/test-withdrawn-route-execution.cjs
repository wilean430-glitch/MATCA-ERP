require('fake-indexeddb/auto');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { fixture } = require('./test-sync-recovery.cjs');
const { makeDb } = require('./test-sync-durability.cjs');

async function withFixture(test) {
  const db = makeDb();
  await db.delete(); await db.open();
  try { await test(fixture({ realDb: db })); } finally { await db.delete(); }
}

async function damaged(f) {
  const id = '81851c49-414a-4277-976d-34364564dfb9';
  const original = { id, local_id: id, remote_id: id, seller_id: f.control.userId, route_id: randomUUID(),
    operator_id: randomUUID(), status: 'active', completed_at: null, started_at: '2026-09-30T18:42:07.018Z',
    created_offline_at: '2026-09-30T18:42:07.021Z', sync_status: 'synced' };
  const historicalId = await f.db.syncQueue.add({ localId: id, entityName: 'route_execution', tableName: 'route_executions',
    operation: 'update', payload: original, status: 'synced', retryCount: 0, actorUserId: f.control.userId,
    createdAt: '2026-09-30T18:42:07.047Z', updatedAt: '2026-09-30T18:42:10.990Z' });
  const local = { ...original, started_at: '2026-10-17T03:25:57.907Z', seller_load_id: randomUUID(),
    created_offline_at: '2026-10-17T03:25:57.908Z', sync_status: 'error', sync_error: 'PGRST116',
    sync_unavailable_at: '2026-10-17T03:24:23.094Z', deleted_at: '2026-10-17T03:24:23.094Z', active: false, is_active: false };
  await f.db.routeExecutions.put(local);
  const queueId = await f.db.syncQueue.add({ localId: id, entityName: 'route_execution', tableName: 'route_executions',
    operation: 'update', payload: local, status: 'error', revision: 3, retryCount: 3, actorUserId: f.control.userId,
    createdAt: '2026-10-17T03:24:50.893Z', updatedAt: '2026-10-17T03:26:02.829Z' });
  const journeyId = randomUUID();
  const journey = { id: journeyId, local_id: journeyId, remote_id: journeyId, seller_id: f.control.userId,
    route_id: local.route_id, operator_id: local.operator_id, status: 'active', sync_status: 'synced',
    started_at: '2026-10-17T03:24:50.869Z', finished_at: null };
  await f.db.sellerJourneys.put(journey);
  f.remote.set('seller_journeys:' + journeyId, journey);
  return { id, local, original, queueId, historicalId, journey };
}

async function run() {
  await withFixture(async f => {
    const d = await damaged(f);
    const repo = f.load('@/lib/offline/localRouteRepository');
    const next = await repo.saveLocalRouteExecution({ seller_id: f.control.userId, route_id: d.local.route_id,
      operator_id: d.local.operator_id, status: 'active', started_at: '2026-10-17T03:30:00Z' });
    assert.notEqual(next.local_id, d.id, 'new departure cannot reuse withdrawn execution');
    assert.equal(next.remote_id, null);
    assert.equal(next.deleted_at, undefined);
    assert.equal((await f.db.routeExecutions.get(d.id)).started_at, d.local.started_at, 'old row untouched');
    const repeated = await repo.saveLocalRouteExecution({ seller_id: f.control.userId, route_id: d.local.route_id,
      status: 'active', started_at: '2026-10-17T03:31:00Z' });
    assert.equal(repeated.local_id, next.local_id, 'double start shares live local execution');
    assert.equal(repeated.started_at, next.started_at, 'double start preserves original departure');
    await assert.rejects(repo.saveLocalRouteExecution(d.local), /retirada/);
    assert.equal((await repo.getCachedActiveRouteExecution(f.control.userId)).local_id, next.local_id);
  });

  await withFixture(async f => {
    const d = await damaged(f);
    await f.db.routeExecutions.put(d.original);
    const next = await f.load('@/lib/offline/localRouteRepository').saveLocalRouteExecution({
      seller_id: f.control.userId, route_id: d.local.route_id, operator_id: d.local.operator_id,
      status: 'active', started_at: d.local.started_at,
    });
    assert.notEqual(next.local_id, d.id, 'older live cache also cannot be reused for a different journey');
    assert.equal((await f.db.routeExecutions.get(d.id)).started_at, d.original.started_at);
  });

  await withFixture(async f => {
    const d = await damaged(f);
    const financialId = randomUUID();
    await f.db.sales.put({ local_id: financialId, remote_id: financialId, sync_status: 'synced', total: 91 });
    await f.db.payments.put({ local_id: financialId, remote_id: financialId, sync_status: 'synced', amount: 91 });
    await f.db.inventory.put({ local_id: financialId, remote_id: financialId, sync_status: 'synced', quantity: -7 });
    const financial = JSON.stringify(await Promise.all([f.db.sales.toArray(), f.db.payments.toArray(), f.db.inventory.toArray()]));
    await f.processor.processSyncQueue();
    assert.equal(f.writes.length, 0, 'automatic sync never silently repairs an error');
    await f.load('@/lib/offline/sync-engine').retrySyncRecord(await f.db.syncQueue.get(d.queueId));
    await f.processor.processSyncQueue();
    const recovered = await f.db.syncQueue.get(d.queueId);
    assert.notEqual(recovered.localId, d.id);
    assert.equal(recovered.status, 'synced', 'replacement acknowledged by server');
    assert.equal(f.writes.length, 1);
    assert.equal(f.writes[0].table, 'route_executions');
    assert.equal(f.writes[0].payload.started_at, d.local.started_at);
    assert.equal(f.writes[0].payload.deleted_at, undefined);
    assert.equal(f.remote.has('route_executions:' + d.id), false, 'old server row never resurrected');
    assert.equal((await f.db.routeExecutions.get(d.id)).started_at, d.original.started_at);
    assert.equal((await f.db.syncQueue.get(d.historicalId)).payload.started_at, d.original.started_at);
    const backup = (await f.db.recoverySnapshots.toArray())[0];
    assert.equal(JSON.parse(backup.value).oldQueue.revision, 3);
    const recovery = f.load('@/lib/offline/localRecovery');
    const exported = await recovery.createRecoveryBackup('test-execution-recovery');
    assert.equal((await recovery.validateRecoveryBackup(exported)).tables.recoverySnapshots[0].key, backup.key,
      'post-repair backup remains exportable and valid without replaying archived intent');
    assert.equal(financial, JSON.stringify(await Promise.all([f.db.sales.toArray(), f.db.payments.toArray(), f.db.inventory.toArray()])));
    f.db.close(); await f.db.open();
    await f.processor.processSyncQueue({ retryErrors: true });
    assert.equal(f.writes.length, 1, 'retry after reopen does not duplicate departure');
  });

  for (const reason of ['no-history', 'other-account', 'real-delete', 'closure', 'closed-journey', 'denied', 'old-still-exists']) {
    await withFixture(async f => {
      const d = await damaged(f);
      if (reason === 'no-history') await f.db.syncQueue.delete(d.historicalId);
      if (reason === 'other-account') f.load('@/lib/offline/syncIdentity').setSyncIdentity(randomUUID());
      if (reason === 'real-delete') {
        const payload = { ...d.local, deleted_at: '2026-10-17T03:24:24Z' };
        await f.db.routeExecutions.put(payload); await f.db.syncQueue.update(d.queueId, { payload });
      }
      if (reason === 'closure') await f.db.routeClosures.put({ local_id: randomUUID(), route_execution_id: d.id, sync_status: 'synced' });
      if (reason === 'closed-journey') f.remote.set('seller_journeys:' + d.journey.id, { ...d.journey, status: 'completed' });
      if (reason === 'denied') f.control.deniedTable = 'route_executions';
      if (reason === 'old-still-exists') f.remote.set('route_executions:' + d.id, d.original);
      await f.processor.processSyncQueue({ retryErrors: true });
      assert.equal(f.writes.length, 0, reason + ': no speculative writes');
      assert.equal((await f.db.syncQueue.get(d.queueId)).localId, d.id);
      assert.equal(await f.db.recoverySnapshots.count(), 0);
    });
  }

  await withFixture(async f => {
    const d = await damaged(f);
    const before = JSON.stringify(await Promise.all([f.db.routeExecutions.toArray(), f.db.syncQueue.toArray()]));
    const fail = () => { throw new Error('Injected recovery storage failure'); };
    f.db.recoverySnapshots.hook('creating', fail);
    await assert.rejects(f.processor.processSyncQueue({ retryErrors: true }), /Injected recovery storage failure/);
    f.db.recoverySnapshots.hook('creating').unsubscribe(fail);
    assert.equal(before, JSON.stringify(await Promise.all([f.db.routeExecutions.toArray(), f.db.syncQueue.toArray()])));
    assert.equal(f.writes.length, 0, 'failed recovery is atomic and does not upload');
    await f.processor.processSyncQueue({ retryErrors: true });
    assert.equal((await f.db.syncQueue.get(d.queueId)).status, 'synced');
  });

  await withFixture(async f => {
    const d = await damaged(f);
    let lost = false;
    f.control.afterWrite = ({ table }) => {
      if (table === 'route_executions' && !lost) { lost = true; throw new Error('Network response lost'); }
    };
    await f.processor.processSyncQueue({ retryErrors: true });
    const replacement = (await f.db.syncQueue.get(d.queueId)).localId;
    assert.notEqual(replacement, d.id);
    assert.notEqual((await f.db.syncQueue.get(d.queueId)).status, 'synced');
    f.db.close(); await f.db.open();
    await f.processor.processSyncQueue({ retryErrors: true });
    assert.equal((await f.db.syncQueue.get(d.queueId)).status, 'synced');
    assert.equal([...f.remote.keys()].filter(key => key.startsWith('route_executions:')).length, 1);
    assert.equal((await f.db.syncQueue.get(d.queueId)).localId, replacement, 'lost acknowledgement reuses replacement id');
    assert.equal(await f.db.recoverySnapshots.count(), 1);
  });

  await withFixture(async f => {
    const id = randomUUID();
    await f.seed('route_execution', 'routeExecutions', 'route_executions', { id, remote_id: id,
      seller_id: f.control.userId, route_id: randomUUID(), status: 'active', started_at: '2026-10-17T03:00:00Z' });
    await f.processor.processSyncQueue();
    assert.equal(f.writes.length, 0);
    assert.equal((await f.db.syncQueue.toArray())[0].status, 'error');
    assert.match((await f.db.syncQueue.toArray())[0].errorMessage, /no esta disponible|no tienes acceso/);
  });

  await withFixture(async f => {
    const id = randomUUID();
    const row = { id, remote_id: id, seller_id: f.control.userId, route_id: randomUUID(), status: 'active',
      started_at: '2026-10-17T03:00:00Z', updated_at: '2026-10-17T03:00:01Z' };
    f.remote.set('route_executions:' + id, row);
    await f.seed('route_execution', 'routeExecutions', 'route_executions', row);
    f.control.beforeWrite = ({ table }) => { if (table === 'route_executions') f.remote.get(table + ':' + id).updated_at = '2026-10-17T03:00:02Z'; };
    await f.processor.processSyncQueue();
    assert.equal(f.writes.length, 0, 'concurrent server change is not overwritten');
    assert.equal((await f.db.syncQueue.toArray())[0].status, 'error');
  });
  console.log('PASS: withdrawn route execution prevention, evidence-gated durable recovery, financial preservation, access and concurrent-write guards.');
}
if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1; });
