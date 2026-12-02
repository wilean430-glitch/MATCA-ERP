const fs = require('node:fs');
require('fake-indexeddb/auto');
const Dexie = require('dexie');
const { fixture } = require('./test-sync-recovery.cjs');
const { makeDb } = require('./test-sync-durability.cjs');
(async () => {
 const snapshot = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
 const db = makeDb(); await db.delete(); await db.open();
 try {
  const network = () => { throw Error('Unexpected network'); };
  const f = fixture({ realDb: db, online: false, moduleOverrides: { dexie: Dexie, '@/lib/supabase/client': { supabase: { from: network, rpc: network } } } });
  const seller = 'b414788b-c1a5-456a-8e85-ed1cff616d9c';
  f.control.userId = seller;
  f.load('@/lib/offline/syncIdentity').setSyncIdentity(seller);
  const rows = {};
  for (const c of snapshot.changes) (rows[c.table] ??= []).push(c.row);
  await db.transaction('rw', db.tables, () => f.load('@/lib/offline/syncSnapshotProjection').projectSyncSnapshot(rows, { userId: seller, scope: 'team:0;planning:0', readStartedAt: Date.now() + 1000 }));
  const inventory = await f.load('@/lib/offline/localInventoryRepository').getLocalInventoryForSeller(seller, '9eb71413-8d16-4f6a-84cc-19dd6588f7bc', false);
  console.log(JSON.stringify({ inventory, queue: await db.syncQueue.count() }));
 } finally { await db.delete(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
