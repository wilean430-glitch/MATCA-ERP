const assert = require('node:assert/strict');
const { fixture } = require('./test-sync-recovery.cjs');

async function run() {
  const cases = [
    ['offline', { online: false }],
    ['paused', {}, f => f.processor.setSyncProcessingPaused(true)],
    ['session', {}, f => { f.control.userId = null; }],
    ['data_epoch', { moduleOverrides: { '@/lib/offline/dataEpoch': { isCurrentDataEpochConfirmed: () => false } } }],
    ['busy', { moduleOverrides: { '@/lib/offline/syncLease': { withSyncLease: async (run, unavailable) => unavailable } } }],
  ];
  for (const [reason, options, setup] of cases) {
    const f = fixture(options);
    if (setup) setup(f);
    await f.db.syncQueue.add({ localId: 'untouched', status: 'error', payload: { total: 416 }, retryCount: 7 });
    const before = await f.db.syncQueue.toArray();
    const result = await f.processor.processSyncQueue({ retryErrors: true });
    assert.equal(result.started, false);
    assert.equal(result.reason, reason);
    assert.deepEqual(await f.db.syncQueue.toArray(), before, 'blocked starts never discard or acknowledge pending data');
    assert.equal(f.writes.length, 0);
    const message = f.load('@/lib/offline/syncRunFeedback').syncStartFeedback(result);
    assert.ok(message.length > 30);
    if (reason === 'busy') assert.match(message, /90 segundos/);
  }
  console.log('PASS: distinct sync-start causes, safe busy-lock feedback and unchanged pending data.');
}
run().catch(error => { console.error(error); process.exitCode = 1; });
