const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { randomUUID, webcrypto } = require('node:crypto');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
const clone = (value) => structuredClone(value);

class Table {
  rows = new Map();
  nextId = 1;
  constructor(queue = false, metadata = false) { this.queue = queue; this.metadata = metadata; }
  async get(id) { return clone(this.rows.get(id)); }
  async put(row) { const id = this.queue ? row.id ?? this.nextId++ : this.metadata ? row.key : row.local_id; this.rows.set(id, clone({ ...row, ...(this.queue ? { id } : {}) })); return id; }
  async delete(id) { this.rows.delete(id); }
  add(row) { return this.put(row); }
  async update(id, changes) { if (!this.rows.has(id)) return 0; this.rows.set(id, clone({ ...this.rows.get(id), ...changes })); return 1; }
  async bulkPut(rows) { for (const row of rows) await this.put(row); }
  async toArray() { return clone([...this.rows.values()]); }
  where(field) {
    const filter = (values) => {
      const select = () => [...this.rows.values()].filter((row) => values.includes(row[field]));
      return {
        toArray: async () => clone(select()),
        first: async () => clone(select()[0]),
        sortBy: async (key) => clone(select().sort((a, b) => String(a[key]).localeCompare(String(b[key])))),
        modify: async (changes) => { for (const row of select()) await this.update(this.queue ? row.id : row.local_id, changes); },
      };
    };
    return { equals: (value) => filter([value]), anyOf: filter };
  }
}

