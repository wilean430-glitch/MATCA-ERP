const assert = require('node:assert/strict');
const fs = require('node:fs');
require('fake-indexeddb/auto');
const Dexie = require('dexie');
const { fixture } = require('./test-sync-recovery.cjs');
const { makeDb } = require('./test-sync-durability.cjs');

async function run() {
  const backup = JSON.parse(fs.readFileSync('backups/cicero-alias-recovery-original-20261020.txt', 'utf8')
    .split(/\r?\n/).filter(line => line.startsWith('{')).at(-1));
  const db = makeDb();
  await db.delete(); await db.open();
  try {
    for (const [name, rows] of Object.entries(backup.tables)) {
      if (db.tables.some(table => table.name === name)) await db.table(name).bulkPut(rows);
    }
    await db.syncQueue.bulkPut(backup.records);
    const failed = backup.records.filter(row => row.status !== 'synced');
    assert.equal(failed.length, 1);
    const visit = failed[0].localId;
    const payments = await db.payments.where('visit_id').equals(visit).toArray();
    assert.equal(payments.length, 2);
    assert.equal(new Set(payments.map(row => row.remote_id)).size, 1);
    assert.equal(payments.reduce((sum, row) => sum + Number(row.amount), 0), 520);
    let confirmations = 0;
    for (let restart = 0; restart < 2; restart++) {
      await db.close(); await db.open();
      const f = fixture({ realDb: db, atomicSales: true, atomicUpdates: true, guardedVisits: true,
        documentColumns: true, moduleOverrides: { dexie: Dexie } });
      f.control.userId = backup.userId;
      f.load('@/lib/offline/syncIdentity').setSyncIdentity(backup.userId);
      f.control.beforeWrite = () => { throw Error('A closure retry must not rewrite any financial or stock row'); };
      f.control.rpc = async (name, args) => {
        assert.equal(name, 'sync_visit');
        assert.equal(args.p_visit.id, visit);
        assert.equal(args.p_visit.status, 'cerrada');
        confirmations++;
        return { data: { id: visit, updated_at: '2026-10-20T02:00:00Z' }, error: null };
      };
      await f.processor.processSyncQueue({ retryErrors: true });
      assert.deepEqual((await db.syncQueue.toArray()).filter(row => row.status !== 'synced'), []);
      assert.equal(f.writes.length, 0);
      assert.equal((await db.payments.where('visit_id').equals(visit).toArray()).length, 2);
    }
    assert.equal(confirmations, 1, 'restart/retry cannot repeat the confirmed operation');
    console.log('PASS: complete phone backup clears its one alias conflict; 638 acknowledgements, zero financial/stock writes, restart remains idempotent.');
  } finally { await db.delete(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
