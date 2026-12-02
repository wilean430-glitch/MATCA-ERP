const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { fixture } = require('./test-sync-recovery.cjs');

async function run() {
  const f = fixture();
  const engine = f.load('@/lib/offline/sync-engine');
  assert.equal(engine.classifySyncError(new Error('Failed to fetch')).retryable, true, 'native Error message is not lost');
  assert.equal(engine.classifySyncError({code:'PT409',message:'timeout in a conflicting operation'}).retryable,false,'business conflict wins over retry-like message text');
  assert.equal(engine.classifySyncError('Sale changed | code=PT409').label,'Cambio en otro equipo');
  assert.equal(engine.classifySyncError({code:'55P03',message:'canceling statement due to lock timeout'}).retryable,true);
  assert.equal(engine.classifySyncError({code:'40001',message:'could not serialize access due to concurrent update'}).retryable,true,'genuine serialization failures remain retryable');
  const id = randomUUID();
  await f.seed('payment', 'payments', 'payments', { id, amount: 191, visit_id: randomUUID(), seller_id: f.control.userId, status: 'capturado' });
  f.control.afterWrite = async () => { f.control.afterWrite = null; throw new Error('Network response lost after commit'); };
  await f.processor.processSyncQueue();
  let queue = await f.db.syncQueue.get(1);
  assert.equal(queue.status, 'pending');
  assert.ok(queue.nextAttemptAt, 'network failure has a bounded retry delay');
  assert.equal(f.remote.size, 1, 'server committed even though phone did not receive its response');
  await f.processor.processSyncQueue({ retryErrors: true });
  assert.equal(f.remote.size, 1);
  assert.equal(f.writes.length, 1, 'retry acknowledges the same immutable payment without rewriting it');
  assert.equal((await f.db.syncQueue.get(1)).status, 'synced');
  await engine.enqueueOfflineOperation({ localId: id, entityName: 'payment', tableName: 'payments', operation: 'update', payload: { id, amount: 999 } });
  // The repository normally merges the intended edit into the cache first.
  await f.db.payments.update(id, { amount: 999 });
  await f.db.syncQueue.update(2, { payload: { id, amount: 999 } });
  await f.processor.processSyncQueue();
  assert.equal(f.remote.get('payments:' + id).amount, 191, 'stale edit cannot replace a confirmed payment');
  assert.equal((await f.db.syncQueue.get(2)).status, 'error');

  const missing = fixture();
  missing.control.omittedColumn = 'total';
  await missing.seed('sale', 'sales', 'sales', { id: randomUUID(), total: 2106, visit_id: randomUUID() });
  await missing.processor.processSyncQueue();
  assert.equal(missing.writes.length, 0, 'missing financial column is not silently stripped and acknowledged');
  assert.equal((await missing.db.syncQueue.get(1)).status, 'error');

  const stale = fixture();
  const p = randomUUID();
  stale.remote.set('products:' + p, { id: p, current_stock: 55, updated_at: '2026-10-08T18:00:00Z' });
  await stale.load('@/lib/offline/sync-engine').enqueueOfflineOperation({ localId: p, entityName: 'product', tableName: 'products', operation: 'update',
    payload: { id: p, current_stock: 20, server_updated_at: '2026-10-07T18:00:00Z' } });
  await stale.processor.processSyncQueue();
  assert.equal(stale.remote.get('products:' + p).current_stock, 55, 'old warehouse snapshot cannot erase new production');
  assert.equal((await stale.db.syncQueue.get(1)).status, 'error');

  const commission = fixture({ deniedTable: 'prospectist_commission_payments' });
  const api = commission.load('@/domain/prospectors/prospectorIntelligence');
  const payment = await api.saveProspectistCommissionPaymentShared({ userId: commission.control.userId, requestedAmount: 0, paidAmount: 191, note: 'QA only' });
  assert.equal(payment.remoteAvailable, false);
  assert.equal((await commission.db.commissionPayments.toArray()).length, 1);
  assert.equal((await commission.db.syncQueue.toArray()).length, 1, 'commission goes into the durable automatic outbox');
  commission.control.deniedTable = null;
  await commission.processor.retryErroredSyncQueue();
  assert.equal(commission.remote.size, 1);

  const printed = fixture({ documentColumns: true });
  const saleId = randomUUID(), visitId = randomUUID();
  await printed.seed('visit', 'visits', 'visits', { id: visitId });
  await printed.seed('sale', 'sales', 'sales', { id: saleId, visit_id: visitId, seller_id: printed.control.userId, total: 26,
    seller_flow_remission_printed_at: '2026-10-06T22:00:00Z', seller_flow_remission_hash: 'printed-remission' });
  printed.control.afterWrite = async ({ table }) => {
    if (table !== 'sales') return;
    printed.control.afterWrite = null;
    await printed.db.sales.update(saleId, { seller_flow_receipt_printed_at: '2026-10-06T22:01:00Z', seller_flow_receipt_print_channel: 'rawbt' });
  };
  await printed.processor.processSyncQueue();
  assert.equal(printed.remote.get('sales:' + saleId).seller_flow_receipt_printed_at, undefined);
  await printed.processor.processSyncQueue();
  assert.equal(printed.remote.get('sales:' + saleId).seller_flow_receipt_printed_at, '2026-10-06T22:01:00Z', 'print added during upload is not falsely acknowledged and lost');
  assert.equal(commission.remote.get('prospectist_commission_payments:' + payment.data.id).paid_amount, 191);
  await commission.processor.retryErroredSyncQueue();
  assert.equal(commission.remote.size, 1);

  const versions = fixture();
  const versionSaleId = randomUUID(), versionVisitId = randomUUID();
  await versions.seed('visit', 'visits', 'visits', { id: versionVisitId });
  const versionSales = versions.load('@/lib/offline/localSalesRepository');
  await versionSales.saveLocalSale({ id: versionSaleId, visit_id: versionVisitId, total: 13, updated_at: '2026-10-08T22:00:00Z' });
  versions.control.afterWrite = async ({ table }) => {
    if (table !== 'sales') return;
    versions.control.afterWrite = null;
    await versionSales.saveLocalSale({ id: versionSaleId, total: 26, updated_at: '2026-10-08T22:01:00Z' });
  };
  await versions.processor.processSyncQueue();
  assert.equal((await versions.db.sales.get(versionSaleId)).sync_status, 'pending');
  assert.equal((await versions.db.sales.get(versionSaleId)).server_updated_at, '2026-10-08T22:00:00Z');
  await versions.processor.processSyncQueue();
  assert.equal(versions.remote.get('sales:' + versionSaleId).total, 26, 'edit during upload uses the acknowledged version, not a false conflict');
  await versionSales.saveLocalSale({ id: versionSaleId, total: 39, updated_at: '2026-10-08T22:02:00Z' });
  await versions.processor.processSyncQueue();
  assert.equal(versions.remote.get('sales:' + versionSaleId).total, 39, 'subsequent edits work without waiting for another full download');

  const staleStatus = fixture({ documentColumns: true });
  const staleSaleId = randomUUID(), staleVisitId = randomUUID();
  staleStatus.remote.set('sales:' + staleSaleId, { id: staleSaleId, visit_id: staleVisitId, total: 26,
    status: 'cerrada', updated_at: '2026-10-10T05:00:00Z' });
  await staleStatus.seed('sale', 'sales', 'sales', { id: staleSaleId, visit_id: staleVisitId, total: 26,
    status: 'capturada', server_updated_at: '2026-10-09T05:00:00Z' });
  await staleStatus.processor.processSyncQueue();
  assert.equal(staleStatus.writes.length, 0, 'unchanged money does not authorize a stale status overwrite');
  assert.equal(staleStatus.remote.get('sales:' + staleSaleId).status, 'cerrada');
  assert.equal((await staleStatus.db.syncQueue.get(1)).status, 'error');
  const exact = fixture();
  const exactId = randomUUID(), exactVisit = randomUUID();
  exact.remote.set('sales:' + exactId, { id: exactId, visit_id: exactVisit, total: 26, status: 'cerrada', updated_at: '2026-10-10T05:00:00Z' });
  await exact.seed('sale', 'sales', 'sales', { id: exactId, visit_id: exactVisit, total: 26, status: 'cerrada' });
  await exact.processor.processSyncQueue();
  assert.equal(exact.writes.length, 0, 'identical replay acknowledges without rewriting server timestamps or state');
  assert.equal((await exact.db.sales.get(exactId)).server_updated_at, '2026-10-10T05:00:00Z');

  const unknown = fixture();
  const unknownId = randomUUID();
  await unknown.seed('product', 'products', 'products', { id: unknownId, name: 'Legacy', current_stock: 10 });
  await unknown.db.syncQueue.update(1, { actorUserId: null });
  await unknown.processor.processSyncQueue();
  assert.equal(unknown.writes.length, 0, 'legacy row with unknown actor is never uploaded as the current account');
  assert.equal((await unknown.db.syncQueue.get(1)).status, 'error');
  assert.equal((await unknown.db.products.get(unknownId)).current_stock, 10);

  const incomplete = fixture({ deniedTable: 'sale_items' });
  const remoteSaleId = randomUUID();
  incomplete.remote.set('sales:' + remoteSaleId, { id: remoteSaleId, seller_id: incomplete.control.userId, total: 26 });
  await assert.rejects(incomplete.load('@/lib/offline/sharedCommercialData').refreshSharedSellerActivity([incomplete.control.userId]));
  assert.equal((await incomplete.db.sales.toArray()).length, 0, 'failed detail download never publishes a partial new commercial snapshot');

  const pagingFixture = fixture();
  const paging = pagingFixture.load('@/lib/offline/readRemotePages');
  const rows = Array.from({ length: 1251 }, (_, id) => ({ id }));
  const result = await paging.readRemotePages(async (from, to) => ({ data: rows.slice(from, to + 1), error: null }));
  assert.equal(result.length, 1251, 'totals are not truncated to the server default page');
  await assert.rejects(paging.readRemotePages(async from => ({ data: from ? null : rows.slice(0, 500), error: from ? new Error('Network failed') : null })), /Network failed/, 'incomplete download cannot become a complete snapshot');
  let pagesRead = 0;
  await assert.rejects(paging.readRemotePages(async () => {
    pagesRead++;
    pagingFixture.load('@/lib/offline/syncIdentity').setSyncIdentity(randomUUID());
    return { data: rows.slice(0, 500), error: null };
  }), /cuenta cambio/, 'account change discards the old response');
  assert.equal(pagesRead, 1, 'next page is not requested with the next account session');
  console.log('PASS: lost responses, backoff, immutable payments, missing columns, stale stock, durable commissions, in-flight edits/evidence, unknown actors, atomic downloads, account changes and complete pagination.');
}
run().catch(error => { console.error(error); process.exitCode = 1; });