function fixture({ sourceRoot = 'src', saleProspectColumn = false, deniedTable = null, schemaFailure = false, documentColumns = false, realDb = null, atomicSales = false, atomicUpdates = false, atomicLoads = false, atomicPlanning = false, guardedVisits = false, journeySeals = false, moduleOverrides = {}, online = true, storage = null, browserEnvironment = {} } = {}) {
  const tables = new Map();
  const db = realDb ?? new Proxy({ table: (name) => getTable(name), transaction: async (...args) => args.at(-1)() }, { get: (target, name) => target[name] ?? getTable(name) });
  function getTable(name) { if (!tables.has(name)) tables.set(name, new Table(name === 'syncQueue', name === 'syncMetadata')); return tables.get(name); }
  const columns = {
    warehouse_orders: ['id','kind','operator_id','created_by','document','created_at','updated_at'],
    smart_production_orders: ['id','operator_id','order_number','date','status','responsible','created_by','started_by','finished_by','cancelled_by','started_at','finished_at','cancelled_at','observations','created_at','updated_at'],
    smart_production_order_items: ['id','production_order_id','product_id','product_name','product_sku','suggested_quantity','demand_suggested_quantity','stock_at_planning','produced_quantity','inventory_applied_at','inventory_movement_ids','created_at','updated_at'],
    warehouse_movements: ['id','batch_id','product_id','operator_id','delta','actor_user_id','reason','notes','created_at'],
    operator_inventory_transfers: ['id','product_id','owner_operator_id','source_operator_id','target_operator_id','quantity','status','requested_by','confirmed_by','confirmed_at','notes','created_at','updated_at'],
    operator_inventory_movements: ['id','product_id','owner_operator_id','custodian_operator_id','quantity','direction','movement_type','reference_type','reference_id','source_operator_id','target_operator_id','actor_user_id','occurred_at','notes','created_at'],
    products: ['id', 'name', 'sku', 'current_stock', 'cost_price', 'sale_price', 'owner_operator_id', 'is_active', 'updated_at', 'item_type', 'is_raw_material', 'is_sellable'],
    prospects: ['id', 'name', 'commercial_name', 'responsible', 'contact_name', 'prospectist_user_id', 'assigned_to', 'created_by', 'store_id', 'status', 'first_sale_id', 'first_sale_at', 'trial_started_at', 'trial_ends_at', 'visit_day', 'detected_at', 'duplicate_flag', 'created_at', 'updated_at'],
    visits: ['id', 'prospect_id', 'store_id', 'seller_id', 'status', ...(guardedVisits ? ['operator_id', 'domain_state', 'final_outcome', 'no_sale_reason', 'tendero_ausente_reason', 'closed_store_photo_id', 'attempts', 'arrival_at', 'departure_at', 'updated_at'] : [])],
    sales: ['id', 'visit_id', 'store_id', 'seller_id', 'status', 'sale_number', 'sale_type', 'sold_at', 'subtotal', 'discount_total', 'total', 'updated_at', 'client_uuid', 'idempotency_key', 'deleted_at', 'superseded_by', ...(saleProspectColumn ? ['prospect_id'] : []), ...(documentColumns ? ['seller_flow_remission_printed_at', 'seller_flow_remission_hash', 'seller_flow_receipt_printed_at', 'seller_flow_receipt_print_channel'] : [])],
    sale_items: ['id', 'sale_id', 'product_id', 'quantity', 'unit_price', 'subtotal', 'discount_amount', 'owner_operator_id', 'custodian_operator_id', 'commercial_agreement_id', 'settlement_status', 'updated_at', 'deleted_at', 'superseded_by'],
    payments: ['id', 'visit_id', 'seller_id', 'status', 'amount', ...(guardedVisits ? ['store_id', 'paid_at', 'reference', 'seller_payment_method', 'seller_cash_received', 'seller_cash_change'] : [])],
    movements: ['id', 'visit_id', 'store_id', 'seller_id', 'product_id', 'quantity', 'reason', 'notes', 'created_at'],
    change_headers: ['id', 'visit_id', 'store_id', 'seller_id', 'change_type', 'created_at'],
    change_items: ['id', 'change_id', 'product_id', 'quantity', 'direction', 'created_at'],
    prospectist_commission_payments: ['id', 'user_id', 'requested_amount', 'paid_amount', 'created_by', 'created_at', 'note'],
    route_executions: ['id', 'route_id', 'seller_id', 'operator_id', 'seller_load_id', 'route_assignment_id', 'status', 'started_at', 'completed_at', 'current_store_id', 'deleted_at', 'updated_at'],
    seller_loads: ['id', 'load_plan_id', 'route_plan_id', 'seller_id', 'operator_id', 'status', 'received_at', 'started_at', 'closed_at', 'created_at', 'updated_at'],
    seller_load_items: ['id', 'seller_load_id', 'product_id', 'expected_quantity', 'received_quantity', 'current_quantity', 'updated_at'],
    route_closures: ['id', 'seller_id', 'route_execution_id', 'journey_id', ...(journeySeals ? ['sync_manifest'] : []), 'reception_id', 'reception_status', 'status', 'closed_at', 'updated_at', 'created_at',
      'daily_closure_status', 'daily_closure_closed_at', 'daily_closure_closed_by', 'daily_closure_closed_by_name',
      'daily_closure_received_cash', 'daily_closure_cash_difference', 'daily_closure_justification', 'daily_closure_snapshot', 'operational_closure_status'],
    route_closure_items: ['id', 'route_closure_id', 'product_id', 'expected_quantity', 'counted_quantity'],
    route_receptions: ['id', 'route_closure_id', 'supervisor_id', 'received_by', 'received_at', 'reception_number',
      'cash_expected', 'cash_received', 'cash_difference', 'total_expected_units', 'total_received_units', 'has_discrepancies', 'notes', 'created_at', 'updated_at'],
    route_reception_items: ['id', 'route_reception_id', 'product_id', 'expected_quantity', 'received_quantity', 'discrepancy_quantity', 'discrepancy_reason'],
  };
  const remote = new Map();
  const writes = [];
  const control = { deniedTable, schemaFailure, afterWrite: null, userId: randomUUID(), omittedColumn: null };
  const supabase = { rpc(name, args) {
    const query = (async () => {
      if (control.rpc) return control.rpc(name, clone(args));
      // No historical reconciliations in the disposable unit-test database.
      if (['read_recovered_journeys', 'read_historical_liquidations'].includes(name)) return {data: [], error: null};
      throw new Error('Unexpected RPC: ' + name);
    })();
    query.abortSignal = () => query;
    return query;
  }, auth: { getSession: async () => ({ data: { session: control.userId ? { user: { id: control.userId } } : null }, error: null }) }, from(table) {
    let action = 'select', payload, field, value, selection, head = false, single = false, start = 0, end = Infinity;
    const filters = [];
    const query = {
      select(column, opts) { assert.ok(!opts?.head, 'schema probes must keep the server error body'); selection = column; return this; },
      limit(value) { if (action === 'select' && value === 0) head = true; return this; },
      single() { single = true; return this; },
      maybeSingle() { single = true; return this; },
      order() { return this; },
      range(from, to) { start = from; end = to; return this; },
      in(key, values) { filters.push([key, values, 'in']); return this; },
      eq(key, val) { field = key; value = val; filters.push([key, val]); return this; },
      is(key, val) { filters.push([key, val]); return this; },
      lte(key, val) { filters.push([key, val, 'lte']); return this; },
      gte(key, val) { filters.push([key, val, 'gte']); return this; },
      insert(row) { action = 'insert'; payload = clone(row); return this; },
      upsert(row) { action = 'upsert'; payload = clone(row); return this; },
      update(row) { action = 'update'; payload = clone(row); return this; },
      then(resolve, reject) { return Promise.resolve().then(async () => {
        if (head) {
          if (control.schemaFailure) return { error: { code: 'PGRST301', message: 'JWT expired' } };
          const missing = selection.split(',').find((column) => column === control.omittedColumn || !columns[table]?.includes(column));
          return { error: missing ? { code: '42703', message: `column ${table}.${missing} does not exist` } : null };
        }
        if (table === control.deniedTable) return { error: { code: '42501', message: 'Permission denied' } };
        if (action === 'select') {
          const rows = [...remote].filter(([key, row]) => key.startsWith(table + ':') && filters.every(([k, v, comparison]) =>
            comparison === 'in' ? v.includes(row[k]) : comparison === 'lte' ? row[k] <= v : comparison === 'gte' ? row[k] >= v : row[k] === v || (v === null && row[k] === undefined)));
          return { data: single ? (rows.length ? clone(rows[0][1]) : null) : clone(rows.slice(start, end + 1).map(([, row]) => row)), error: null };
        }
        const id = action === 'update' ? filters.find(([key]) => key === 'id')?.[1] : payload.id;
        if (control.beforeWrite) await control.beforeWrite({ table, id, payload, action });
        if (action === 'insert') {
          const duplicate = [...remote].some(([key, row]) => key.startsWith(table + ':') && (row.id === id
            || (table === 'sales' && row.visit_id === payload.visit_id && !row.deleted_at)
            || (table === 'sale_items' && row.sale_id === payload.sale_id && row.product_id === payload.product_id && !row.deleted_at)));
          if (duplicate) return { error: { code: '23505', message: 'duplicate operation' } };
        }
        if (action === 'update' && (!remote.has(`${table}:${id}`) || !filters.every(([key, val]) => remote.get(`${table}:${id}`)[key] === val))) return { error: { code: 'PGRST116', message: 'No visible row was updated' } };
        if (table === 'prospects' && !payload.name) return { error: { code: '23502', message: 'name is required' } };
        if (table === 'prospects' && payload.first_sale_id && !remote.has(`sales:${payload.first_sale_id}`)) return { error: { code: '23503', message: 'first sale does not exist' } };
        if (table === 'sales' && payload.prospect_id && !remote.has(`prospects:${payload.prospect_id}`)) return { error: { code: '23503', message: 'prospect does not exist' } };
        if (table === 'sales' && (action !== 'update' || payload.visit_id) && !remote.has(`visits:${payload.visit_id}`)) return { error: { code: '23503', message: 'visit does not exist' } };
        if (table === 'sale_items' && !remote.has(`sales:${payload.sale_id}`)) return { error: { code: '23503', message: 'sale does not exist' } };
        assert.ok(Object.keys(payload).every((key) => columns[table].includes(key)), 'only real server columns are sent');
        assert.notEqual(action, 'select');
        assert.ok(field === undefined || field === 'id' || field === 'updated_at');
        remote.set(`${table}:${id}`, { ...remote.get(`${table}:${id}`), ...payload, id });
        const response = selection ? clone(remote.get(`${table}:${id}`)) : null;
        writes.push({ table, id, payload });
        if (control.afterWrite) await control.afterWrite({ table, id, payload });
        return { data: response, error: null };
      }).then(resolve, reject); },
    };
    return query;
  } };
  const modules = new Map();
  function load(name, parent = '@/index') {
    if (name === 'zod') return require('zod');
    if (name.startsWith('.')) name = '@/' + path.posix.normalize(path.posix.join(path.posix.dirname(parent.slice(2)), name));
    if (Object.hasOwn(moduleOverrides, name)) return moduleOverrides[name];
    if (name === 'dexie') return require('dexie');
    if (name === '@/lib/offline/db') return { offlineDb: db };
    if (name === '@/config/syncContracts') return { atomicSaleCreationEnabled: atomicSales, atomicSaleUpdatesEnabled: atomicUpdates, atomicLoadReceptionEnabled: atomicLoads, atomicSmartProductionEnabled: atomicPlanning, guardedVisitSyncEnabled: guardedVisits };
    if (name === '@/lib/supabase/client') return { supabase };
    if (name === '@/lib/offline/dataEpoch') return { isCurrentDataEpochConfirmed: () => true };
    if (modules.has(name)) return modules.get(name);
    const module = { exports: {} };
    modules.set(name, module.exports);
    const file = path.join(root, sourceRoot, name.slice(2) + '.ts');
    const source = fs.readFileSync(file, 'utf8').replace(/\bimport\.meta\.env\.DEV\b/g, 'false');
    const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    vm.runInNewContext(code, { exports: module.exports, require: specifier => load(specifier, name), navigator: { onLine: online }, window: { dispatchEvent() {}, localStorage: storage ?? { getItem() { return null; }, length: 0 }, sessionStorage: storage ?? { getItem() { return null; }, length: 0 } }, CustomEvent: class {}, console, crypto: webcrypto, TextEncoder, Promise, AbortController, setTimeout, clearTimeout, setInterval, clearInterval, ...browserEnvironment });
    return module.exports;
  }
  const engine = load('@/lib/offline/sync-engine');
  const processor = load('@/lib/offline/syncProcessor');
  load('@/lib/offline/syncIdentity').setSyncIdentity(control.userId);
  async function seed(entityName, localTable, tableName, payload, status = 'pending') {
    const row = { ...payload, local_id: payload.id, sync_status: status, created_offline_at: '2026-10-06T20:00:00Z', updated_offline_at: '2026-10-06T20:00:00Z' };
    await db.table(localTable).put(row);
    const id = await engine.enqueueOfflineOperation({ localId: payload.id, entityName, tableName, operation: 'upsert', payload: row });
    await db.syncQueue.update(id, { status, errorMessage: status === 'error' ? 'previous error' : null });
    return row;
  }
  return { db, remote, writes, control, load, processor, seed, columns };
}

