require('fake-indexeddb/auto');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const { makeDb } = require('./test-sync-durability.cjs');
const { fixture } = require('./test-sync-recovery.cjs');

async function run() {
  const db = makeDb();
  await db.delete(); await db.open();
  try {
    const noNetwork = () => { throw new Error('Network is forbidden during local completion'); };
    const f = fixture({ realDb: db, online: false, moduleOverrides: {
      '@/lib/supabase/client': { supabase: { from: noNetwork, rpc: noNetwork } },
    } });
    const sales = f.load('@/lib/offline/localSalesRepository');
    const visits = f.load('@/lib/offline/localVisitRepository');
    const seller = f.control.userId, operator = randomUUID(), store = randomUUID(), product = randomUUID();
    const visit = randomUUID(), sale = 'sale:' + visit, stock = product + ':' + seller;
    const now = '2026-10-14T20:00:00Z';
    await db.stores.put({ id: store, local_id: store, owner_operator_id: operator, sync_status: 'synced' });
    await db.products.put({ id: product, local_id: product, name: 'QA', owner_operator_id: operator, sync_status: 'synced' });
    await db.inventory.put({ local_id: stock, product_id: product, seller_id: seller, quantity: 10, sync_status: 'synced' });
    await visits.saveLocalVisit({ id: visit, seller_id: seller, operator_id: operator, store_id: store, status: 'en_curso' });
    await sales.saveLocalSaleWithItems({ sale: {
      id: sale, seller_id: seller, seller_operator_id: operator, store_id: store, visit_id: visit,
      total: 26, status: 'cobrada', seller_flow_payment_registered_at: now, seller_flow_receipt_printed_at: now,
    }, items: [{ id: 'item:' + sale, product_id: product, quantity: 2, unit_price: 13 }] });
    await sales.saveLocalPayment({ id: 'payment:' + visit, seller_id: seller, store_id: store,
      visit_id: visit, amount: 26, status: 'registrado' });
    const input = { saleId: sale, actor: seller, operatorId: operator, visit: {
      id: visit, seller_id: seller, operator_id: operator, store_id: store, status: 'cerrada',
      domain_state: 'FINALIZADA', final_outcome: 'VENTA_REALIZADA', departure_at: now,
    } };
    const snapshot = async () => {
      const result = {};
      for (const table of db.tables) result[table.name] = await table.toArray();
      return result;
    };
    const unchangedAfterRejection = async (operation, error) => {
      const before = await snapshot();
      await assert.rejects(operation, error);
      assert.deepEqual(await snapshot(), before, 'rejected completion leaves all local tables unchanged');
    };

    await unchangedAfterRejection(() => sales.completeLocalPaidVisit({ ...input, operatorId: '' }), /datos validos/);
    await unchangedAfterRejection(() => sales.completeLocalPaidVisit({ ...input, actor: randomUUID() }), /datos validos/);
    await unchangedAfterRejection(() => sales.completeLocalPaidVisit({ ...input, saleId: '' }), /datos validos/);
    await unchangedAfterRejection(() => sales.completeLocalPaidVisit({ ...input, visit: { ...input.visit, final_outcome: 'SIN_VENTA' } }), /datos validos/);
    await db.stores.update(store, { owner_operator_id: randomUUID() });
    await unchangedAfterRejection(() => sales.completeLocalPaidVisit(input), /no pertenece/);
    await db.stores.update(store, { owner_operator_id: operator });
    await db.sales.update(sale, { seller_id: randomUUID() });
    await unchangedAfterRejection(() => sales.completeLocalPaidVisit(input), /no pertenece/);
    await db.sales.update(sale, { seller_id: seller, seller_flow_receipt_printed_at: null });
    await unchangedAfterRejection(() => sales.completeLocalPaidVisit(input), /recibo/);
    await db.sales.update(sale, { seller_flow_receipt_printed_at: now, seller_flow_payment_registered_at: null });
    await db.payments.update('payment:' + visit, { status: 'anulado' });
    await unchangedAfterRejection(() => sales.completeLocalPaidVisit(input), /cobro/);
    await db.payments.update('payment:' + visit, { status: 'registrado' });

    await db.sales.update(sale, { seller_flow_payment_registered_at: now });
    const originalPayment = await db.payments.get('payment:' + visit);
    await db.payments.delete(originalPayment.local_id);
    await unchangedAfterRejection(() => sales.completeLocalPaidVisit(input), /cobro/);
    await db.payments.put(originalPayment);
    for (const changes of [
      { deleted_at: now }, { superseded_by: randomUUID() },
      ...['failed', 'error', 'pending', 'cancelled', 'canceled', 'cancelada', 'cancelado', 'anulado', 'anulada', '', null]
        .map(status => ({ status })),
      ...[0, 25.99, 26.01, -26, NaN, Infinity, null, undefined, '', true, 'invalid', 26.001]
        .map(amount => ({ amount })),
      { seller_id: randomUUID() }, { store_id: randomUUID() }, { operator_id: randomUUID() },
      { seller_operator_id: randomUUID() }, { sale_id: randomUUID() }, { visit_id: randomUUID() },
    ]) {
      await db.payments.put({ ...originalPayment, ...changes });
      await unchangedAfterRejection(() => sales.completeLocalPaidVisit(input), /cobro|importe/);
    }
    await db.payments.put(originalPayment);
    for (const total of [NaN, Infinity, -26, null, undefined, '', true, 26.001]) {
      await db.sales.update(sale, { total });
      await unchangedAfterRejection(() => sales.completeLocalPaidVisit(input), /importe/);
    }
    await db.sales.update(sale, { total: 26, sale_type: 'credito' });
    await unchangedAfterRejection(() => sales.completeLocalPaidVisit(input), /contado/);
    await db.sales.update(sale, { sale_type: 'contado' });

    // Both deployed payment statuses and decimal strings work when their cents match exactly.
    await db.payments.update(originalPayment.local_id, { amount: '13.01', status: 'capturado' });
    await sales.saveLocalPayment({ id: 'split:' + visit, seller_id: seller, store_id: store,
      visit_id: visit, amount: 12.99, status: 'registrado' });

    for (const [table, failure] of [
      [db.visits, () => { throw new Error('Visit write interrupted'); }],
      [db.syncQueue, (changes, key, row) => { if (row.entityName === 'visit') throw new Error('Visit outbox interrupted'); }],
      [db.sales, changes => { if (changes.inventory_applied_at) throw new Error('Sale marker interrupted'); }],
    ]) {
      table.hook('updating', failure);
      try { await unchangedAfterRejection(() => sales.completeLocalPaidVisit(input), /interrupted/); }
      finally { table.hook('updating').unsubscribe(failure); }
    }
    const failMovement = (key, row) => { if (row.entityName === 'inventory') throw new Error('Movement outbox interrupted'); };
    db.syncQueue.hook('creating', failMovement);
    try { await unchangedAfterRejection(() => sales.completeLocalPaidVisit(input), /interrupted/); }
    finally { db.syncQueue.hook('creating').unsubscribe(failMovement); }
    await db.inventory.update(stock, { quantity: 1 });
    await unchangedAfterRejection(() => sales.completeLocalPaidVisit(input), /insuficiente/);
    await db.inventory.update(stock, { quantity: 10 });

    // Exercise the page handler with the real repository, including a failed commit.
    const source = fs.readFileSync('src/pages/VisitPage.tsx', 'utf8');
    const ast = ts.createSourceFile('VisitPage.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const handlers = {};
    function find(node) {
      if (ts.isFunctionDeclaration(node)
        && ['closePaidVisit', 'executeVisitMutation', 'persistVisit', 'finishAsNoSale'].includes(node.name?.text)) {
        handlers[node.name.text] = node.getText(ast);
      }
      ts.forEachChild(node, find);
    }
    find(ast);
    assert.equal(Object.keys(handlers).length, 4);
    assert.ok(handlers.closePaidVisit.indexOf('await completeLocalPaidVisit(') < handlers.closePaidVisit.indexOf('await completeVisit('));
    assert.ok(handlers.finishAsNoSale.indexOf('await persistVisit(') < handlers.finishAsNoSale.indexOf('await completeVisit('));
    const ui = [], sync = [], busy = [], messages = [], alerts = [], visitWrites = [];
    const page = { exports: {} };
    const pageContext = {
    visitMutationLock:{current:false},getSyncIdentity:()=>({userId:seller,generation:1}),assertSyncIdentity:()=>{},
      exports: page.exports, domainVisit: { id: visit }, paymentRegistered: true, receiptPrinted: true,
      user: { id: seller }, saleId: sale, operationOperatorId: operator, prospectId: '', lastReceiptPrintChannel: 'browser',
      usesSellerRouteInventory: true,
      visitMutationLock: {current:false}, getSyncIdentity: () => ({userId:seller,generation:1}), assertSyncIdentity: () => {},
      saving: false, storeOwnershipAllowed: true, noSaleReason: 'No requiere producto',
      changeDrafts: [], activeChange: {}, hasChangeDraftContent: () => false,
      setSaving: value => { pageContext.saving = value; busy.push(value); },
      canOperateCurrentStore: () => true, setPaymentMessage: message => messages.push(message),
      alert: message => alerts.push(message), setVisitCloseConfirmationOpen() {},
      getCurrentPosition: async () => null, createSellerActor: () => ({ occurredAt: now }),
      finalizeVisitWithOutcome: () => ({ validation: { allowed: true }, visit: input.visit }),
      toLocalVisitPayloadWithProspect: value => value,
      completeLocalPaidVisit: sales.completeLocalPaidVisit,
      saveLocalVisit: payload => { visitWrites.push(payload); return visits.saveLocalVisit(payload); },
      completeVisit: async () => { assert.equal((await db.visits.get(visit)).status, 'cerrada'); ui.push('done'); },
      persistVisitFlowSnapshot() {}, processSyncQueue: () => { sync.push('sync'); },
    };
    vm.runInNewContext(ts.transpileModule(Object.values(handlers).join('\n')
      + '\nexports.close = closePaidVisit; exports.execute = executeVisitMutation;'
      + '\nexports.persist = persistVisit; exports.noSale = finishAsNoSale;', {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    }).outputText, pageContext);
    await db.payments.update(originalPayment.local_id, { amount: 13 });
    const beforeValidationFailure = await snapshot();
    await page.exports.close();
    assert.deepEqual(await snapshot(), beforeValidationFailure);
    assert.match(messages.at(-1), /cobro/);
    assert.equal(alerts.at(-1), messages.at(-1));
    assert.equal(pageContext.saving, false);
    assert.equal(ui.length, 0, 'local validation failure cannot show completion');
    await db.payments.update(originalPayment.local_id, { amount: '13.01' });
    busy.length = 0;
    const failVisit = () => { throw new Error('Page close interrupted'); };
    db.visits.hook('updating', failVisit);
    const beforePageFailure = await snapshot();
    try { await page.exports.close(); }
    finally { db.visits.hook('updating').unsubscribe(failVisit); }
    assert.deepEqual(await snapshot(), beforePageFailure);
    assert.equal(ui.length, 0, 'completion UI cannot run after an aborted commit');
    assert.equal(sync.length, 0, 'sync cannot run after an aborted commit');
    assert.equal(messages.at(-1), 'Page close interrupted');
    assert.equal(alerts.at(-1), 'Page close interrupted');
    assert.deepEqual(busy, [true, false], 'failed storage write always clears busy state');

    for (const [operatorId, ownership, error] of [[null, true, /operador activo/], [operator, false, /otro operador/]]) {
      pageContext.operationOperatorId = operatorId;
      pageContext.storeOwnershipAllowed = ownership;
      await unchangedAfterRejection(() => page.exports.persist(input.visit), error);
      const beforeNoSale = await snapshot();
      await page.exports.noSale();
      assert.deepEqual(await snapshot(), beforeNoSale);
      assert.match(messages.at(-1), error);
      assert.match(alerts.at(-1), error);
      assert.equal(pageContext.saving, false);
      assert.equal(visitWrites.length, 0, 'ownership guards throw before any save');
      assert.equal(ui.length, 0, 'no-sale completion cannot follow a rejected persist guard');
      assert.equal(sync.length, 0);
    }
    pageContext.operationOperatorId = operator;
    pageContext.storeOwnershipAllowed = true;
    await page.exports.execute(async () => { throw null; });
    assert.match(messages.at(-1), /No fue posible guardar la visita/);
    assert.equal(alerts.at(-1), messages.at(-1));
    assert.equal(pageContext.saving, false);
    await page.exports.close();
    assert.equal(ui.length, 1);
    assert.equal(sync.length, 1);
    assert.equal((await db.inventory.get(stock)).quantity, 8);
    assert.ok((await db.sales.get(sale)).inventory_applied_at);
    assert.equal((await db.sales.get(sale)).seller_stock_confirmation_required, true, 'offline consumption requires server stock confirmation');
    assert.equal((await db.sales.get(sale)).seller_stock_confirmed_at, null, 'offline work never pretends server acknowledgement');
    assert.equal(await db.inventoryApplications.count(), 1);
    const movementRows = (await db.syncQueue.toArray()).filter(row => row.entityName === 'inventory');
    assert.equal(movementRows.length, 1);
    assert.equal((await db.syncQueue.toArray()).find(row => row.entityName === 'visit').payload.status, 'cerrada');
    db.close(); await db.open();
    await Promise.all([sales.completeLocalPaidVisit(input), sales.completeLocalPaidVisit(input)]);
    assert.equal((await db.inventory.get(stock)).quantity, 8, 'restart and concurrent retries cannot deduct twice');
    assert.equal(await db.inventoryApplications.count(), 1);
    assert.equal((await db.syncQueue.toArray()).filter(row => row.entityName === 'inventory').length, 1);

    // Legacy visit aliases are accepted only when stored on the actual visit row.
    const legacyVisit = 'visit_legacy_' + randomUUID(), remoteVisit = randomUUID();
    const legacySale = 'sale:' + legacyVisit, remoteSale = randomUUID();
    await visits.saveLocalVisit({ id: legacyVisit, seller_id: seller, operator_id: operator, store_id: store, status: 'en_curso' });
    await db.visits.update(legacyVisit, { remote_id: remoteVisit });
    await sales.saveLocalSaleWithItems({ sale: {
      id: legacySale, seller_id: seller, seller_operator_id: operator, store_id: store, visit_id: remoteVisit,
      total: 26, status: 'capturada', sale_type: 'contado', seller_flow_receipt_printed_at: now,
    }, items: [{ id: 'legacy-active', product_id: product, quantity: 2, unit_price: 13 }] });
    await db.sales.update(legacySale, { remote_id: remoteSale });
    await db.saleItems.update('legacy-active', { sale_id: remoteSale });
    for (const [id, inactive] of [
      ['legacy-deleted', { deleted_at: now }], ['legacy-superseded', { superseded_by: 'legacy-active' }],
    ]) {
      await db.saleItems.put({ local_id: id, id, sale_id: legacySale, product_id: product,
        quantity: 20, ...inactive, sync_status: 'synced' });
    }
    await sales.saveLocalPayment({ id: 'legacy-payment', seller_id: seller, store_id: store,
      visit_id: remoteVisit, sale_id: remoteSale, amount: 26, status: 'capturado' });
    const legacyInput = { ...input, saleId: legacySale, visit: { ...input.visit, id: legacyVisit } };
    await unchangedAfterRejection(() => sales.completeLocalPaidVisit({ ...legacyInput,
      visit: { ...legacyInput.visit, id: randomUUID() } }), /no pertenece/);
    await sales.completeLocalPaidVisit({ ...legacyInput, visit: { ...legacyInput.visit, id: remoteVisit } });
    assert.equal((await db.inventory.get(stock)).quantity, 6, 'inactive items under either sale alias never debit stock');
    assert.equal((await db.visits.get(legacyVisit)).status, 'cerrada');
    assert.equal(await db.visits.get(remoteVisit), undefined, 'remote visit alias cannot create a second local visit');
    await sales.completeLocalPaidVisit(legacyInput);
    assert.equal((await db.inventory.get(stock)).quantity, 6);

    // An old paid-inventory marker remains usable across aliases, but never substitutes for a payment.
    await db.visits.update(legacyVisit, { status: 'en_curso' });
    await db.sales.update(legacySale, { inventory_applied_at: null, inventory_movement_ids: [] });
    await db.inventoryApplications.delete('sale:' + legacySale);
    await db.recoverySnapshots.put({ key: 'matca:paid-visit-inventory:' + legacyVisit, userId: seller, value: 'done' });
    const legacyPayment = await db.payments.get('legacy-payment');
    await db.payments.delete('legacy-payment');
    await unchangedAfterRejection(() => sales.completeLocalPaidVisit(legacyInput), /cobro/);
    await db.payments.put(legacyPayment);
    await sales.completeLocalPaidVisit(legacyInput);
    assert.equal((await db.inventory.get(stock)).quantity, 6, 'historically applied stock is not debited again');
    assert.equal((await db.visits.get(legacyVisit)).status, 'cerrada');
    assert.equal(f.writes.length, 0);
    await cancellationScenario(db);
    console.log('PASS: paid-visit validation, atomic rollback, failure feedback, busy cleanup, no-sale persist guards, source ordering, post-commit UI, aliases, historical recovery and retry idempotency.');
  } finally { await db.delete(); }
}

async function cancellationScenario(db) {
  await db.delete(); await db.open();
  const domain = {};
  const f = fixture({ realDb: db, atomicSales: true, atomicUpdates: true,
    moduleOverrides: { '@/domain/seller-operation': domain } });
  Object.assign(domain, f.load('@/domain/seller-operation/index'));
  const sales = f.load('@/lib/offline/localSalesRepository');
  const visits = f.load('@/lib/offline/localVisitRepository');
  const commercial = f.load('@/features/seller/visit/sellerCommercialFlow');
  const visitFlow = f.load('@/features/seller/visit/sellerVisitFlow');
  const seller = f.control.userId, operator = randomUUID(), store = randomUUID(), product = randomUUID();
  const visit = randomUUID(), remoteVisit = randomUUID(), sale = randomUUID(), item = randomUUID();
  const now = '2026-10-14T20:00:00Z';
  await db.stores.put({ id: store, local_id: store, owner_operator_id: operator, sync_status: 'synced' });
  await db.visits.put({ id: visit, local_id: visit, remote_id: remoteVisit, seller_id: seller,
    operator_id: operator, store_id: store, status: 'en_curso', sync_status: 'synced' });
  f.remote.set('visits:' + remoteVisit, { id: remoteVisit, seller_id: seller, store_id: store, status: 'en_curso' });
  await sales.saveLocalSaleWithItems({ sale: {
    id: sale, visit_id: remoteVisit, store_id: store, seller_id: seller, seller_operator_id: operator,
    subtotal: 30, discount_total: 4, total: 26, status: 'capturada', sale_type: 'contado',
  }, items: [{ id: item, product_id: product, quantity: 2, unit_price: 15, discount_amount: 4, subtotal: 26 }] });
  const input = { saleId: sale, actor: seller, operatorId: operator, visit: {
    id: visit, seller_id: seller, operator_id: operator, store_id: store, status: 'cerrada',
    domain_state: 'FINALIZADA', final_outcome: 'SIN_VENTA', no_sale_reason: 'Cliente cancelo', departure_at: now,
  } };
  const snapshot = async () => Object.fromEntries(await Promise.all(db.tables.map(async table => [table.name, await table.toArray()])));
  const rejectUnchanged = async (operation, error) => {
    const before = await snapshot();
    await assert.rejects(operation, error);
    assert.deepEqual(await snapshot(), before);
  };
  await rejectUnchanged(() => sales.cancelLocalSaleAndVisit({ ...input, operatorId: '' }), /datos validos/);
  await rejectUnchanged(() => sales.cancelLocalSaleAndVisit({ ...input, actor: randomUUID() }), /datos validos/);
  await rejectUnchanged(() => sales.cancelLocalSaleAndVisit({ ...input, visit: { ...input.visit, no_sale_reason: '' } }), /motivo/);
  await db.stores.update(store, { owner_operator_id: randomUUID() });
  await rejectUnchanged(() => sales.cancelLocalSaleAndVisit(input), /operador/);
  await db.stores.update(store, { owner_operator_id: operator });
  await db.payments.put({ id: 'cancel-payment', local_id: 'cancel-payment', visit_id: remoteVisit,
    seller_id: seller, store_id: store, amount: 26, status: 'registrado' });
  await rejectUnchanged(() => sales.cancelLocalSaleAndVisit(input), /cobros/);
  await db.payments.delete('cancel-payment');
  for (const field of ['seller_flow_payment_registered_at', 'inventory_applied_at', 'inventoryAppliedAt', 'inventory_movement_ids']) {
    await db.sales.update(sale, { [field]: field === 'inventory_movement_ids' ? ['movement'] : now });
    await rejectUnchanged(() => sales.cancelLocalSaleAndVisit(input), /cobros|inventario/);
    await db.sales.update(sale, { [field]: null });
  }
  await db.inventoryApplications.put({ key: 'sale:' + sale, signature: 'applied', movementIds: [], appliedAt: now });
  await rejectUnchanged(() => sales.cancelLocalSaleAndVisit(input), /inventario/);
  await db.inventoryApplications.delete('sale:' + sale);
  await db.recoverySnapshots.put({ key: 'matca:paid-visit-inventory:' + visit, userId: seller, value: 'done' });
  await rejectUnchanged(() => sales.cancelLocalSaleAndVisit(input), /inventario/);
  await db.recoverySnapshots.clear();
  for (const [table, fail] of [
    [db.visits, () => { throw new Error('Cancellation visit interrupted'); }],
    [db.syncQueue, (changes, key, row) => { if (row.entityName === 'sale') throw new Error('Cancellation sale outbox interrupted'); }],
  ]) {
    table.hook('updating', fail);
    try { await rejectUnchanged(() => sales.cancelLocalSaleAndVisit(input), /interrupted/); }
    finally { table.hook('updating').unsubscribe(fail); }
  }
  const failNewVisitQueue = (key, row) => { if (row.entityName === 'visit') throw new Error('Cancellation visit outbox interrupted'); };
  db.syncQueue.hook('creating', failNewVisitQueue);
  try { await rejectUnchanged(() => sales.cancelLocalSaleAndVisit(input), /interrupted/); }
  finally { db.syncQueue.hook('creating').unsubscribe(failNewVisitQueue); }

  const source = fs.readFileSync('src/pages/VisitPage.tsx', 'utf8');
  const ast = ts.createSourceFile('VisitPage.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const handlers = {};
  function find(node) {
    if (ts.isFunctionDeclaration(node) && ['cancelCurrentSale', 'executeVisitMutation', 'updateSaleDraft'].includes(node.name?.text)) {
      handlers[node.name.text] = node.getText(ast);
    }
    ts.forEachChild(node, find);
  }
  find(ast);
  assert.equal(Object.keys(handlers).length, 3);
  assert.ok(handlers.cancelCurrentSale.indexOf('await cancelLocalSaleAndVisit(') < handlers.cancelCurrentSale.indexOf('await completeVisit('));
  assert.ok(handlers.updateSaleDraft.includes('setCancellationOpen(true)'),'last item removal asks for cancellation confirmation');
  const busy = [], messages = [], completed = [], changes = [], sync = [];
  const page = { exports: {} };
  const activeSale = commercial.buildSale({ saleId: sale, visitId: visit, sellerId: seller, storeId: store,
    items: [{ productId: product, productName: 'QA', quantity: 2, unitPrice: 15 }] });
  const context = {
    visitMutationLock:{current:false},getSyncIdentity:()=>({userId:seller,generation:1}),assertSyncIdentity:()=>{},
    exports: page.exports, domainVisit: { id: visit, sellerId: seller, storeId: store, routeId: '', state: 'EN_PRIMER_INTENTO', attempts: [] },
    activeSale, user: { id: seller }, operationOperatorId: operator, storeId: store, saleId: sale,
    prospectId: '', cancellationReason: 'Cliente cancelo', saving: false, paymentRegistered:false, changeDrafts:[], activeChange:{},
    hasChangeDraftContent:()=>false, setCancellationOpen:()=>{},
    canOperateCurrentStore: () => true, cancelSaleThroughDomain: commercial.cancelSaleThroughDomain,
    cancelLocalSaleAndVisit: sales.cancelLocalSaleAndVisit,
    toLocalVisitPayloadWithProspect: visitFlow.toLocalVisitPayloadWithProspect,
    createSellerActor: () => ({ occurredAt: now }), getCurrentPosition: async () => null,
    setSaving: value => { context.saving = value; busy.push(value); },
    setPaymentMessage: message => messages.push(message), alert: message => messages.push(message),
    setSaleDraftItems: value => changes.push(value), setDomainVisit: value => changes.push(value),
    setSales: update => changes.push(update([])), mergeById: (previous, rows) => rows,
    completeVisit: async result => {
      assert.equal((await db.sales.get(sale)).status, 'cancelada');
      assert.equal((await db.visits.get(visit)).final_outcome, 'SIN_VENTA');
      completed.push(result);
    },
    processSyncQueue: () => { sync.push('requested'); },
  };
  vm.runInNewContext(ts.transpileModule(Object.values(handlers).join('\n')
    + '\nexports.cancel = cancelCurrentSale; exports.update = updateSaleDraft;', {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText, context);
  const beforeItems = await db.saleItems.toArray();
  const failPage = () => { throw new Error('Cancel page storage failure'); };
  db.visits.hook('updating', failPage);
  const beforeFailure = await snapshot();
  try { await page.exports.cancel(); }
  finally { db.visits.hook('updating').unsubscribe(failPage); }
  assert.deepEqual(await snapshot(), beforeFailure);
  assert.equal(completed.length, 0);
  assert.equal(changes.length, 0);
  assert.equal(sync.length, 0);
  assert.equal(messages.at(-1), 'Cancel page storage failure');
  assert.deepEqual(busy, [true, false]);
  await page.exports.update([]);
  assert.equal(completed.length,0,'removing last item only requests confirmation');
  await page.exports.cancel();
  assert.equal(completed.length,1,'explicit cancellation finishes after confirmation');
  assert.equal(sync.length, 1);
  assert.equal(context.saving, false);
  const cancelled = await db.sales.get(sale);
  assert.deepEqual([cancelled.subtotal, cancelled.discount_total, cancelled.total], [30, 4, 26]);
  assert.deepEqual(await db.saleItems.toArray(), beforeItems, 'cancellation preserves all detail and tombstone fields exactly');
  assert.equal(await db.inventoryApplications.count(), 0);
  const saleIntent = (await db.syncQueue.toArray()).find(row => row.entityName === 'sale');
  assert.deepEqual([saleIntent.payload.subtotal, saleIntent.payload.discount_total, saleIntent.payload.total], [30, 4, 26]);

  let packets = 0;
  f.control.rpc = async (name, args) => {
    assert.equal(name, 'create_sale_with_items');
    assert.equal(args.p_sale.status, 'cancelada');
    assert.deepEqual([args.p_sale.subtotal, args.p_sale.discount_total, args.p_sale.total], [30, 4, 26]);
    assert.equal(args.p_items.length, 1);
    assert.deepEqual([args.p_items[0].quantity, args.p_items[0].unit_price, args.p_items[0].discount_amount, args.p_items[0].subtotal], [2, 15, 4, 26]);
    packets++;
    f.remote.set('sales:' + sale, { ...args.p_sale, updated_at: now });
    f.remote.set('sale_items:' + item, { ...args.p_items[0], updated_at: now });
    return { data: { id: sale, updated_at: now, item_ids: [{ id: item, product_id: product, updated_at: now }] }, error: null };
  };
  await f.processor.processSyncQueue();
  assert.equal(packets, 1);
  assert.ok((await db.syncQueue.toArray()).every(row => row.status === 'synced'), JSON.stringify(await db.syncQueue.toArray()));
  assert.equal(f.remote.get('visits:' + remoteVisit).status, 'cerrada', 'cancel and SIN_VENTA visit finish in one mocked sync run');
  assert.equal((await db.saleItems.get(item)).quantity, 2);
  console.log('PASS: actual cancellation flow, preserved audited amounts/items, guards, rollback, post-commit UI and same-run mocked atomic sale/visit sync.');
}

run().catch(error => { console.error(error); process.exitCode = 1; });
