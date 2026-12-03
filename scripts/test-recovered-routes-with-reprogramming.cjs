require('fake-indexeddb/auto');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { makeDb } = require('./test-sync-durability.cjs');
const { fixture } = require('./test-sync-recovery.cjs');

(async () => {
  const db = makeDb();
  await db.delete(); await db.open();
  try {
    const operator = randomUUID(), routeId = randomUUID(), day = '2026-12-03';
    let combination = null, requests = [];
    const overrides = {
      '@/features/routes/combinations/api': {
        readCombinationDay: async () => combination,
        withCombinedTrialDates: async rows => rows,
      },
      '@/features/recovery/recoveryApi': { readRecoverySnapshot: async () => ({ requests, routes: [] }) },
      '@/features/prospector/itineraryRepository': { readProspectorItinerary: async () => null },
      '@/features/prospector/prospectorDayPlan': { buildProspectorDayStops: ({ stops }) => stops },
    };
    const f = fixture({ realDb: db, online: false, moduleOverrides: overrides });
    const seller = f.control.userId;
    const route = { id: routeId, code: 'TEST', name: 'Ruta de prueba', owner_operator_id: operator };
    const stop = (id, kind = 'route') => ({ id, store_id: id, route_id: routeId, stop_kind: kind,
      is_active: true, sequence: 1, stores: { id, name: id, owner_operator_id: operator, operative_status: 'activa' } });
    const mixed = [stop('route-a'), stop('near-prospect', 'prospect'), stop('route-b')];
    const api = f.load('@/features/prospector/loadProspectorDayStops');
    const model = f.load('@/features/recovery/recoveryModel');
    const date = new Date(day + 'T12:00:00-06:00');
    const ids = rows => Array.from(rows, row => row.store_id);
    const before = JSON.stringify(mixed);
    assert.deepEqual(ids((await api.loadProspectorDayPlan(seller, route, mixed, [], date)).stops), ids(mixed));
    requests = [{ id: 'approved', seller_id: seller, operator_id: operator, store_id: 'recovery',
      source_date: '2026-12-02', target_date: day, target_route_id: routeId, status: 'approved',
      store: stop('recovery').stores }];
    let plan = await api.loadProspectorDayPlan(seller, route, mixed, [], date);
    assert.deepEqual(ids(plan.stops), [...ids(mixed), 'recovery']);
    assert.equal(plan.stops.at(-1).recovery_id, 'approved');
    combination = { id: 'combined', seller_id: seller, operator_id: operator, work_date: day,
      primary_route_id: routeId, status: 'confirmed', stops: mixed.map(s => ({ ...s, combination_sources: [] })) };
    plan = await api.loadProspectorDayPlan(seller, route, mixed, [], date);
    assert.deepEqual(ids(plan.stops), [...ids(mixed), 'recovery']);
    assert.equal(plan.stops[1].combination_id, 'combined');
    assert.deepEqual(ids((await api.loadCachedProspectorDayPlan(seller, routeId, mixed, [], date)).stops), ids(plan.stops));
    requests.push({ ...requests[0], id: 'same-store', store_id: 'route-a', store: mixed[0].stores });
    requests.push({ ...requests[0], id: 'foreign', store_id: 'foreign', operator_id: 'other', store: { ...stop('foreign').stores, owner_operator_id: 'other' } });
    plan = await api.loadProspectorDayPlan(seller, route, mixed, [], date);
    assert.equal(plan.stops.filter(s => s.store_id === 'route-a').length, 1);
    assert(!plan.stops.some(s => s.store_id === 'foreign'));
    const request = { ...requests[0], prospect_id: 'prospect', reviewed_at: day + 'T10:00:00Z', source_visit_id: 'original' };
    const visit = { id: 'new-visit', seller_id: seller, operator_id: operator, route_id: routeId,
      store_id: 'recovery', arrival_at: day + 'T18:00:00Z', departure_at: day + 'T18:10:00Z', status: 'cerrada', final_outcome: 'VENTA_REALIZADA' };
    assert.equal(model.withRecoveryVisitDates([visit], [request])[0].recovery_calendar_date, '2026-12-02');
    assert.equal(JSON.stringify(mixed), before, 'original assignments never mutated');
    assert.equal(await db.syncQueue.count(), 0, 'reading a recovered plan never writes a visit, sale or stock movement');
    console.log('PASS: normal/combined/cached plans retain reprogramming, mixed proximity order, one stop per store, operator isolation and original prospect calendar; read-only.');
  } finally { await db.delete(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
