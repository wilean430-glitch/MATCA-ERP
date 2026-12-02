require('fake-indexeddb/auto');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { makeDb } = require('./test-sync-durability.cjs');
const { fixture } = require('./test-sync-recovery.cjs');

async function run() {
  const db = makeDb();
  await db.delete(); await db.open();
  try {
    const f = fixture({ realDb: db });
    const inventory = f.load('@/lib/offline/localInventoryRepository');
    const a = randomUUID(), b = randomUUID(), raw = randomUUID(), finished = randomUUID();
    const product = (id, stock) => ({ id, local_id: id, remote_id: id, name: id, owner_operator_id: f.control.userId, current_stock: stock, sync_status: 'synced', updated_at: '2026-10-08T00:00:00Z' });
    await db.products.put(product(a, 10));
    const purchase = { purchaseId: randomUUID(), purchaseNumber: 'QA', actor: f.control.userId, items: [
      { productId: a, quantity: 5, productName: 'A', productSku: 'A' },
      { productId: b, quantity: 3, productName: 'B', productSku: 'B' },
    ] };
    await assert.rejects(inventory.applyPurchaseReceptionToInventory(purchase));
    assert.equal((await db.products.get(a)).current_stock, 10, 'missing second product rolls back the first product');
    assert.equal(await db.syncQueue.count(), 0);
    assert.equal(await db.inventoryApplications.count(), 0);
    await db.products.put(product(b, 20));
    await inventory.applyPurchaseReceptionToInventory(purchase);
    db.close(); await db.open();
    await Promise.all([inventory.applyPurchaseReceptionToInventory(purchase), inventory.applyPurchaseReceptionToInventory(purchase)]);
    assert.equal((await db.products.get(a)).current_stock, 15, 'retry after restart does not receive the purchase again');
    assert.equal((await db.products.get(b)).current_stock, 23);
    await assert.rejects(inventory.applyPurchaseReceptionToInventory({ ...purchase, items: [{ ...purchase.items[0], quantity: 7 }] }), /conciliacion/);
    assert.equal((await db.products.get(a)).current_stock, 15);

    await db.products.put({ ...product(raw, 100), is_raw_material: true });
    const production = { productionId: randomUUID(), productionNumber: 'QA', actor: f.control.userId, producedQuantity: 3,
      finishedProduct: { productId: finished, productName: 'Finished', productSku: 'F' },
      ingredients: [{ productId: raw, quantityPerUnit: 2, rawMaterialName: 'Raw', rawMaterialSku: 'R', unit: 'kg' }] };
    await assert.rejects(inventory.applyProductionCompletionToInventory(production));
    assert.equal((await db.products.get(raw)).current_stock, 100, 'failed finished-goods entry rolls back consumed raw materials');
    await db.products.put(product(finished, 10));
    await Promise.all([inventory.applyProductionCompletionToInventory(production), inventory.applyProductionCompletionToInventory(production)]);
    assert.equal((await db.products.get(raw)).current_stock, 94);
    assert.equal((await db.products.get(finished)).current_stock, 13, 'same production item is completed once');
    await inventory.applyProductionCompletionToInventory({ ...production, ingredients: [], finishedProduct: { ...production.finishedProduct, productId: b } });
    assert.equal((await db.products.get(b)).current_stock, 26, 'different finished products in one smart order remain independent');
    await assert.rejects(inventory.applyProductionCompletionToInventory({ ...production, producedQuantity: NaN }), /mayor a cero/);

    const seller = f.control.userId;
    const load = { routeLoadId: randomUUID(), routeLoadNumber: 'QA', actor: seller, sellerId: seller,
      items: [{ productId: a, quantity: 2, productName: 'A', productSku: 'A' }] };
    await Promise.all([inventory.applyRouteLoadToSellerInventory(load), inventory.applyRouteLoadToSellerInventory(load)]);
    assert.equal((await db.products.get(a)).current_stock, 13);
    const stock = () => db.inventory.where('seller_id').equals(seller).first();
    assert.equal((await stock()).quantity, 2, 'same receipt does not assign seller stock twice');
    const change = { changeId: randomUUID(), actor: seller, sellerId: seller, storeId: randomUUID(), visitId: randomUUID(),
      items: [{ productId: a, quantity: 3, productName: 'A', productSku: 'A' }] };
    await Promise.all([inventory.applyChangeReceptionToInventory(change), inventory.applyChangeReceptionToInventory(change)]);
    assert.equal((await stock()).quantity, 5, 'same exchange cannot increase stock twice');
    const outcomes = await Promise.allSettled([
      inventory.adjustLocalInventory(a, seller, -3, { storeId: change.storeId }),
      inventory.adjustLocalInventory(a, seller, -3, { storeId: change.storeId }),
    ]);
    assert.equal(outcomes.filter(result => result.status === 'fulfilled').length, 1, 'concurrent stock consumption cannot overspend a local balance');
    assert.equal((await stock()).quantity, 2);
    assert.equal(f.writes.length, 0, 'inventory tests never send production data');
    console.log('PASS: atomic purchase/production rollback, restart idempotency, changed-quantity conflicts, independent production items, duplicate receipt/exchange and concurrent stock consumption.');
  } finally { await db.delete(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