async function graphTest(saleProspectColumn) {
  const f = fixture({ saleProspectColumn });
  const p = randomUUID(), v = randomUUID(), s = randomUUID(), i = randomUUID(), pay = randomUUID();
  await f.seed('prospect', 'prospects', 'prospects', { id: p, commercial_name: 'Tienda Oasis', prospectist_user_id: randomUUID(), status: 'EN_PRUEBA', first_sale_id: s, trial_started_at: '2026-10-06T20:00:00Z', trial_ends_at: '2026-11-05T20:00:00Z', visit_day: 'martes' }, 'error');
  await f.seed('visit', 'visits', 'visits', { id: v, prospect_id: p, status: 'completed' });
  await f.seed('sale', 'sales', 'sales', { id: s, visit_id: v, prospect_id: p, status: 'cobrada', total: 26 }, 'waiting_for_dependency');
  await f.seed('sale_item', 'saleItems', 'sale_items', { id: i, sale_id: s, product_id: randomUUID(), quantity: 2 });
  await f.seed('payment', 'payments', 'payments', { id: pay, visit_id: v, status: 'registrado', amount: 26 });
  const result = await f.processor.retryErroredSyncQueue();
  assert.equal(result.uploaded, 6, 'retry uploads parent, children and deferred prospect link in one run');
  assert.ok((await f.db.syncQueue.toArray()).every((row) => row.status === 'synced'));
  assert.equal(f.remote.size, 5, 'same IDs, no duplicate sales or prospects');
  const prospect = f.remote.get(`prospects:${p}`);
  assert.equal(prospect.name, 'Tienda Oasis');
  assert.equal(prospect.first_sale_id, s);
  assert.equal(prospect.trial_ends_at, '2026-11-05T20:00:00Z');
  assert.equal(f.remote.get(`payments:${pay}`).status, 'capturado');
  assert.equal(f.remote.get(`sales:${s}`).status, 'capturada');
  assert.equal(f.writes[0].payload.first_sale_id, undefined, 'unacknowledged FK deferred, not deleted locally');
  const writesBefore = f.writes.length;
  await f.processor.processSyncQueue();
  assert.equal(f.writes.length, writesBefore, 'repeated sync is idempotent');
}

