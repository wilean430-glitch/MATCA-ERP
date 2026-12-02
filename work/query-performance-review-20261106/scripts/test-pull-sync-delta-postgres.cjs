const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const root = path.resolve(__dirname, '..');
const migrationPath = 'supabase/migrations/20261015144603_pull_sync_delta.sql';
const sqlFile = file => fs.readFileSync(path.join(root, file), 'utf8');
const tables = [
  'products', 'stores', 'operators', 'user_operator_memberships', 'operator_products',
  'operator_inventory_stock', 'commercial_agreements', 'settlements', 'settlement_items',
  'prospects', 'prospect_followups', 'route_assignments', 'route_stores', 'sales', 'sale_items',
  'payments', 'visits', 'seller_journeys', 'route_executions', 'change_headers', 'change_items',
  'movements', 'seller_loads', 'seller_load_items', 'route_closures', 'route_closure_items',
  'route_receptions', 'route_reception_items', 'prospectist_commission_payments',
  'smart_production_orders', 'smart_production_order_items', 'route_load_proposals',
  'route_load_proposal_items', 'warehouse_orders', 'warehouse_movements',
];
const planning = tables.slice(-6);
const key = row => `${row.table}:${row.id}`;
const known = snapshot => snapshot.changes.map(({ table, id, hash }) => ({ table, id, hash }));

