const assert = require('node:assert/strict');
const { fixture } = require('./test-sync-recovery.cjs');

async function run() {
  const f = fixture();
  const { requestSyncSnapshot } = f.load('@/lib/offline/syncSnapshotRequest');
  let finish;
  f.control.rpc = () => new Promise(resolve => { finish = resolve; });
  let consumed = false;
  await assert.rejects(requestSyncSnapshot([], {}, 20).then(() => { consumed = true; }),
    error => error.code === 'SYNC_DOWNLOAD_TIMEOUT');
  finish({ data: { late: true }, error: null });
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(consumed, false, 'late response must never be applied after timeout');
  f.control.rpc = async (name, args) => {
    assert.equal(name, 'pull_sync_delta');
    assert.equal(args.p_include_team, true);
    return { data: { complete: true }, error: null };
  };
  assert.equal((await requestSyncSnapshot([], { includeTeam: true }, 50)).data.complete, true);
  f.control.rpc = async () => { throw new Error('Network interrupted'); };
  await assert.rejects(requestSyncSnapshot([], {}, 50), /Network interrupted/);
  console.log('PASS: full-body snapshot deadline, ignored late response, successful retry and transport failure cleanup.');
}
run().catch(error => { console.error(error); process.exitCode = 1; });
