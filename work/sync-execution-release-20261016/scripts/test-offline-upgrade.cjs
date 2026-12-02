require('fake-indexeddb/auto');
const assert = require('node:assert/strict');
const Dexie = require('dexie').default;
const { makeDb } = require('./test-sync-durability.cjs');

async function run(version) {
  const current = makeDb();
  await current.delete(); await current.open();
  const oldStores = Object.fromEntries(current.tables
    .filter(table => !['syncSourceRows','syncPullState'].includes(table.name))
    .filter(table => !(version === 13 ? ['inventoryApplications', 'syncMetadata', 'commissionPayments', 'liquidationDrafts', 'recoverySnapshots'] : version === 17 ? ['recoverySnapshots'] : []).includes(table.name))
    .map(table => [table.name, [table.schema.primKey.src, ...table.schema.indexes.map(index => index.src)].join(',')]));
  await current.delete();
  const old = new Dexie(current.name);
  old.version(version).stores(oldStores);
  await old.open();
  const sale = { local_id: 'legacy-sale', total: 2106, sync_status: 'pending' };
  const stock = { local_id: 'legacy-stock', product_id: 'p', seller_id: 's', quantity: 43, sync_status: 'synced' };
  const operation = { localId: 'legacy-sale', entityName: 'sale', tableName: 'sales', operation: 'upsert', status: 'pending', payload: { total: 2106 } };
  await old.table('sales').put(sale);
  await old.table('inventory').put(stock);
  await old.table('syncQueue').add(operation);
  const draft = {key:'old-draft',userId:'supervisor',cash:'',counts:{p:'0'},notes:'Preservar'};
  if (version >= 17) await old.table('liquidationDrafts').put(draft);
  old.close();
  const upgraded = makeDb();
  try {
    await upgraded.open();
    assert.equal(upgraded.verno, 19);
    assert.deepEqual(await upgraded.sales.get(sale.local_id), sale);
    assert.deepEqual(await upgraded.inventory.get(stock.local_id), stock);
    assert.equal((await upgraded.syncQueue.toArray())[0].payload.total, 2106);
    assert.equal(await upgraded.syncQueue.count(), 1, 'upgrade never clears pending outbox');
    assert.equal(await upgraded.inventoryApplications.count(), 0);
    assert.equal(await upgraded.commissionPayments.count(), 0);
    assert.equal(await upgraded.warehouseOrders.count(), 0);
    assert.equal(await upgraded.warehouseMovements.count(), 0);
    assert.equal(await upgraded.liquidationDrafts.count(), version >= 17 ? 1 : 0);
    if (version >= 17) assert.deepEqual(await upgraded.liquidationDrafts.get(draft.key),draft);
    assert.equal(await upgraded.recoverySnapshots.count(), 0);
    assert.equal(await upgraded.syncSourceRows.count(), 0);
    assert.equal(await upgraded.syncPullState.count(), 0);
    console.log(`PASS: v${version} to v19 upgrade preserves business data, pending outbox and drafts; derived manifests start empty.`);
  } finally { await upgraded.delete(); }
}
run(13).then(()=>run(17)).then(()=>run(18)).catch(error => { console.error(error); process.exitCode = 1; });
