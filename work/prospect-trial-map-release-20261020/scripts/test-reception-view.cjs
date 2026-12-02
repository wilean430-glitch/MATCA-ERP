const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { randomUUID } = require('node:crypto');
const { fixture } = require('./test-sync-recovery.cjs');

async function run() {
  const f = fixture();
  const closureId = randomUUID(), closureAlias = randomUUID(), receiptId = randomUUID(), receiptAlias = randomUUID();
  const productId = randomUUID(), itemId = randomUUID(), executionId = randomUUID();
  await f.db.routeClosures.put({ id: closureId, local_id: closureId, remote_id: closureAlias,
    route_execution_id: executionId, seller_id: f.control.userId, status: 'closed',
    operational_closure_status: 'closed', reception_status: 'received', received_at: '2026-10-06T23:00:00Z',
    sync_status: 'synced', total_sold: 100, total_collected: 100 });
  await f.db.routeReceptions.put({ id: receiptId, local_id: receiptId, remote_id: receiptAlias,
    route_closure_id: closureAlias, cash_received: 90, received_at: '2026-10-06T23:00:00Z', notes: 'Physical count verified' });
  await f.db.routeReceptionItems.put({ id: itemId, local_id: itemId, route_reception_id: receiptAlias,
    product_id: productId, expected_quantity: 43, received_quantity: 0 });
  await f.db.products.put({ id: productId, local_id: productId, name: 'Papa Natural 50g', sale_price: 13 });
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/pages/routeReceptionData.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mocks = {
    '@/lib/offline/db': { offlineDb: f.db },
    '@/lib/offline/localInventoryRepository': { getLocalInventoryForSeller: async () => [] },
    '@/lib/offline/localJourneyRepository': { getSellerJourneys: async () => [] },
    '@/lib/offline/sharedCommercialData': { refreshAccessibleSellerActivity: async () => {} },
  };
  vm.runInNewContext(code, { exports: module.exports, require: name => mocks[name] ?? f.load(name),
    navigator: { onLine: false }, console });
  const view = module.exports;
  const detail = await view.getRouteReceptionDetail(closureAlias);
  assert.equal(detail.isClosed, false, 'operational completion and partial receipt are not financial confirmation');
  assert.equal(detail.closedAt, null);
  assert.equal(detail.sales.receivedCash, 90, 'receipt cash survives a cross-device download');
  assert.equal(detail.inventory.length, 1);
  assert.equal(detail.inventory[0].productName, 'Papa Natural 50g');
  assert.equal(detail.inventory[0].quantity, 43);
  assert.equal(detail.inventory[0].receivedQuantity, 0, 'zero physical count never defaults to expected stock');
  assert.equal(detail.observations, 'Physical count verified');
  let list = await view.getRouteReceptionListItems();
  assert.equal(list.find(row => row.id === closureId).bucket, 'pending', 'partial receipt stays available for financial confirmation');
  const start='2026-10-06T20:00:00.000Z',end='2026-10-06T22:00:00.000Z',operator=randomUUID();
  await f.db.routeClosures.update(closureId,{operator_id:operator,started_at:start,closed_at:end,
    sync_manifest:{contract:'journey-v1',sellerId:f.control.userId,operatorId:operator,startedAt:start,finishedAt:end,
      visits:[[randomUUID(),'store','cerrada','FINALIZADA','SIN_VENTA',start,end]],sales:[],saleItems:[],payments:[],changes:[],changeItems:[],movements:[]}});
  const missing=await view.getRouteReceptionDetail(closureId);
  assert.ok(missing.blockingIssues.some(issue=>issue.code==='JOURNEY_DATA_INCOMPLETE'),'actual reception data reports incomplete source data as blocking');
  await f.db.routeClosures.update(closureId,{sync_manifest:null});
  await f.db.routeClosures.update(closureId, { daily_closure_status: 'closed', daily_closure_closed_at: '2026-10-06T23:30:00Z',
    daily_closure_received_cash: 90 });
  assert.equal((await view.getRouteReceptionDetail(closureId)).isClosed, true);
  list = await view.getRouteReceptionListItems();
  assert.equal(list.find(row => row.id === closureId).bucket, 'history');
  console.log('PASS: cross-device receipt aliases, cash, product names, explicit zero counts and pending versus confirmed liquidation.');
}
run().catch(error => { console.error(error); process.exitCode = 1; });
