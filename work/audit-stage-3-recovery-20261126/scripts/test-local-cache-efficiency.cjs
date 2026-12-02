require('fake-indexeddb/auto');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Dexie = require('dexie');
const { randomUUID } = require('node:crypto');
const repo = process.cwd();
const stamp = '2026-11-06T12:00:00.000Z';
const actor = '11111111-1111-4111-8111-111111111111';
const product = randomUUID(), sale = randomUUID(), visit = randomUUID();
function snapshot(size) {
  const rows = { products: [], sales: [], sale_items: [], visits: [], payments: [] };
  for (let i = 0; i < size; i++) {
    const p = i === 0 ? product : randomUUID(), s = i === 0 ? sale : randomUUID(), v = i === 0 ? visit : randomUUID();
    rows.products.push({ id: p, name: 'Papa ' + i, created_at: stamp, updated_at: stamp, details: { colors: ['verde', 'azul'], dimensions: { grams: 50 } } });
    rows.sales.push({ id: s, seller_id: actor, visit_id: v, total: 26, created_at: stamp, updated_at: stamp });
    rows.sale_items.push({ id: randomUUID(), sale_id: s, product_id: p, quantity: 2, unit_price: 13, subtotal: 26, created_at: stamp, updated_at: stamp });
    rows.visits.push({ id: v, seller_id: actor, status: 'cerrada', arrival_at: stamp, created_at: stamp, updated_at: stamp });
    rows.payments.push({ id: randomUUID(), seller_id: actor, visit_id: v, amount: 26, created_at: stamp, updated_at: stamp });
  }
  return rows;
}
const input = snapshot(150);
function businessRows(rows) {
  return rows.map(({ updated_offline_at, ...rest }) => rest).sort((a, b) => String(a.local_id).localeCompare(String(b.local_id)));
}
async function measure(directory) {
  const source = path.resolve(directory); process.chdir(source);
  const { fixture } = require(source + '/scripts/test-sync-recovery.cjs');
  const { makeDb } = require(source + '/scripts/test-sync-durability.cjs');
  const counts = { puts: 0, gets: 0, queueScans: 0 };
  const db = makeDb(); await db.delete();
  db.use({ stack: 'dbcore', name: 'queue-read-measurement', create(core) { return { ...core, table(name) {
    const table = core.table(name);
    return { ...table, query(request) { if (name === 'syncQueue') counts.queueScans++; return table.query(request); } };
  } }; } });
  await db.open();
  const f = fixture({ realDb: db, online: false, moduleOverrides: { dexie: Dexie } });
  f.control.userId = actor; f.load('@/lib/offline/syncIdentity').setSyncIdentity(actor);
  let time = stamp; f.load('@/lib/offline/offlineTypes').nowIso = () => time;
  for (const table of db.tables) {
    const put = table.put.bind(table), get = table.get.bind(table);
    table.put = (...args) => { counts.puts++; return put(...args); };
    table.get = (...args) => { counts.gets++; return get(...args); };
  }
  const apply = rows => db.transaction('rw', db.tables, () => f.load('@/lib/offline/syncSnapshotProjection').projectSyncSnapshot(rows, { userId: actor, scope: 'team:0;planning:0', readStartedAt: Date.now() + 1000 }));
  try {
    await apply(structuredClone(input));
    const first = {};
    for (const name of ['products', 'sales', 'saleItems', 'visits', 'payments']) first[name] = businessRows(await db.table(name).toArray());
    time = '2026-11-06T13:00:00.000Z';
    Object.assign(counts, { puts: 0, gets: 0, queueScans: 0 });
    await apply(structuredClone(input));
    const quiet = { ...counts };
    for (const name of Object.keys(first)) assert.deepEqual(businessRows(await db.table(name).toArray()), first[name], name + ' business data after quiet projection');
    const changed = structuredClone(input); changed.products[0].details.dimensions.grams = 65; changed.sales[0].total = 39;
    await apply(changed);
    assert.equal((await db.products.get(product)).details.dimensions.grams, 65, 'Nested changes are never suppressed');
    assert.equal((await db.sales.get(sale)).total, 39);
    const writer = f.load('@/lib/offline/remoteCache');
    time = '2026-11-06T14:00:00.000Z';
    await writer.cacheRemoteRows('products', [changed.products[0]]);
    assert.equal((await db.products.get(product)).updated_offline_at, time, 'Direct/legacy refreshes retain their original recency barrier');
    const beforePending = await db.products.get(product);
    await db.syncQueue.put({ localId: product, entityName: 'product', tableName: 'products', operation: 'update', payload: { id: product, name: 'Captura pendiente' }, status: 'pending', createdAt: stamp, updatedAt: stamp });
    const conflicting = structuredClone(changed); conflicting.products[0].name = 'Remoto diferente';
    await apply(conflicting); assert.deepEqual(await db.products.get(product), beforePending, 'Pending local edits remain protected');
    assert.equal((await db.syncQueue.toArray()).length, 1);
    return { source, quiet, first };
  } finally { await db.delete(); process.chdir(repo); }
}
async function run() {
  const before = await measure('work/sync-sharing-review-20261106');
  const after = await measure('work/local-cache-review-20261106');
  assert.deepEqual(after.first, before.first, 'First projection retains identical cached business data');
  assert.ok(after.quiet.puts < before.quiet.puts / 4, 'Quiet projection should avoid most unnecessary row rewrites');
  assert.ok(after.quiet.gets < before.quiet.gets, 'Activity cache should not reread every unchanged header');
  console.log('MEASURED', JSON.stringify({before:before.quiet,after:after.quiet}));
  assert.ok(after.quiet.queueScans < before.quiet.queueScans, 'Activity cache should not reread the queue for unrelated side effects');
  const result = { passed: true, fixture: '750 business rows in native IndexedDB API backed by fake-indexeddb; no live operations', before: before.quiet, after: after.quiet, checks: ['same first projection', 'unchanged quiet business data', 'nested changes applied', 'sale total changes applied', 'legacy timestamp semantics retained', 'pending local edits protected'] };
  fs.mkdirSync('outputs/local-cache-review-20261106', { recursive: true });
  fs.writeFileSync('outputs/local-cache-review-20261106/benchmark.json', JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
}
run().catch(error => { console.error(error); process.exitCode = 1; });
