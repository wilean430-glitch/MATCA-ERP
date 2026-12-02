require('fake-indexeddb/auto');
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const { makeDb } = require('./test-sync-durability.cjs');
const { fixture } = require('./test-sync-recovery.cjs');

async function run() {
  const db = makeDb(); await db.delete(); await db.open();
  let f, failProjection = false, switchDuringProjection = false;
  const received = [];
  f = fixture({ realDb: db, moduleOverrides: {
    '@/lib/offline/syncSnapshotProjection': { projectSyncSnapshot: async snapshot => {
      received.push(structuredClone(snapshot));
      await f.load('@/lib/offline/remoteCache').cacheRemoteRows('products', snapshot.products);
      if (switchDuringProjection) f.load('@/lib/offline/syncIdentity').setSyncIdentity(randomUUID());
      if (failProjection) throw Object.assign(new Error('Disk full'), { name: 'QuotaExceededError' });
    } },
  } });
  const { pullSharedSnapshot } = f.load('@/lib/offline/incrementalPull');
  const identity = f.load('@/lib/offline/syncIdentity');
  const user = f.control.userId, product = randomUUID(), second = '01990abc-0000-7000-8000-000000000001';
  const rows = new Map();
  const put = row => rows.set('products:' + row.id, { table: 'products', id: row.id,
    hash: createHash('md5').update(JSON.stringify(row)).digest('hex'), row });
  let manipulate = null, afterRead = null, requests = 0;
  f.control.rpc = async (name, args) => {
    requests++; assert.equal(name, 'pull_sync_delta');
    const known = new Map(args.p_known.map(entry => [entry.table + ':' + entry.id, entry]));
    const data = { protocol: 1, complete: true,
      scope: { userId: f.control.userId, includeTeam: args.p_include_team, includePlanning: args.p_include_planning },
      snapshotAt: '2026-10-15T07:00:00Z', totalRows: rows.size,
      changes: [...rows].filter(([key, row]) => known.get(key)?.hash !== row.hash).map(([, row]) => structuredClone(row)),
      removed: args.p_known.filter(entry => !rows.has(entry.table + ':' + entry.id)).map(({ table, id }) => ({ table, id })) };
    if (manipulate) manipulate(data);
    if (afterRead) await afterRead(args);
    return { data, error: null };
  };
  const snapshot = async () => {
    const output = {};
    for (const name of ['products', 'syncSourceRows', 'syncPullState', 'syncQueue']) output[name] = await db.table(name).toArray();
    return output;
  };
  try {
    put({ id: product, name: 'Natural', current_stock: 10, updated_at: '2026-10-15T00:00:00Z' });
    const initial = await pullSharedSnapshot(user);
    assert.equal(initial.changed, 1); assert.equal(await db.syncSourceRows.count(), 1);
    assert.equal((await db.products.get(product)).current_stock, 10);
    const quiet = await pullSharedSnapshot(user);
    assert.equal(quiet.changed, 0); assert.equal(quiet.removed, 0);
    assert.equal(received.at(-1).products.length, 1, 'projection is complete even when wire delta is empty');
    db.close(); await db.open();
    assert.equal((await pullSharedSnapshot(user)).changed, 0, 'manifest survives database restart');
    // Identical timestamps cannot hide a change; rows without updated_at work too.
    put({ id: product, name: 'Natural changed', current_stock: 11, updated_at: '2026-10-15T00:00:00Z' });
    put({ id: second, name: 'No timestamp', current_stock: 8 });
    assert.equal((await pullSharedSnapshot(user)).changed, 2);
    assert.equal((await db.products.get(product)).current_stock, 11);
    const engine = f.load('@/lib/offline/sync-engine');
    await engine.enqueueOfflineOperation({ localId: product, entityName: 'product', tableName: 'products',
      operation: 'update', payload: { id: product, sale_price: 20 } });
    put({ id: product, name: 'Server replacement', current_stock: 99 });
    await pullSharedSnapshot(user);
    assert.equal((await db.products.get(product)).current_stock, 11, 'pending local edit survives complete remote snapshot');
    rows.delete('products:' + second);
    assert.equal((await pullSharedSnapshot(user)).removed, 1);
    const archive = (await db.syncSourceRows.toArray()).find(row => row.recordId === second);
    assert.equal(archive.available, false); assert.equal(archive.row.current_stock, 8, 'removed raw row remains recoverable audit context');
    assert.equal((await pullSharedSnapshot(user)).removed, 0, 'already archived ids are not requested as active');
    for (const corrupt of [
      packet => { packet.complete = false; }, packet => { packet.protocol = 2; },
      packet => { packet.scope.userId = randomUUID(); }, packet => { packet.totalRows++; },
      packet => { packet.removed.push({ table: 'products', id: randomUUID() }); },
      packet => { packet.changes.push({ table: 'auth.users', id: product, hash: 'a'.repeat(32), row: { id: product } }); },
      packet => { packet.changes.push({ table: 'products', id: product, hash: 'bad', row: { id: product } }); },
      packet => { packet.changes.push(...packet.changes); },
    ]) {
      put({ id: product, name: randomUUID(), current_stock: 99 });
      const before = await snapshot(); manipulate = corrupt;
      await assert.rejects(pullSharedSnapshot(user), /descarga completa/);
      manipulate = null; assert.deepEqual(await snapshot(), before, 'invalid packet cannot advance manifest or change cache');
    }
    failProjection = true;
    const beforeFailure = await snapshot();
    await assert.rejects(pullSharedSnapshot(user), /Disk full/);
    assert.deepEqual(await snapshot(), beforeFailure, 'quota failure rolls back all raw rows, cache and success cursor');
    failProjection = false;
    const stateBeforeSwitch = await snapshot();
    afterRead = async () => identity.setSyncIdentity(randomUUID());
    await assert.rejects(pullSharedSnapshot(user));
    afterRead = null; identity.setSyncIdentity(user);
    assert.deepEqual(await snapshot(), stateBeforeSwitch, 'account change during RPC rejects the entire download');
    switchDuringProjection = true;
    await assert.rejects(pullSharedSnapshot(user));
    switchDuringProjection = false; identity.setSyncIdentity(user);
    assert.deepEqual(await snapshot(), stateBeforeSwitch, 'account change during local commit rolls back');
    await db.syncMetadata.put({ key: 'outbox', owner: 'other-tab', expiresAt: Date.now() + 60000 });
    const calls = requests;
    await assert.rejects(pullSharedSnapshot(user), error => error.code === 'SYNC_BUSY');
    assert.equal(requests, calls, 'cross-tab busy lease avoids even starting a remote pull');
    await db.syncMetadata.delete('outbox');
    await pullSharedSnapshot(user);
    const ownManifest = (await db.syncSourceRows.toArray()).filter(row => row.userId === user);
    const otherUser = randomUUID(); f.control.userId = otherUser; identity.setSyncIdentity(otherUser);
    assert.equal((await pullSharedSnapshot(otherUser, { includeTeam: true })).changed, rows.size, 'a different account/scope starts a separate manifest');
    assert.deepEqual((await db.syncSourceRows.toArray()).filter(row => row.userId === user), ownManifest);
    console.log('PASS: initial/delta/quiet/restart, unchanged timestamps, archived removals, pending edits, schema/completeness rejection, quota/account rollback, account/scope isolation and cross-tab lease.');
  } finally { await db.delete(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
