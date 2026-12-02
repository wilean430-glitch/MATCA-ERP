require('fake-indexeddb/auto');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { makeDb } = require('./test-sync-durability.cjs');
const { fixture } = require('./test-sync-recovery.cjs');

async function run() {
  const db = makeDb();
  await db.delete(); await db.open();
  try {
    const f = fixture({ realDb: db, online: false });
    const repo = f.load('@/lib/offline/localSalesRepository');
    const actor = f.control.userId, operator = randomUUID(), store = randomUUID();
    const visit = randomUUID(), sale = 'sale:' + visit, product = randomUUID();
    const now = '2026-10-16T04:37:37Z';
    await db.stores.put({ id: store, local_id: store, owner_operator_id: operator, sync_status: 'synced' });
    await db.products.put({ id: product, local_id: product, name: 'QA warehouse product', owner_operator_id: operator, current_stock: 12, sync_status: 'synced' });
    await db.visits.put({ id: visit, local_id: visit, seller_id: actor, operator_id: operator, store_id: store, status: 'en_curso', sync_status: 'synced' });
    await repo.saveLocalSaleWithItems({ sale: { id: sale, seller_id: actor, seller_operator_id: operator,
      store_id: store, visit_id: visit, total: 156, status: 'cobrada', seller_flow_receipt_printed_at: now },
      items: [{ id: 'detail:' + visit, product_id: product, quantity: 12, unit_price: 13 }] });
    await repo.saveLocalPayment({ id: 'payment:' + visit, seller_id: actor, store_id: store, visit_id: visit, amount: 156, status: 'registrado' });
    const input = { saleId: sale, actor, operatorId: operator, inventorySource: 'warehouse',
      visit: { id: visit, seller_id: actor, operator_id: operator, store_id: store, status: 'cerrada',
        domain_state: 'FINALIZADA', final_outcome: 'VENTA_REALIZADA', departure_at: now } };
    const snapshot = async () => {
      const result = {};
      for (const table of db.tables) result[table.name] = await table.toArray();
      return result;
    };
    const rejectsUnchanged = async (operation, pattern) => {
      const before = await snapshot();
      await assert.rejects(operation, pattern);
      assert.deepEqual(await snapshot(), before);
    };
    await rejectsUnchanged(() => repo.completeLocalPaidVisit({ ...input, inventorySource: 'seller' }), /insuficiente/);
    await db.visits.update(visit, { route_id: randomUUID() });
    await rejectsUnchanged(() => repo.completeLocalPaidVisit(input), /ruta/);
    await db.visits.update(visit, { route_id: null });
    await db.products.update(product, { owner_operator_id: randomUUID() });
    await rejectsUnchanged(() => repo.completeLocalPaidVisit(input), /operador/);
    await db.products.update(product, { owner_operator_id: operator, current_stock: 11 });
    await rejectsUnchanged(() => repo.completeLocalPaidVisit(input), /insuficiente/);
    await db.products.update(product, { current_stock: 12 });
    const failure = () => { throw new Error('Interrupted visit close'); };
    db.visits.hook('updating', failure);
    try { await rejectsUnchanged(() => repo.completeLocalPaidVisit(input), /Interrupted/); }
    finally { db.visits.hook('updating').unsubscribe(failure); }
    await repo.completeLocalPaidVisit(input);
    await repo.completeLocalPaidVisit(input);
    assert.equal((await db.products.get(product)).current_stock, 0);
    assert.equal(await db.inventory.count(), 0, 'warehouse sale never creates negative seller stock');
    assert.equal(await db.warehouseMovements.count(), 1, 'retry debits warehouse exactly once');
    assert.equal(await db.payments.count(), 1, 'existing cash is not registered again');
    const warehouse = (await db.warehouseMovements.toArray())[0];
    assert.match(warehouse.batch_id, /^[0-9a-f-]{36}$/);
    assert.equal(warehouse.delta, -12);
    assert.equal(warehouse.operator_id, operator);
    const audit = (await db.syncQueue.toArray()).find(row => row.entityName === 'inventory');
    assert.equal(audit.payload.seller_id, null, 'warehouse audit cannot debit seller reconstruction');
    assert.equal(audit.payload.visit_id, visit);
    assert.ok(audit.payload.notes.includes('venta_id=' + sale));
    assert.equal((await db.visits.get(visit)).status, 'cerrada');
    assert.equal(f.writes.length, 0);
    console.log('PASS: direct paid sale uses warehouse, route seller stock stays separate, actor/operator checks, insufficient-stock rollback, preserved payment and exactly-once retry. No production writes.');
  } finally { await db.delete(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