async function productPatchTest() {
  const product = fixture();
  const productId = randomUUID();
  const productOriginal = { id: productId, name: 'Papa Natural 50g', sku: 'PAP-NAT-50', current_stock: 55, cost_price: 8.5, sale_price: 13, owner_operator_id: randomUUID(), is_active: true };
  product.remote.set(`products:${productId}`, productOriginal);
  await product.db.products.put({ ...productOriginal, local_id: productId, remote_id: productId, current_stock: 9, sync_status: 'synced' });
  const productEngine = product.load('@/lib/offline/sync-engine');
  await productEngine.enqueueOfflineOperation({ localId: productId, entityName: 'product', tableName: 'products', operation: 'update', payload: { id: productId, is_active: false } });
  await productEngine.enqueueOfflineOperation({ localId: productId, entityName: 'product', tableName: 'products', operation: 'update', payload: { id: productId, sale_price: 14 } });
  const productQueue = await product.db.syncQueue.toArray();
  assert.equal(productQueue.length, 1);
  assert.equal(productQueue[0].payload.is_active, false);
  assert.equal(productQueue[0].payload.current_stock, undefined, 'offline patches exclude stale cached stock');
  await product.processor.processSyncQueue();
  assert.equal(product.remote.get(`products:${productId}`).current_stock, 55);
  assert.equal(product.remote.get(`products:${productId}`).name, productOriginal.name);
  assert.equal(product.remote.get(`products:${productId}`).is_active, false);
  assert.equal(product.remote.get(`products:${productId}`).sale_price, 14);
  assert.deepEqual(Object.keys(product.writes[0].payload).sort(), ['id', 'is_active', 'sale_price']);
  const pendingProduct = fixture();
  const pendingProductId = randomUUID();
  await pendingProduct.seed('product', 'products', 'products', { ...productOriginal, id: pendingProductId });
  await pendingProduct.load('@/lib/offline/sync-engine').enqueueOfflineOperation({ localId: pendingProductId, entityName: 'product', tableName: 'products', operation: 'update', payload: { id: pendingProductId, is_active: false } });
  assert.equal((await pendingProduct.db.syncQueue.toArray())[0].operation, 'upsert', 'new offline products remain insertable');
  await pendingProduct.processor.processSyncQueue();
  assert.equal(pendingProduct.remote.get(`products:${pendingProductId}`).name, productOriginal.name);
  assert.equal(pendingProduct.remote.get(`products:${pendingProductId}`).is_active, false);
  const damagedProduct = fixture();
  damagedProduct.remote.set(`products:${productId}`, productOriginal);
  await damagedProduct.seed('product', 'products', 'products', { id: productId, name: '', sku: '', current_stock: 0 });
  await damagedProduct.processor.processSyncQueue();
  assert.equal(damagedProduct.writes.length, 0, 'legacy blank updates cannot erase recovered products');
  assert.equal(damagedProduct.remote.get(`products:${productId}`).current_stock, 55);
  assert.equal((await damagedProduct.db.syncQueue.toArray())[0].status, 'error');
}