async function run() {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  const op = randomUUID(), foreignOp = randomUUID();
  const seller = randomUUID(), colleague = randomUUID(), foreign = randomUUID();
  const admin = randomUUID(), supervisor = randomUUID(), production = randomUUID(), partner = randomUUID();
  const retired = randomUUID(), inactive = randomUUID(), noRole = randomUUID();
  const schema = JSON.parse(sqlFile('scripts/fixtures/public-schema-20261010.json'));
  const migration = sqlFile(migrationPath);
  let checks = 0;
  const check = message => { checks++; console.log('PASS: ' + message); };
  async function actor(id, role = 'authenticated') {
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id || '']);
    await db.exec('set role ' + role);
  }
  const pull = async (k = [], team = false, plan = false) => (await db.query(
    'select public.pull_sync_delta($1::jsonb,$2,$3) result', [JSON.stringify(k), team, plan])).rows[0].result;
  const insert = async (table, row) => {
    assert.ok([...tables, 'roles', 'user_roles', 'user_profiles', 'routes', 'load_plans', 'store_locations'].includes(table));
    const record = { id: randomUUID(), ...row };
    await db.query(`insert into public.${table}(${Object.keys(record).join(',')}) values(${Object.keys(record).map((_, i) => '$' + (i + 1)).join(',')})`, Object.values(record));
    return record;
  };
  const entry = (snapshot, table, id) => snapshot.changes.find(r => r.table === table && (!id || r.id === id));
  const has = (snapshot, table, id) => !!entry(snapshot, table, id);
  async function validate(snapshot, k = []) {
    assert.deepEqual(Object.keys(snapshot).sort(), ['protocol', 'complete', 'scope', 'snapshotAt', 'changes', 'removed', 'totalRows'].sort());
    assert.equal(snapshot.protocol, 1);
    assert.equal(snapshot.complete, true);
    assert.ok(Number.isFinite(Date.parse(snapshot.snapshotAt)));
    const state = new Map(k.map(r => [key(r), r.hash]));
    const clientKeys = new Set(state.keys());
    const seen = new Set();
    for (const change of snapshot.changes) {
      assert.ok(tables.includes(change.table));
      assert.deepEqual(Object.keys(change).sort(), ['table', 'id', 'hash', 'row'].sort());
      assert.equal(change.row.id, change.id);
      assert.match(change.hash, /^[0-9a-f]{32}$/);
      assert.ok(!seen.has(key(change)));
      seen.add(key(change));
      state.set(key(change), change.hash);
    }
    for (const removed of snapshot.removed) {
      assert.deepEqual(Object.keys(removed).sort(), ['id', 'table']);
      assert.ok(clientKeys.has(key(removed)), 'removal must be supplied by client');
      assert.ok(!seen.has(key(removed)));
      seen.add(key(removed));
      state.delete(key(removed));
    }
    assert.equal(state.size, snapshot.totalRows);
  }
  // Capture existing definitions so this migration cannot silently replace a
  // business function, constraint, trigger, relation, policy, or table grant.
  const catalog = async () => (await db.query(`select jsonb_build_object(
    'relations',(select jsonb_agg(to_jsonb(c) order by c.oid) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'),
    'constraints',(select jsonb_agg(to_jsonb(c) order by c.oid) from pg_constraint c join pg_namespace n on n.oid=c.connamespace where n.nspname='public'),
    'policies',(select jsonb_agg(to_jsonb(p) order by p.tablename,p.policyname) from pg_policies p where schemaname='public'),
    'triggers',(select jsonb_agg(to_jsonb(t) order by t.oid) from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'),
    'functions',(select jsonb_agg(to_jsonb(p) order by p.oid) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','sync_private') and p.proname<>'pull_sync_delta')
  ) result`)).rows[0].result;
  try {
    await db.exec(`create role authenticated; create role anon; create schema auth; create schema sync_private;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      grant usage on schema auth,sync_private to authenticated;`);
    for (const table of schema) {
      await db.exec(`create table public."${table.name}"(${table.columns.map(c => `"${c.name}" ${c.type}${c.name === 'id' ? ' primary key' : ''}`).join(',')});
        alter table public."${table.name}" enable row level security;`);
    }
    await db.exec(`create function sync_private.has_role(allowed_names text[]) returns boolean language sql stable security definer set search_path='' as
      $$ select exists(select 1 from public.user_roles ur join public.roles r on r.id=ur.role_id
        where ur.user_id=auth.uid() and ur.deleted_at is null and r.deleted_at is null and r.name=any(allowed_names)) $$;`);
    // Use the real warehouse DDL/policies and real profile policy migration.
    const operational = sqlFile('supabase/migrations/20261010081047_sync_operational_contract.sql');
    await db.exec(operational.slice(0, operational.indexOf('create or replace function public.apply_warehouse_batch')) + '\ncommit;');
    await db.exec(sqlFile('supabase/migrations/20261010082229_sync_profile_permissions.sql'));
    await db.exec(sqlFile('supabase/migrations/20261010084835_sync_shared_planning.sql'));
    await db.exec(`alter table public.warehouse_movements add column notes text;
      alter table public.route_receptions add column inventory_returned_at timestamptz, add column inventory_closed_through_at timestamptz;`);
    // The schema fixture contains columns/RLS flags, not pre-Stage-3 policies.
    // Restore the SELECT policies needed by these fixtures; Stage-3 restrictive
    // boundaries remain the actual migration's, including active-profile checks.
    const legacy = {
      operators: 'active and sync_private.is_member(id)',
      user_operator_memberships: 'user_id=auth.uid()',
      stores: 'sync_private.is_member(owner_operator_id)',
      routes: 'sync_private.is_member(owner_operator_id)',
      operator_products: 'active and sync_private.is_member(operator_id)',
      operator_inventory_stock: 'sync_private.is_member(owner_operator_id) or sync_private.is_member(custodian_operator_id)',
      commercial_agreements: 'sync_private.is_member(owner_operator_id) or sync_private.is_member(seller_operator_id)',
      settlements: 'sync_private.is_member(owner_operator_id) or sync_private.is_member(seller_operator_id)',
      settlement_items: 'exists(select 1 from public.settlements s where s.id=settlement_id)',
      prospects: "prospectist_user_id=auth.uid() or sync_private.has_role(array['Administrador','Supervisor'])",
      prospect_followups: "exists(select 1 from public.prospects p where p.id=prospect_id and p.prospectist_user_id=auth.uid()) or sync_private.has_role(array['Administrador','Supervisor'])",
      route_stores: 'exists(select 1 from public.routes r where r.id=route_id)',
      seller_journeys: 'sync_private.can_read_user(seller_id)',
      route_executions: 'sync_private.can_read_user(seller_id)',
      route_closures: 'sync_private.can_read_user(seller_id)',
      route_closure_items: 'exists(select 1 from public.route_closures c where c.id=route_closure_id)',
      route_receptions: 'exists(select 1 from public.route_closures c where c.id=route_closure_id)',
      route_reception_items: 'exists(select 1 from public.route_receptions r where r.id=route_reception_id)',
      prospectist_commission_payments: "user_id=auth.uid() or sync_private.has_role(array['Administrador','Supervisor'])",
      load_plans: 'sync_private.can_read_user(seller_id)',
    };
    for (const [table, predicate] of Object.entries(legacy)) {
      await db.exec(`create policy fixture_legacy_read on public.${table} for select to authenticated using(${predicate})`);
    }
    for (const table of schema) {
      await db.exec(`create policy fixture_admin on public."${table.name}" for select to authenticated using(sync_private.has_role(array['Administrador']));
        grant select on public."${table.name}" to authenticated;`);
    }
    await insert('operators', { id: op, code: 'MATCA', name: 'Local', active: true });
    await insert('operators', { id: foreignOp, code: 'OTHER', name: 'Foreign', active: true });
    for (const [user, role, operator, active] of [
      [seller, 'Prospector', op, true], [colleague, 'Vendedor', op, true], [foreign, 'Vendedor', foreignOp, true],
      [admin, 'Administrador', op, true], [supervisor, 'Supervisor', op, true],
      [production, 'Produccion', op, true], [partner, 'Socio', op, true],
      [retired, 'RetiredRole', op, true], [inactive, 'Vendedor', op, false], [noRole, null, op, true],
    ]) {
      await db.query('insert into auth.users values($1)', [user]);
      await insert('user_profiles', { user_id: user, is_active: active });
      await insert('user_operator_memberships', { user_id: user, operator_id: operator, active: true, is_primary: true });
      if (role) {
        const r = await insert('roles', { name: role });
        await insert('user_roles', { user_id: user, role_id: r.id });
      }
    }
    async function seed(user, operator) {
      const product = await insert('products', { owner_operator_id: operator, name: 'Product', sku: user, sale_price: 12 });
      const store = await insert('stores', { owner_operator_id: operator, name: 'Store' });
      const location = await insert('store_locations', { store_id: store.id, address: 'Address', is_primary: true });
      const route = await insert('routes', { owner_operator_id: operator, seller_id: user, name: 'Route', is_active: true });
      const assignment = await insert('route_assignments', { route_id: route.id, user_id: user, is_active: true });
      const stop = await insert('route_stores', { route_id: route.id, store_id: store.id, is_active: true, sequence: 1 });
      const catalog = await insert('operator_products', { operator_id: operator, product_id: product.id, active: true });
      const stock = await insert('operator_inventory_stock', { owner_operator_id: operator, custodian_operator_id: operator, product_id: product.id, quantity: 10 });
      const agreement = await insert('commercial_agreements', { owner_operator_id: operator, seller_operator_id: operator, product_id: product.id, active: true });
      const settlement = await insert('settlements', { owner_operator_id: operator, seller_operator_id: operator });
      const settlementItem = await insert('settlement_items', { settlement_id: settlement.id, product_id: product.id, quantity: 2 });
      const prospect = await insert('prospects', { prospectist_user_id: user, name: 'Prospect', store_id: store.id });
      const followup = await insert('prospect_followups', { prospect_id: prospect.id, assigned_user_id: user, observations: 'Followup' });
      const visit = await insert('visits', { seller_id: user, operator_id: operator, store_id: store.id, route_id: route.id });
      const sale = await insert('sales', { seller_id: user, seller_operator_id: operator, store_id: store.id, visit_id: visit.id, total: 24 });
      const saleItem = await insert('sale_items', { sale_id: sale.id, product_id: product.id, quantity: 2 });
      const payment = await insert('payments', { seller_id: user, store_id: store.id, visit_id: visit.id, amount: 24 });
      const journey = await insert('seller_journeys', { seller_id: user, operator_id: operator, route_id: route.id });
      const execution = await insert('route_executions', { seller_id: user, operator_id: operator, route_id: route.id });
      const change = await insert('change_headers', { seller_id: user, store_id: store.id, visit_id: visit.id });
      const changeItem = await insert('change_items', { change_id: change.id, product_id: product.id, quantity: 1 });
      const movement = await insert('movements', { seller_id: user, product_id: product.id, quantity: 3, reason: 'LEGACY_LOAD' });
      const plan = await insert('load_plans', { seller_id: user, route_id: route.id });
      const load = await insert('seller_loads', { seller_id: user, operator_id: operator, load_plan_id: plan.id, route_plan_id: randomUUID() });
      const loadItem = await insert('seller_load_items', { seller_load_id: load.id, product_id: product.id, received_quantity: 3 });
      const closure = await insert('route_closures', { seller_id: user, operator_id: operator, route_id: route.id, seller_load_id: load.id });
      const closureItem = await insert('route_closure_items', { route_closure_id: closure.id, product_id: product.id, counted_quantity: 1 });
      const reception = await insert('route_receptions', { route_closure_id: closure.id, supervisor_id: supervisor });
      const receptionItem = await insert('route_reception_items', { route_reception_id: reception.id, product_id: product.id, received_quantity: 1 });
      const commission = await insert('prospectist_commission_payments', { user_id: user, paid_amount: 8 });
      const productionOrder = await insert('smart_production_orders', { operator_id: operator, order_number: randomUUID(), date: '2026-10-15', status: 'pending', responsible: 'QA', created_by: 'QA', created_by_user: user });
      const productionItem = await insert('smart_production_order_items', { production_order_id: productionOrder.id, product_id: product.id, product_name: 'Product', suggested_quantity: 1, demand_suggested_quantity: 1, stock_at_planning: 1, produced_quantity: 0 });
      const proposal = await insert('route_load_proposals', { production_order_id: productionOrder.id, route_id: route.id, route_name: 'Route', priority: 'HIGH', status: 'draft' });
      const proposalItem = await insert('route_load_proposal_items', { proposal_id: proposal.id, product_id: product.id, product_name: 'Product', suggested_quantity: 1, assigned_quantity: 0, pending_quantity: 1 });
      const warehouse = await insert('warehouse_orders', { kind: 'purchase', operator_id: operator, created_by: user, document: { status: 'draft' } });
      const warehouseMovement = await insert('warehouse_movements', { batch_id: warehouse.id, product_id: product.id, operator_id: operator, delta: 1, actor_user_id: user, reason: 'QA' });
      return { product, store, location, route, assignment, stop, catalog, stock, agreement, settlement, settlementItem, prospect, followup,
        visit, sale, saleItem, payment, journey, execution, change, changeItem, movement, plan, load, loadItem,
        closure, closureItem, reception, receptionItem, commission, productionOrder, productionItem, proposal, proposalItem, warehouse, warehouseMovement };
    }
    const own = await seed(seller, op), team = await seed(colleague, op), outside = await seed(foreign, foreignOp);
    const before = await catalog();
    await db.exec(migration);
    assert.deepEqual(await catalog(), before);
    const metadata = (await db.query("select prosecdef,provolatile,proconfig from pg_proc where oid='public.pull_sync_delta(jsonb,boolean,boolean)'::regprocedure")).rows[0];
    assert.equal(metadata.prosecdef, false);
    assert.equal(metadata.provolatile, 's', 'STABLE keeps the calling SQL statement snapshot and prohibits DML');
    assert.ok(metadata.proconfig.includes('row_security=on'));
    assert.ok(metadata.proconfig.includes('search_path=""'));
    assert.equal((migration.match(/\bexecute\s+\$query\$/gi) || []).length, 1);
    assert.doesNotMatch(migration, /security definer|updated_at\s*[><=]|\b(limit|offset)\s+\d/i);
    check('one STABLE SECURITY INVOKER RPC; existing definitions/grants/constraints preserved');

    await actor(seller, 'anon');
    await assert.rejects(pull(), { code: '42501' });
    for (const user of [null, noRole, inactive, retired]) {
      await actor(user);
      await assert.rejects(pull(), { code: '42501' });
    }
    for (const user of [seller, colleague, partner, production]) {
      await actor(user);
      await assert.rejects(pull([], true), { code: '42501' });
    }
    for (const user of [seller, colleague, supervisor, partner]) {
      await actor(user);
      await assert.rejects(pull([], false, true), { code: '42501' });
      await pull();
    }
    await actor(production);
    assert.ok(has(await pull([], false, true), 'warehouse_orders', own.warehouse.id));
    await actor(admin);
    const all = await pull([], true, true);
    await validate(all);
    assert.deepEqual([...new Set(all.changes.map(r => r.table))].sort(), [...tables].sort());
    assert.equal(all.scope.userId, admin);
    assert.deepEqual(all.scope, { userId: admin, includeTeam: true, includePlanning: true });
    for (const row of all.changes) assert.ok(!Object.values(outside).some(r => r.id === row.id), 'admin still obeys explicit membership scope');
    check('all 35 sources; six roles, active profile/role gate, team/planning gates and anonymous denial');

    await actor(admin, 'postgres');
    await db.exec(sqlFile('supabase/migrations/20261015161914_sync_device_health.sql'));
    await db.exec(sqlFile('supabase/migrations/20261015222202_operational_monitor_snapshot.sql'));
    await db.exec(sqlFile('supabase/migrations/20261016031729_field_location_monitoring.sql'));
    const monitor = async expected => (await db.query('select public.operational_monitor_snapshot($1) result', [expected])).rows[0].result;
    for (const user of [admin, supervisor]) {
      await actor(user);
      await db.exec('begin read only');
      const view = await monitor(user);
      await db.exec('commit');
      assert.equal(view.protocol, 1); assert.equal(view.complete, true); assert.equal(view.userId, user);
      assert.deepEqual(view.workers.map(w => w.id).sort(), [seller, colleague].sort());
      assert.ok(view.workers.every(w => w.roles.length && !('phone' in w) && !('email' in w)));
      assert.ok(view.rows.some(e => e.table === 'sales' && e.id === own.sale.id));
      assert.ok(!view.rows.some(e => Object.values(outside).some(r => r.id === e.id)));
      assert.ok(!view.rows.some(e => ['warehouse_orders','settlements','prospectist_commission_payments'].includes(e.table)));
      assert.deepEqual(view.devices, []);
      const live = (await db.query('select public.operational_monitor_live($1) result', [user])).rows[0].result;
      assert.deepEqual(live.workers, view.workers); assert.deepEqual(live.locations, []);
      await assert.rejects(monitor(seller), { code: '42501' }, 'expected actor bound to JWT');
    }
    for (const user of [seller, colleague, partner, production, inactive, retired, noRole]) {
      await actor(user); await assert.rejects(monitor(user), { code: '42501' });
    }
    await actor(null, 'anon'); await assert.rejects(monitor(null), { code: '42501' });
    await actor(admin, 'postgres');
    await db.query('update public.user_operator_memberships set active=false where user_id=$1', [colleague]);
    await actor(supervisor); assert.deepEqual((await monitor(supervisor)).workers.map(w => w.id), [seller]);
    await actor(admin, 'postgres');
    await db.query('update public.user_operator_memberships set active=true where user_id=$1', [colleague]);
    const monitorMeta = (await db.query("select prosecdef,provolatile,proconfig from pg_proc where oid='public.operational_monitor_snapshot(uuid)'::regprocedure")).rows[0];
    assert.equal(monitorMeta.prosecdef, false); assert.equal(monitorMeta.provolatile, 's');
    assert.ok(monitorMeta.proconfig.includes('row_security=on'));
    check('Stage 6 read-only complete monitoring, Admin/Supervisor operator boundaries, private fields excluded, JWT binding, role denial and immediate revocation');

    await actor(seller);
    const first = await pull();
    await validate(first);
    assert.equal(first.totalRows, first.changes.length);
    assert.equal(first.removed.length, 0);
    assert.ok(!first.changes.some(r => planning.includes(r.table)));
    assert.equal(entry(first, 'stores', own.store.id).row.store_locations[0].id, own.location.id);
    assert.equal(entry(first, 'route_stores', own.stop.id).row.stores.store_locations[0].id, own.location.id);
    assert.equal(entry(first, 'route_assignments', own.assignment.id).row.routes.id, own.route.id);
    assert.equal(entry(first, 'seller_loads', own.load.id).row.route_id, own.route.id);
    assert.deepEqual(entry(first, 'seller_loads', own.load.id).row.load_plans, { route_id: own.route.id });
    assert.equal(entry(first, 'operator_products', own.catalog.id).row.products.id, own.product.id);
    assert.deepEqual(Object.keys(entry(first, 'operator_inventory_stock', own.stock.id).row.products).sort(), ['name', 'sale_price', 'sku']);
    assert.equal(entry(first, 'user_operator_memberships').row.operators.id, op);
    assert.ok(first.changes.filter(r => r.table === 'user_operator_memberships').every(r => r.row.user_id === seller));
    for (const table of ['sales', 'visits', 'payments', 'seller_journeys', 'route_executions', 'seller_loads', 'route_closures', 'movements', 'change_headers']) {
      assert.ok(first.changes.filter(r => r.table === table).every(r => r.row.seller_id === seller));
    }
    assert.ok(!has(first, 'prospects', team.prospect.id));
    assert.ok(!has(first, 'route_stores', team.stop.id));
    assert.ok(!first.changes.some(r => Object.values(outside).some(o => o.id === r.id)));
    // Verify inside PostgreSQL: JS JSON numbers discard PostgreSQL numeric scale.
    const hashes = (await db.query("select e->>'hash'=md5((e->'row')::jsonb::text) ok from jsonb_array_elements(public.pull_sync_delta()->'changes') e")).rows;
    assert.ok(hashes.every(r => r.ok));
    const quiet = await pull(known(first));
    await validate(quiet, known(first));
    assert.deepEqual(quiet.changes, []);
    assert.deepEqual(quiet.removed, []);
    const defaultCall = (await db.query('select public.pull_sync_delta() result')).rows[0].result;
    assert.deepEqual(defaultCall.changes, first.changes);
    await db.exec('begin read only');
    assert.equal((await pull()).totalRows, first.totalRows);
    await db.exec('commit');
    check('fresh/quiet/default protocol; exact MD5, all nested joins and read-only transaction');

    await actor(supervisor);
    const privateScope = await pull();
    assert.ok(!has(privateScope, 'sales', own.sale.id));
    const shared = await pull([], true);
    assert.ok(has(shared, 'sales', own.sale.id));
    assert.ok(has(shared, 'sales', team.sale.id));
    assert.ok(!has(shared, 'sales', outside.sale.id));
    assert.ok(shared.changes.filter(r => r.table === 'user_operator_memberships').every(r => r.row.user_id === supervisor));
    const flagRevoke = await pull(known(shared));
    assert.ok(flagRevoke.removed.some(r => r.id === own.sale.id));
    await validate(flagRevoke, known(shared));
    await actor(admin);
    const planningRevoke = await pull(known(all), true, false);
    assert.ok(planningRevoke.removed.some(r => r.id === own.productionOrder.id));
    await validate(planningRevoke, known(all));
    check('team remains operator scoped; flag revocation removes only known rows');

    await actor(seller, 'postgres');
    await db.query('update public.store_locations set address=$1 where id=$2', ['Edited child', own.location.id]);
    await db.query('update public.products set name=$1 where id=$2', ['Edited product', own.product.id]);
    await db.query('update public.route_reception_items set received_quantity=7 where id=$1', [own.receptionItem.id]);
    await db.query('update public.change_items set quantity=9 where id=$1', [own.changeItem.id]);
    await actor(seller);
    const edited = await pull(known(first));
    assert.deepEqual(edited.changes.map(r => r.table).sort(), ['stores', 'route_stores', 'products', 'operator_products', 'operator_inventory_stock', 'route_reception_items', 'change_items'].sort());
    assert.equal(entry(edited, 'change_items').row.quantity, 9);
    assert.equal(entry(edited, 'stores').row.updated_at, entry(first, 'stores', own.store.id).row.updated_at);
    await validate(edited, known(first));
    check('child edits propagate parent hashes and timestamp-free tables without updated_at dependence');

    await actor(seller, 'postgres');
    await db.exec(`create policy fixture_hide_item on public.sale_items as restrictive for select to authenticated using(id<>'${own.saleItem.id}'::uuid)`);
    await actor(seller);
    const restricted = await pull(known(first));
    assert.ok(restricted.removed.some(r => r.id === own.saleItem.id));
    assert.ok(has(restricted, 'products', own.product.id));
    await actor(seller, 'postgres');
    await db.exec('drop policy fixture_hide_item on public.sale_items');
    await db.query('update public.user_operator_memberships set active=false where user_id=$1', [seller]);
    await actor(seller);
    const revoked = await pull(known(first));
    assert.ok(revoked.removed.some(r => r.id === own.load.id));
    assert.ok(revoked.removed.some(r => r.id === own.product.id));
    assert.ok(!revoked.changes.some(r => ['products', 'visits', 'seller_loads', 'stores', 'routes'].includes(r.table)));
    await validate(revoked, known(first));
    await actor(seller, 'postgres');
    await db.query('update public.user_operator_memberships set active=true where user_id=$1', [seller]);
    await db.query('update public.sale_items set deleted_at=now() where id=$1', [own.saleItem.id]);
    await db.query('delete from public.route_reception_items where id=$1', [own.receptionItem.id]);
    await actor(seller);
    const deleted = await pull(known(first));
    assert.ok(deleted.removed.some(r => r.id === own.saleItem.id));
    assert.ok(deleted.removed.some(r => r.id === own.receptionItem.id));
    const guessed = { table: 'sales', id: outside.sale.id, hash: '0'.repeat(32) };
    const unknown = await pull([guessed]);
    assert.deepEqual(unknown.removed, [{ table: guessed.table, id: guessed.id }]);
    assert.ok(!has(unknown, 'sales', guessed.id));
    check('RLS and membership revocations, soft/hard deletes, no enumeration beyond client-supplied IDs');

    await actor(admin, 'postgres');
    // STABLE functions see the outer statement snapshot, including authorization,
    // even when that same statement writes a source row or revokes membership.
    const insertedId = randomUUID();
    const sameStatement = (await db.query(`with inserted as (
      insert into public.products(id,owner_operator_id,name) values($1,$2,'Concurrent product') returning id
    ) select public.pull_sync_delta() result,(select count(*) from inserted) n`, [insertedId, op])).rows[0];
    assert.equal(Number(sameStatement.n), 1);
    assert.ok(!has(sameStatement.result, 'products', insertedId));
    assert.ok(has(await pull(), 'products', insertedId));
    const samePermissions = (await db.query(`with revoked as (
      update public.user_operator_memberships set active=false where user_id=$1 returning id
    ) select public.pull_sync_delta() result,(select count(*) from revoked) n`, [admin])).rows[0];
    assert.ok(has(samePermissions.result, 'products', insertedId));
    assert.ok(!has(await pull(), 'products', insertedId));
    await db.query('update public.user_operator_memberships set active=true where user_id=$1', [admin]);
    await db.query('delete from public.products where id=$1', [insertedId]);
    check('runtime SQL statement consistency for source and permission changes');

    // Null operators can only inherit an evidenced store/route operator. This
    // fallback cannot override a non-null foreign operator or bypass table RLS.
    const legacyVisit = await insert('visits', { seller_id: seller, operator_id: null, store_id: own.store.id });
    const falseVisit = await insert('visits', { seller_id: seller, operator_id: foreignOp, store_id: own.store.id });
    const legacyLoad = await insert('seller_loads', { seller_id: seller, operator_id: null, load_plan_id: own.plan.id });
    const unscopedLoad = await insert('seller_loads', { seller_id: seller, operator_id: null });
    const legacySale = await insert('sales', { seller_id: seller, seller_operator_id: null, store_id: own.store.id, visit_id: own.visit.id });
    await actor(admin);
    const legacyAdmin = await pull([], true);
    assert.ok(has(legacyAdmin, 'visits', legacyVisit.id));
    assert.ok(!has(legacyAdmin, 'visits', falseVisit.id));
    assert.ok(has(legacyAdmin, 'seller_loads', legacyLoad.id));
    assert.ok(!has(legacyAdmin, 'seller_loads', unscopedLoad.id));
    assert.ok(has(legacyAdmin, 'sales', legacySale.id));
    await actor(seller);
    assert.ok(!has(await pull(), 'visits', legacyVisit.id), 'existing can_sell(null, seller) RLS still denies legacy visit');
    assert.ok(has(await pull(), 'seller_loads', legacyLoad.id), 'legacy load policy permits owner read');
    check('historical nullable operators: evidenced fallback with existing invoker RLS preserved');

    await actor(seller);
    const valid = { table: 'products', id: own.product.id, hash: '0'.repeat(32) };
    for (const malformed of [null, {}, '[]', 1, [null], [[]], ['products'], [{}],
      [{ ...valid, table: 'routes' }], [{ ...valid, table: 'public.products' }],
      [{ ...valid, table: "products'; drop table products; --" }],
      [{ ...valid, id: "x' or true --" }], [{ ...valid, id: 3 }],
      [{ ...valid, hash: 'z'.repeat(32) }], [{ ...valid, hash: '0'.repeat(31) }],
      [{ ...valid, hash: null }], [{ ...valid, extra: true }],
      [valid, valid], [valid, { ...valid, id: valid.id.toUpperCase() }]]) {
      await assert.rejects(pull(malformed), { code: '22023' });
    }
    await assert.rejects(pull([], null), { code: '22023' });
    await assert.rejects(pull([], false, null), { code: '22023' });
    // UUIDs are PostgreSQL UUIDs, including nil/v7, not just versions 1-5.
    for (const id of ['00000000-0000-0000-0000-000000000000', '01234567-89ab-7cde-8fab-0123456789ab']) {
      assert.deepEqual((await pull([{ ...valid, id }])).removed, [{ table: valid.table, id }]);
    }
    const upper = known(await pull()).map(r => ({ ...r, id: r.id.toUpperCase(), hash: r.hash.toUpperCase() }));
    assert.deepEqual((await pull(upper)).changes, []);
    const tooMany = Array.from({ length: 50001 }, (_, i) => ({ ...valid, id: `12345678-0000-4000-8000-${String(i).padStart(12, '0')}` }));
    await assert.rejects(pull(tooMany), { code: '54000' });
    check('static whitelist, SQL injection/malformed input, canonical UUIDs, duplicate normalization and known bound');

    // Isolate budget tests with a minimal allowed source so 50,000 rows fit
    // beneath the byte cap. No persistent fixture or business schema is changed.
    await actor(admin, 'postgres');
    await db.exec('begin');
    for (const table of [...planning].reverse().concat(tables.filter(t => !planning.includes(t) && !['operators', 'user_operator_memberships'].includes(t)).reverse(), ['routes', 'store_locations', 'load_plans'])) {
      await db.exec(`delete from public.${table}`);
    }
    await db.exec('commit');
    await db.query(`insert into public.prospectist_commission_payments(id,user_id)
      select ('10000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,$1 from generate_series(1,6001) i`, [admin]);
    await actor(admin);
    const large = await pull();
    assert.equal(large.changes.filter(r => r.table === 'prospectist_commission_payments').length, 6001);
    assert.equal((await pull(known(large))).changes.length, 0);
    check('6001 rows returned completely, with a quiet follow-up');

    await actor(admin, 'postgres');
    await db.query(`insert into public.prospectist_commission_payments(id,user_id)
      select ('10000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,$1 from generate_series(6002,49998) i`, [admin]);
    await db.exec('analyze public.prospectist_commission_payments');
    // RLS was exercised above, including 6001 rows. Isolate aggregation bounds
    // from repeated fixture policy helper calls for the 50k/20MB stress cases.
    await actor(admin, 'postgres');
    console.log('Checking 50000-row snapshot and known boundaries...');
    const boundary = await pull();
    assert.equal(boundary.totalRows, 50000, '49998 payments plus operator and own membership');
    assert.equal((await pull(known(boundary))).changes.length, 0, 'known exactly 50000 accepted');
    await actor(admin, 'postgres');
    await insert('prospectist_commission_payments', { user_id: admin });
    await actor(admin, 'postgres');
    await assert.rejects(pull(known(boundary)), { code: '54000' }, 'full snapshot budget applies even to a tiny delta');
    await actor(admin, 'postgres');
    await db.exec("delete from public.prospectist_commission_payments where id::text not like '10000000-%'");
    await db.exec("delete from public.prospectist_commission_payments where id > '10000000-0000-4000-8000-000000030000'::uuid");
    await actor(admin, 'postgres');
    const replacements = Array.from({ length: 30000 }, (_, i) => ({ table: 'prospectist_commission_payments', id: `20000000-0000-4000-8000-${String(i).padStart(12, '0')}`, hash: '0'.repeat(32) }));
    const replaced = await pull(replacements);
    assert.equal(replaced.changes.length, 30002);
    assert.equal(replaced.removed.length, 30000);
    await validate(replaced, replacements);
    check('50000 full snapshot/known row boundaries; replacement output above 50000 accepted');

    await actor(admin, 'postgres');
    await db.exec('delete from public.prospectist_commission_payments');
    const payload = await insert('prospectist_commission_payments', { user_id: admin, note: 'small' });
    // One outer statement fixes statement_timestamp across the exact-boundary
    // checks. Separate queries can vary its fractional-second text by a byte.
    await db.exec(`do $quota_test$
      declare base_bytes bigint; packet jsonb; known_rows jsonb; removal_rows jsonb;
      begin
        base_bytes:=octet_length(public.pull_sync_delta()::text);
        update public.prospectist_commission_payments set note=repeat('x',(20000000-base_bytes+5)::integer) where id='${payload.id}'::uuid;
        packet:=public.pull_sync_delta();
        assert octet_length(packet::text)=20000000,'exact byte boundary accepted';
        select jsonb_agg(jsonb_build_object('table','prospectist_commission_payments','id',id,'hash',md5(to_jsonb(p)::text))) into known_rows from public.prospectist_commission_payments p;
        assert jsonb_array_length(public.pull_sync_delta(known_rows)->'changes')=2,'quiet payload still fits exactly';
        update public.prospectist_commission_payments set note=note||'x' where id='${payload.id}'::uuid;
        select jsonb_agg(jsonb_build_object('table','prospectist_commission_payments','id',id,'hash',md5(to_jsonb(p)::text))) into known_rows from public.prospectist_commission_payments p;
        begin perform public.pull_sync_delta(known_rows); raise exception 'Oversize quiet source must fail'; exception when sqlstate '54000' then null; end;
        update public.prospectist_commission_payments set note=left(note,length(note)-100) where id='${payload.id}'::uuid;
        select jsonb_agg(jsonb_build_object('table','prospectist_commission_payments','id','20000000-0000-4000-8000-'||lpad(i::text,12,'0'),'hash',repeat('0',32))) into removal_rows from generate_series(0,99) i;
        begin perform public.pull_sync_delta(removal_rows); raise exception 'Removal output must count toward byte budget'; exception when sqlstate '54000' then null; end;
        update public.prospectist_commission_payments set note=repeat('é',10000001) where id='${payload.id}'::uuid;
        begin perform public.pull_sync_delta(); raise exception 'UTF8 byte budget must fail'; exception when sqlstate '54000' then null; end;
      end;
    $quota_test$;`);
    check('exact 20000000-byte boundary; full snapshot, output/removal and UTF-8 limits fail visibly');
    console.log(`PASS: pull_sync_delta PostgreSQL suite (${checks} groups). No production writes.`);
  } finally {
    await db.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
