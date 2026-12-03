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
    const journeys = f.load('@/lib/offline/localJourneyRepository');
    const visits = f.load('@/lib/offline/localVisitRepository');
    const routes = f.load('@/lib/offline/localRouteRepository');
    const closures = f.load('@/lib/offline/localClosureRepository');
    const changes = f.load('@/lib/offline/localChangesRepository');
    const seller = f.control.userId;
    const failQueue = () => { throw new Error('Outbox unavailable'); };
    db.syncQueue.hook('creating', failQueue);
    const visitId = randomUUID();
    await assert.rejects(visits.saveLocalVisit({ id: visitId, seller_id: seller, store_id: randomUUID(), status: 'en_curso' }), /Outbox unavailable/);
    assert.equal(await db.visits.count(), 0);
    assert.equal(await db.sellerJourneys.count(), 0, 'failed visit does not leave a half-started journey');
    await assert.rejects(closures.saveLocalRouteClosure({ id: randomUUID(), seller_id: seller, route_execution_id: randomUUID() }), /Outbox unavailable/);
    assert.equal(await db.routeClosures.count(), 0);
    await assert.rejects(routes.saveLocalRouteExecution({ id: randomUUID(), seller_id: seller, route_id: randomUUID(), status: 'active' }), /Outbox unavailable/);
    assert.equal(await db.routeExecutions.count(), 0);
    db.syncQueue.hook('creating').unsubscribe(failQueue);

    const arrival='2026-10-15T23:05:03.486Z', directStore=randomUUID(), operator=randomUUID();
    await visits.saveLocalVisit({id:visitId,seller_id:seller,operator_id:operator,store_id:directStore,
      route_id:null,status:'en_curso',arrival_at:arrival});
    const firstJourney=(await journeys.getSellerJourneys(seller))[0];
    assert.equal(firstJourney.started_at,arrival,'first arrival and journey use one clock value');
    const sales=f.load('@/lib/offline/localSalesRepository');
    await sales.saveLocalSaleWithItems({sale:{id:'sale:'+visitId,visit_id:visitId,seller_id:seller,
      store_id:directStore,seller_operator_id:operator,status:'capturada',total:26,
      seller_flow_remission_printed_at:'2026-10-15T23:06:02.399Z'},items:[{
      id:'item:'+visitId,product_id:randomUUID(),quantity:2,unit_price:13,subtotal:26}]});
    const reloaded=fixture({realDb:db,online:false});
    const selection=reloaded.load('@/features/seller/visit/currentJourneyVisit');
    const restoredJourneys=await reloaded.load('@/lib/offline/localJourneyRepository').getSellerJourneys(seller);
    const restoredVisits=await reloaded.load('@/lib/offline/localVisitRepository').getCachedStoreVisitsForSeller(directStore,seller);
    const restored=selection.findCurrentJourneyVisit(selection.visitsInCurrentJourney(restoredVisits,restoredJourneys[0]),directStore);
    assert.equal(restored.id,visitId,'restart after remission resumes the first direct visit, not a new one');
    assert.equal((await db.sales.get('sale:'+restored.id)).seller_flow_remission_printed_at,'2026-10-15T23:06:02.399Z');
    assert.equal(await db.visits.count(),1);
    const later=randomUUID();
    await visits.saveLocalVisit({id:later,seller_id:seller,operator_id:operator,store_id:randomUUID(),
      status:'en_curso',arrival_at:'2026-10-15T23:10:31.987Z'});
    assert.equal((await journeys.getSellerJourneys(seller))[0].started_at,arrival,'later visits do not move the active journey');

    const started = await Promise.all([journeys.beginSellerJourney(seller, operator, null, arrival), journeys.beginSellerJourney(seller, operator, null, arrival)]);
    assert.equal(started[0].id, started[1].id);
    assert.equal(await db.sellerJourneys.count(), 1, 'two starts cannot create two active local journeys');
    await assert.rejects(journeys.finishSellerJourney(seller, new Date().toISOString(), randomUUID()), /jornada activa cambio/);
    assert.equal((await db.sellerJourneys.toArray())[0].status, 'active');

    const routeId = randomUUID(), executionId = randomUUID();
    await routes.saveLocalRouteExecution({ id: executionId, seller_id: seller, route_id: routeId, status: 'active' });
    await routes.cacheRouteExecution({ id: randomUUID(), seller_id: seller, route_id: routeId, status: 'completed', started_at: '2026-10-06T00:00:00Z' });
    assert.equal((await db.routeExecutions.get(executionId)).status, 'active', 'an older downloaded execution cannot overwrite the new active route');

    const closureInput = { seller_id: seller, route_id: routeId, route_execution_id: executionId, closed_at: '2026-10-08T20:00:00Z' };
    const closed = await Promise.all([closures.saveLocalRouteClosure(closureInput), closures.saveLocalRouteClosure(closureInput)]);
    assert.equal(closed[0].id, closed[1].id, 'same route execution produces one local close');
    await closures.saveLocalRouteClosure({ ...closureInput, route_execution_id: randomUUID(), closed_at: '2026-10-08T23:00:00Z' });
    assert.equal(await db.routeClosures.count(), 2, 'two explicit executions on the same day have separate closes');

    const changeId = randomUUID();
    const failItem = () => { throw new Error('Item unavailable'); };
    db.changeItems.hook('creating', failItem);
    await assert.rejects(changes.saveLocalChangeWithItems({ change: { id: changeId, seller_id: seller }, items: [{ id: randomUUID(), quantity: 1 }] }), /Item unavailable/);
    db.changeItems.hook('creating').unsubscribe(failItem);
    assert.equal(await db.changes.count(), 0);
    assert.equal((await db.syncQueue.where('localId').equals(changeId).toArray()).length, 0, 'change detail failure rolls back its header and outbox');
    console.log('PASS: visit/journey/closure/execution rollback, concurrent starts, changed-journey guard, historical route isolation and atomic change details.');
  } finally { await db.delete(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
