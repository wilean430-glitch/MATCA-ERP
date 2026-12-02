const assert = require('node:assert/strict');
const fs = require('node:fs');
require('fake-indexeddb/auto');
const Dexie = require('dexie');
const { fixture } = require('./test-sync-recovery.cjs');
const { makeDb } = require('./test-sync-durability.cjs');
async function run() {
  const lines = fs.readFileSync('backups/cicero-sync-recovery-original-20261020.txt', 'utf8').split(/\r?\n/);
  const backup = JSON.parse(lines.filter(line => line.startsWith('{')).at(-1));
  const snapshot = JSON.parse(fs.readFileSync('backups/cicero-recovered-server-snapshot-20261020.json', 'utf8'));
  const db = makeDb(); await db.delete(); await db.open();
  try {
    const f = fixture({ realDb: db, atomicSales: true, atomicUpdates: true, guardedVisits: true, documentColumns: true, moduleOverrides: { dexie: Dexie } });
    f.control.userId = backup.userId;
    f.load('@/lib/offline/syncIdentity').setSyncIdentity(backup.userId);
    for (const [name, rows] of Object.entries(backup.tables)) {
      if (db.tables.some(table => table.name === name)) await db.table(name).bulkPut(rows);
    }
    await db.syncQueue.bulkPut(backup.records);
    for (const change of snapshot.changes) f.remote.set(change.table + ':' + change.id, change.row);
    const calls = [];
    f.control.rpc = async (name, args) => {
      calls.push(name);
      if (name === 'update_sale_with_items') {
        const sale = f.remote.get('sales:' + args.p_sale.id);
        assert.ok(sale);
        assert.equal(args.p_sale.total, sale.total);
        const items = [...f.remote].filter(([key, row]) => key.startsWith('sale_items:') && row.sale_id === sale.id && !row.deleted_at && !row.superseded_by).map(([, row]) => row);
        assert.equal(args.p_items.length, items.length);
        for (const item of args.p_items) {
          const stored = items.find(row => row.id === item.id && row.product_id === item.product_id);
          assert.ok(stored);
          for (const field of ['quantity', 'unit_price', 'discount_amount', 'subtotal']) assert.equal(Number(item[field]), Number(stored[field]));
        }
        return { data: { id: sale.id, updated_at: sale.updated_at,
          item_ids: items.map(row => ({ id: row.id, product_id: row.product_id, updated_at: row.updated_at })) }, error: null };
      }
      if (name === 'sync_visit') {
        const visit = f.remote.get('visits:' + args.p_visit.id);
        assert.equal(visit.status, 'cerrada');
        return { data: { id: visit.id, updated_at: visit.updated_at }, error: null };
      }
      throw Error('Unexpected RPC: ' + name);
    };
    f.control.beforeWrite = ({ table, payload }) => {
      assert.equal(table, 'prospects', 'financial, route and stock retries must only acknowledge existing rows');
      assert.ok(['2e5f1c24-7f70-5d86-adbd-ff7d5faf9ac1', 'dee2a5a6-0de7-5e68-80dc-905fbf0d6fa0'].includes(payload.first_sale_id));
    };
    await f.processor.processSyncQueue({ retryErrors: true });
    const unresolved = (await db.syncQueue.toArray()).filter(row => row.status !== 'synced');
    assert.deepEqual(unresolved.map(row => ({ id: row.id, entity: row.entityName, error: row.errorMessage })), []);
    assert.ok(f.writes.every(write => write.table === 'prospects'), 'no repeated financial or inventory writes');
    console.log('PASS: original Cicero backup retries all 27 blocked records; only two nonfinancial prospect links are refreshed.', calls);
  } finally { await db.delete(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