async function inventoryRequeueTest() {
  const movement = (f, status = 'pending', withStore = true) => {
    const id = randomUUID();
    return { id, local_id: id, seller_id: f.control.userId, product_id: randomUUID(),
      ...(withStore ? { store_id: randomUUID() } : {}), quantity: -2, reason: 'SALIDA_VENTA_VENDEDOR',
      sync_status: status, created_at: '2026-12-08T18:00:00Z', updated_offline_at: '2026-12-08T18:00:00Z' };
  };
  for (const status of ['pending', 'error']) {
    const f = fixture(), row = movement(f, status);
    await f.db.inventory.put(row); // Intentionally no outbox entry: reproduce the lost queue.
    await f.processor.processSyncQueue();
    const queue = await f.db.syncQueue.toArray();
    assert.equal(queue.length, 1, 'inventory orphan ' + status + ' with store must enter the queue exactly once');
    assert.equal(queue[0].entityName, 'inventory');
    assert.equal(queue[0].tableName, 'movements');
    assert.equal(queue[0].localId, row.local_id);
    assert.equal(queue[0].actorUserId, f.control.userId);
    assert.equal(queue[0].status, 'synced');
    assert.equal(f.writes.length, 1);
    assert.equal(f.writes[0].table, 'movements');
    assert.equal(f.writes[0].payload.id, row.id);
    assert.equal(f.writes[0].payload.store_id, row.store_id);
    assert.equal(f.writes[0].payload.quantity, row.quantity);
    assert.equal((await f.db.inventory.get(row.id)).quantity, row.quantity);
    await f.processor.processSyncQueue();
    assert.equal((await f.db.syncQueue.toArray()).length, 1, 'a repeated sync keeps one queue record');
    assert.equal(f.writes.length, 1, 'a repeated sync never inserts the movement twice');
  }
  for (const status of ['pending', 'error', 'waiting_for_dependency', 'syncing']) {
    const f = fixture(), row = movement(f, status);
    await f.seed('inventory', 'inventory', 'movements', row, status);
    const original = (await f.db.syncQueue.toArray())[0];
    await f.processor.processSyncQueue();
    const queue = await f.db.syncQueue.toArray();
    assert.equal(queue.length, 1, 'an existing ' + status + ' inventory entry is not duplicated');
    assert.equal(queue[0].id, original.id);
    assert.equal(queue[0].localId, row.local_id);
  }
  {
    const f = fixture(), row = movement(f, 'synced');
    await f.db.inventory.put(row);
    await f.processor.processSyncQueue();
    assert.equal((await f.db.syncQueue.toArray()).length, 0, 'acknowledged inventory is not queued again');
    assert.equal(f.writes.length, 0);
    assert.deepEqual(await f.db.inventory.get(row.id), row);
  }
  for (const status of ['pending', 'error']) {
    const f = fixture(), row = { ...movement(f, status, false), quantity: 18, reason: 'AJUSTE_CARGA_LOCAL' };
    await f.db.inventory.put(row);
    await f.processor.processSyncQueue();
    await f.processor.processSyncQueue();
    assert.equal((await f.db.syncQueue.toArray()).length, 0, 'inventory without a store stays out of the queue');
    assert.equal(f.writes.length, 0);
    assert.deepEqual(await f.db.inventory.get(row.id), row, 'local-only stock/load rows stay unchanged');
  }
  {
    const f = fixture(), row = movement(f, 'pending', false);
    await f.seed('inventory', 'inventory', 'movements', row);
    await f.processor.processSyncQueue();
    assert.equal(f.writes.length, 0, 'the existing sendRecord guard still rejects missing store references');
    const queue = await f.db.syncQueue.toArray();
    assert.equal(queue.length, 1);
    assert.equal(queue[0].status, 'error');
    assert.match(queue[0].errorMessage, /referencia necesaria/);
    assert.equal((await f.db.inventory.get(row.id)).quantity, row.quantity);
  }
  console.log('PASS: inventory requeue recovers pending/error store movements once, preserves existing queue identities and synced rows, and leaves local-only inventory unchanged.');
}

