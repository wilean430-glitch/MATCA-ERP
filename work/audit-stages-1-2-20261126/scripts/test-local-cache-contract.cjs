require('fake-indexeddb/auto');
const assert = require('node:assert/strict');
const path = require('node:path');
const repo = process.cwd(), source = path.resolve('work/local-cache-review-20261106');
process.chdir(source);
const { fixture } = require(source + '/scripts/test-sync-recovery.cjs');
const { makeDb } = require(source + '/scripts/test-sync-durability.cjs');
async function run() {
  const db = makeDb(); await db.delete(); await db.open();
  const f = fixture({ realDb: db, online: false });
  const writer = f.load('@/lib/offline/remoteCache');
  let writes = 0, time = '2026-11-06T12:00:00Z';
  f.load('@/lib/offline/offlineTypes').nowIso = () => time;
  const productTable = db.table('products');
  const put = productTable.put.bind(productTable);
  productTable.put = (...args) => { writes++; return put(...args); };
  const remote = { id: 'p', name: 'Papa', created_at: '2020-01-01T00:00:00Z', updated_at: '2026-11-05T00:00:00Z', details: { values: [1, 2], count: 0 } };
  const save = row => writer.cacheRemoteRows('products', [row], undefined, { preserveUnchanged: true });
  try {
    await save(remote); const initial = await db.products.get('p'); const before = writes;
    time = '2026-11-06T13:00:00Z'; await save(structuredClone(remote));
    assert.equal(writes, before); assert.deepEqual(await db.products.get('p'), initial);
    await save({ ...remote, details: { count: 0, values: [1, 2] } }); assert.equal(writes, before, 'Object property order is not business data');
    await db.products.update('p', { updated_offline_at: undefined });
    await save(remote); assert.equal((await db.products.get('p')).updated_offline_at, time, 'Legacy rows missing a valid confirmation timestamp are repaired');
    const values = [
      { values: [2, 1], count: 0 }, { values: [2, 1], count: false },
      { values: [2, 1], count: '0' }, { values: [2, 1], count: null },
      { values: [2, 1], count: undefined }, { values: [2, 1] },
      { values: [2, 1], updated_offline_at: 'nested business field' },
      { values: [2, 1], updated_offline_at: 'changed nested business field' },
    ];
    for (const details of values) { const old = writes; await save({ ...remote, details }); assert.equal(writes, old + 1); assert.deepEqual((await db.products.get('p')).details, details); }
    await save({ ...remote, details: { when: new Date('2020-01-01T00:00:00Z') } });
    await save({ ...remote, details: { when: new Date('2021-01-01T00:00:00Z') } });
    assert.equal((await db.products.get('p')).details.when.getUTCFullYear(), 2021, 'Non-JSON dates never mask a real change');
    await save({ ...remote, updated_at: '2026-11-07T00:00:00Z' });
    const newer = await db.products.get('p'); await save(remote); assert.deepEqual(await db.products.get('p'), newer, 'Older server versions are still rejected');
    await db.syncQueue.put({ localId: 'alias', entityName: 'product', status: 'pending', payload: { remote_id: 'p' } });
    await save({ ...remote, name: 'Do not overwrite', updated_at: '2026-11-08T00:00:00Z' });
    assert.deepEqual(await db.products.get('p'), newer, 'Queued remote aliases protect a legacy synced cache row');
    await db.syncQueue.clear();
    await db.syncQueue.put({ localId: 'movement', entityName: 'warehouse_movement', status: 'pending', payload: { product_id: 'p' } });
    await save({ ...remote, name: 'Do not overwrite warehouse stock', updated_at: '2026-11-08T00:00:00Z' });
    assert.deepEqual(await db.products.get('p'), newer);
    console.log('PASS unchanged rows, object key order, nested values, array order, scalar types, undefined/missing keys, nested timestamp, dates, older versions, pending aliases and warehouse edits');
  } finally { await db.delete(); process.chdir(repo); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
