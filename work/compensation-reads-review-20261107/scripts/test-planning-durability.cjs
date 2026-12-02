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
    const service = f.load('@/features/planning/productionPlanningService');
    const actor = f.control.userId, productId = randomUUID(), routeId = randomUUID();
    await db.products.put({ id: productId, local_id: productId, name: 'Producto de prueba', owner_operator_id: actor, current_stock: 10, sync_status: 'synced' });
    const planning = { productionSuggestions: [{ productId, productName: 'Producto de prueba', requiredProduction: 20, suggestedProduction: 20, currentStock: 10 }],
      routeLoadSuggestions: [{ routeId, routeName: 'Ruta de prueba', productId, productName: 'Producto de prueba', suggestedLoad: 15, stockoutRiskCount: 0 }] };
    const failQueue = () => { throw new Error('Outbox unavailable'); };
    db.syncQueue.hook('creating', failQueue);
    await assert.rejects(service.createSmartProductionOrderFromPlanning({ planning, actor, responsible: actor }), /Outbox unavailable/);
    assert.equal(await db.smartProductionOrders.count(), 0);
    assert.equal(await db.smartProductionOrderItems.count(), 0);
    db.syncQueue.hook('creating').unsubscribe(failQueue);

    const order = await service.createSmartProductionOrderFromPlanning({ planning, actor, responsible: actor });
    assert.equal(await db.syncQueue.count(), 2);
    const otherItem = randomUUID();
    await db.smartProductionOrderItems.put({ id: otherItem, local_id: otherItem, production_order_id: 'another-order', produced_quantity: 8 });
    await assert.rejects(service.updateSmartProductionItemQuantity({ orderId: order.id, itemId: otherItem, producedQuantity: 7 }), /no pertenece/);
    assert.equal((await db.smartProductionOrderItems.get(otherItem)).produced_quantity, 8);
    await service.startSmartProductionOrder(order.id, actor);

    // Fail after stock has changed, when the parent status is added to the outbox.
    const failComplete = (changes) => { if ((changes['payload.status'] ?? changes.payload?.status) === 'completed') throw new Error('Completion unavailable'); };
    db.syncQueue.hook('updating', failComplete);
    await assert.rejects(service.finishSmartProductionOrder(order.id, actor), /Completion unavailable/);
    assert.equal((await db.products.get(productId)).current_stock, 10);
    assert.equal(await db.inventoryApplications.count(), 0);
    assert.equal((await db.smartProductionOrders.get(order.id)).status, 'in_progress');
    assert.equal((await db.smartProductionOrderItems.get(order.items[0].id)).inventory_applied_at, null);
    db.syncQueue.hook('updating').unsubscribe(failComplete);
    await Promise.all([service.finishSmartProductionOrder(order.id, actor), service.finishSmartProductionOrder(order.id, actor)]);
    assert.equal((await db.products.get(productId)).current_stock, 30, 'double finish increases stock once');
    assert.equal(await db.inventoryApplications.count(), 1);

    db.syncQueue.hook('creating', failQueue);
    await assert.rejects(service.prepareRouteLoadProposals({ orderId: order.id, planning }), /Outbox unavailable/);
    assert.equal(await db.routeLoadProposals.count(), 0);
    assert.equal(await db.routeLoadProposalItems.count(), 0);
    db.syncQueue.hook('creating').unsubscribe(failQueue);
    const prepared = await Promise.all([service.prepareRouteLoadProposals({ orderId: order.id, planning }), service.prepareRouteLoadProposals({ orderId: order.id, planning })]);
    assert.equal(prepared[0].proposals[0].id, prepared[1].proposals[0].id, 'repeated preparation preserves proposal identities');
    assert.equal(await db.routeLoadProposals.count(), 1);
    const proposalId = prepared[0].proposals[0].id;
    const assignmentId = randomUUID();
    await db.routeAssignments.put({ id: assignmentId, local_id: assignmentId, route_id: routeId, user_id: actor, is_active: true });
    const failLink = (changes) => { if (changes.official_load_id) throw new Error('Proposal link unavailable'); };
    db.routeLoadProposals.hook('updating', failLink);
    await assert.rejects(service.generateOfficialRouteLoadsFromProposals({ orderId: order.id, planning, actor }), /Proposal link unavailable/);
    assert.equal(await db.routeLoads.count(), 0, 'failure linking the load rolls back its header and details');
    assert.equal(await db.routeLoadItems.count(), 0);
    assert.equal((await db.routeLoadProposals.get(proposalId)).official_load_id, null);
    db.routeLoadProposals.hook('updating').unsubscribe(failLink);

    const generated = await Promise.all([service.generateOfficialRouteLoadsFromProposals({ orderId: order.id, planning, actor }), service.generateOfficialRouteLoadsFromProposals({ orderId: order.id, planning, actor })]);
    assert.equal(await db.routeLoads.count(), 1, 'two clicks cannot reserve two official loads');
    assert.equal(generated[0].routeSummary[0].officialLoadId, generated[1].routeSummary[0].officialLoadId);
    assert.equal(generated[1].routeSummary[0].assigned, 15);
    assert.equal(generated[1].inventorySummary.length, 0, 'retry does not deduct the existing reservation again');
    await db.products.update(productId, { current_stock: 0 });
    const retried = await service.generateOfficialRouteLoadsFromProposals({ orderId: order.id, planning, actor });
    assert.equal(retried.routeSummary[0].assigned, 15, 'later stock cannot rewrite a committed load allocation');
    await assert.rejects(service.updateRouteLoadProposalPriority({ proposalId, priority: 'HIGH' }), /no se puede cambiar/);
    assert.equal(f.writes.length, 0);
    console.log('PASS: atomic planning/outbox, completion rollback, proposal preservation, duplicate-click protection and stable load reservations.');
  } finally { await db.delete(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