async function main() {
  await inventoryRequeueTest();
  await productPatchTest();
  await graphTest(false);
  await graphTest(true);
  const f = fixture({ deniedTable: 'prospects' });
  const id = randomUUID();
  await f.seed('prospect', 'prospects', 'prospects', { id, commercial_name: 'Blocked' }, 'error');
  await f.processor.processSyncQueue();
  assert.equal((await f.db.syncQueue.toArray())[0].status, 'error', 'automatic recovery does not hide permanent errors');
  await f.processor.retryErroredSyncQueue();
  assert.equal((await f.db.syncQueue.toArray())[0].status, 'error');
  assert.equal((await f.db.syncQueue.toArray())[0].retryCount, 1, 'failed retries are attempted once per run');
  assert.equal((await f.db.prospects.get(id)).commercial_name, 'Blocked', 'failed upload keeps phone data');
  const expired = fixture({ schemaFailure: true });
  await expired.seed('prospect', 'prospects', 'prospects', { id: randomUUID(), commercial_name: 'Expired session' });
  await expired.processor.processSyncQueue();
  assert.equal(expired.writes.length, 0, 'auth failure cannot become an empty acknowledged payload');
  assert.equal((await expired.db.syncQueue.toArray())[0].status, 'pending', 'expired token remains retryable after session refresh');
  const cache = f.load('@/lib/offline/localProspectRepository');
  await cache.cacheRemoteProspects([{ id, commercial_name: 'Older server name' }]);
  assert.equal((await f.db.prospects.get(id)).commercial_name, 'Blocked');
  const interrupted = fixture({ deniedTable: 'sales', saleProspectColumn: true });
  const p = randomUUID(), s = randomUUID(), v = randomUUID();
  await interrupted.seed('prospect', 'prospects', 'prospects', { id: p, commercial_name: 'Recoverable', first_sale_id: s });
  await interrupted.seed('visit', 'visits', 'visits', { id: v, prospect_id: p });
  await interrupted.seed('sale', 'sales', 'sales', { id: s, prospect_id: p, visit_id: v, total: 13 });
  await interrupted.processor.processSyncQueue();
  assert.equal((await interrupted.db.prospects.get(p)).sync_status, 'pending', 'deferred FK stays pending if the sale fails');
  await interrupted.load('@/lib/offline/localProspectRepository').cacheRemoteProspects([{ ...interrupted.remote.get(`prospects:${p}`), first_sale_id: null }]);
  assert.equal((await interrupted.db.prospects.get(p)).first_sale_id, s, 'partial remote prospect cannot erase the first-sale link');
  interrupted.control.deniedTable = null;
  await interrupted.processor.retryErroredSyncQueue();
  assert.equal(interrupted.remote.get(`prospects:${p}`).first_sale_id, s);
  assert.ok((await interrupted.db.syncQueue.toArray()).every((row) => row.status === 'synced'));
  const activityCache = interrupted.load('@/lib/offline/sharedCommercialData');
  await interrupted.db.sales.update(s, { sync_status: 'pending', total: 39 });
  await activityCache.cacheRemoteActivityRows('sales', [{ id: s, total: 13 }]);
  assert.equal((await interrupted.db.sales.get(s)).total, 39, 'downloading sales preserves pending local edits');
  const newId = randomUUID();
  await activityCache.cacheRemoteActivityRows('sales', [{ id: newId, total: 26 }]);
  assert.equal((await interrupted.db.sales.get(newId)).sync_status, 'synced', 'remote activity is cached as acknowledged, not re-uploaded');
  const noRow = fixture();
  const missingId = randomUUID();
  await noRow.seed('prospect', 'prospects', 'prospects', { id: missingId, remote_id: missingId, commercial_name: 'Invisible update' });
  await noRow.db.syncQueue.update(1, { operation: 'update' });
  await noRow.processor.processSyncQueue();
  assert.equal((await noRow.db.syncQueue.get(1)).status, 'error', 'zero-row updates cannot be falsely acknowledged');
  const concurrent = fixture();
  const editId = randomUUID();
  await concurrent.seed('prospect', 'prospects', 'prospects', { id: editId, commercial_name: 'Original' });
  concurrent.control.afterWrite = async () => {
    concurrent.control.afterWrite = null;
    await concurrent.db.prospects.update(editId, { commercial_name: 'Revised during upload', sync_status: 'pending' });
    await concurrent.load('@/lib/offline/sync-engine').enqueueOfflineOperation({ localId: editId, entityName: 'prospect', tableName: 'prospects', operation: 'upsert', payload: await concurrent.db.prospects.get(editId) });
  };
  await concurrent.processor.processSyncQueue();
  assert.equal((await concurrent.db.prospects.get(editId)).sync_status, 'pending', 'edits made in flight remain pending');
  await concurrent.processor.processSyncQueue();
  assert.equal(concurrent.remote.get(`prospects:${editId}`).name, 'Revised during upload');
  assert.equal(concurrent.remote.size, 1);
  const duplicated = fixture();
  const visit = randomUUID(), saleA = randomUUID(), saleB = randomUUID(), product = randomUUID();
  await duplicated.seed('visit', 'visits', 'visits', { id: visit });
  await duplicated.seed('sale', 'sales', 'sales', { id: saleA, visit_id: visit, total: 26 });
  await duplicated.seed('sale', 'sales', 'sales', { id: saleB, visit_id: visit, total: 26 });
  await duplicated.seed('sale_item', 'saleItems', 'sale_items', { id: randomUUID(), sale_id: saleA, product_id: product, quantity: 2 });
  await duplicated.seed('sale_item', 'saleItems', 'sale_items', { id: randomUUID(), sale_id: saleB, product_id: product, quantity: 2 });
  await duplicated.processor.processSyncQueue();
  assert.equal([...duplicated.remote.keys()].filter(key => key.startsWith('sales:')).length, 1, 'two sale IDs for a single visit converge');
  assert.equal([...duplicated.remote.keys()].filter(key => key.startsWith('sale_items:')).length, 1, 'product lines also converge after remapping their parent');
  const repaired = fixture();
  const dead = randomUUID(), live = randomUUID();
  repaired.remote.set(`sales:${dead}`, { id: dead, visit_id: visit, deleted_at: '2026-10-07T10:00:00Z', superseded_by: live });
  repaired.remote.set(`sales:${live}`, { id: live, visit_id: visit, total: 26 });
  await repaired.seed('sale', 'sales', 'sales', { id: dead, visit_id: visit, total: 26 });
  await repaired.processor.processSyncQueue();
  assert.equal(repaired.writes.length, 0, 'retrying a repaired sale does not resurrect it');
  assert.equal((await repaired.db.sales.get(dead)).remote_id, live, 'the phone receives the canonical sale ID');
  const documents = fixture({ documentColumns: true });
  const retiredId = randomUUID(), canonicalId = randomUUID();
  const evidence = { seller_flow_remission_printed_at: '2026-10-06T23:00:00Z', seller_flow_remission_hash: 'actual-printed-content',
    seller_flow_receipt_printed_at: '2026-10-06T23:01:00Z', seller_flow_receipt_print_channel: 'rawbt' };
  documents.remote.set(`sales:${retiredId}`, { id: retiredId, visit_id: visit, deleted_at: '2026-10-07T10:00:00Z', superseded_by: canonicalId });
  documents.remote.set(`sales:${canonicalId}`, { id: canonicalId, visit_id: visit, total: 156, status: 'capturada' });
  await documents.db.sales.put({ id: retiredId, local_id: retiredId, remote_id: retiredId, seller_id: documents.control.userId, sync_status: 'synced', visit_id: visit, total: 312, ...evidence });
  await documents.load('@/lib/offline/sharedCommercialData').cacheRemoteActivityRows('sales', [{ ...documents.remote.get(`sales:${retiredId}`),
    seller_flow_remission_printed_at: null, seller_flow_remission_hash: null, seller_flow_receipt_printed_at: null, seller_flow_receipt_print_channel: null }]);
  assert.equal((await documents.db.sales.get(retiredId)).seller_flow_remission_hash, evidence.seller_flow_remission_hash, 'downloading null remote fields cannot erase phone print evidence');
  await documents.processor.processSyncQueue();
  assert.equal(documents.writes.length, 1);
  assert.deepEqual(documents.writes[0].payload, evidence, 'recovery writes document fields only, never the old financial header');
  assert.equal(documents.writes[0].id, canonicalId);
  assert.equal(documents.remote.get(`sales:${canonicalId}`).total, 156);
  assert.equal(documents.remote.get(`sales:${retiredId}`).superseded_by, canonicalId);
  await documents.processor.processSyncQueue();
  assert.equal(documents.writes.length, 1, 'recovery is acknowledged and does not repeat');
  const missingDocumentsSchema = fixture();
  await missingDocumentsSchema.db.sales.put({ id: live, local_id: live, remote_id: live, seller_id: missingDocumentsSchema.control.userId, sync_status: 'synced', ...evidence });
  missingDocumentsSchema.remote.set(`sales:${live}`, { id: live, total: 156 });
  await missingDocumentsSchema.processor.processSyncQueue();
  assert.equal(missingDocumentsSchema.writes.length, 0);
  assert.equal((await missingDocumentsSchema.db.syncQueue.toArray())[0].status, 'error', 'missing document columns must never be falsely acknowledged');
  const newDocuments = fixture({ documentColumns: true });
  await newDocuments.seed('visit', 'visits', 'visits', { id: visit });
  await newDocuments.seed('sale', 'sales', 'sales', { id: live, visit_id: visit, total: 156, ...evidence });
  await newDocuments.processor.processSyncQueue();
  assert.equal(newDocuments.remote.get(`sales:${live}`).seller_flow_receipt_printed_at, evidence.seller_flow_receipt_printed_at, 'new print evidence is uploaded with the sale');
  const unknownDocuments = fixture({ documentColumns: true });
  await unknownDocuments.db.sales.put({ id: live, local_id: live, remote_id: live, sync_status: 'synced', total: 156 });
  await unknownDocuments.processor.processSyncQueue();
  assert.equal(unknownDocuments.writes.length, 0, 'sales and payments alone cannot invent print confirmation');
  const route = fixture();
  const execution = randomUUID(), routeId = randomUUID(), seller = randomUUID();
  await route.db.routeExecutions.put({ id: execution, local_id: execution, route_id: routeId, seller_id: seller,
    status: 'active', started_at: '2026-10-06T21:00:00Z', completed_at: null, sync_status: 'synced' });
  await route.load('@/lib/offline/localRouteRepository').saveCachedRouteProgress(routeId, seller, null);
  assert.equal((await route.db.routeExecutions.get(execution)).status, 'active', 'the last store cannot finish the working journey');
  assert.equal((await route.db.routeExecutions.get(execution)).completed_at, null);
  assert.equal((await route.db.syncQueue.toArray()).length, 1, 'route progress is durably queued');
  const late = fixture();
  const closedId = randomUUID(), oldId = randomUUID();
  late.remote.set(`route_executions:${closedId}`, { id: closedId, route_id: routeId, seller_id: seller,
    status: 'completed', started_at: '2026-10-06T21:07:57Z', completed_at: '2026-10-07T03:30:00Z' });
  await late.seed('route_execution', 'routeExecutions', 'route_executions', { id: oldId, route_id: routeId, seller_id: seller,
    status: 'active', started_at: '2026-10-06T21:26:00Z', completed_at: null });
  await late.processor.processSyncQueue();
  assert.equal(late.writes.length, 0, 'old queued route activity cannot reopen the confirmed execution');
  assert.equal((await late.db.routeExecutions.get(oldId)).status, 'completed');
  assert.equal((await late.db.routeExecutions.get(oldId)).completed_at, '2026-10-07T03:30:00Z');
  await late.seed('route_execution', 'routeExecutions', 'route_executions', { id: randomUUID(), route_id: routeId, seller_id: seller,
    status: 'active', started_at: '2026-10-07T17:00:00Z', completed_at: null });
  await late.processor.processSyncQueue();
  assert.equal(late.writes.length, 1, 'a genuinely new execution after the old closing remains allowed');
  console.log('PASS: first-sale dependency graphs on both schemas, real retries, idempotency, visible errors, expired sessions and preservation of pending phone data.');
}
module.exports = { fixture };
if (require.main === module) main().catch((error) => { console.error(error); process.exitCode = 1; });
