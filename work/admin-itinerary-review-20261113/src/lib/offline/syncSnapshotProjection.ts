import Dexie from 'dexie';
import { offlineDb } from '@/lib/offline/db';
import { cacheRemoteRows } from '@/lib/offline/remoteCache';
import { cacheRemoteActivityRows } from '@/lib/offline/sharedCommercialData';
import { cacheOperatorInventoryStock } from '@/domain/operators/operatorsApi';
import { getOperationalRouteStoresForDate, type FixedRouteStore } from '@/domain/routes/fixedRoutePlanning';
import { applySellerInventorySnapshot } from '@/lib/offline/initialDataSync';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { withProjectionQueue } from '@/lib/offline/projectionQueueScope';

type Row = Record<string, unknown>;
type Context = { userId: string; scope: string; readStartedAt: number };

const tables: Record<string, string> = {
  products: 'products', stores: 'stores', operators: 'operators',
  user_operator_memberships: 'userOperatorMemberships', operator_products: 'operatorProducts',
  operator_inventory_stock: 'operatorInventoryStock', commercial_agreements: 'commercialAgreements',
  settlements: 'settlements', settlement_items: 'settlementItems', prospects: 'prospects',
  prospect_followups: 'prospectFollowups', route_assignments: 'routeAssignments',
  sales: 'sales', sale_items: 'saleItems', payments: 'payments', visits: 'visits',
  seller_journeys: 'sellerJourneys', route_executions: 'routeExecutions',
  change_headers: 'changes', change_items: 'changeItems', seller_loads: 'routeLoads',
  seller_load_items: 'routeLoadItems', route_closures: 'routeClosures',
  route_closure_items: 'routeClosureItems', route_receptions: 'routeReceptions',
  route_reception_items: 'routeReceptionItems', prospectist_commission_payments: 'commissionPayments',
  smart_production_orders: 'smartProductionOrders', smart_production_order_items: 'smartProductionOrderItems',
  route_load_proposals: 'routeLoadProposals', route_load_proposal_items: 'routeLoadProposalItems',
  warehouse_orders: 'warehouseOrders', warehouse_movements: 'warehouseMovements',
};
const activityTables = new Set([
  'sales', 'saleItems', 'payments', 'visits', 'sellerJourneys', 'routeExecutions',
  'routeLoads', 'routeLoadItems', 'routeClosures', 'routeClosureItems', 'routeReceptions', 'routeReceptionItems',
]);
const sharedCaches = new Set([
  'products', 'stores', 'operators', 'operatorProducts', 'operatorInventoryStock',
  'commercialAgreements', 'routeStops',
]);

function aliases(row: Row): string[] {
  return [row.id, row.local_id, row.remote_id, row.client_uuid].filter(Boolean).map(String);
}
function intersects(row: Row, ids: Set<string>) {
  return aliases(row).some(id => ids.has(id));
}
function joined(value: unknown): Row | null {
  const row = Array.isArray(value) ? value[0] : value;
  return row && typeof row === 'object' ? row as Row : null;
}
function available(row: Row) {
  return !row.deleted_at && !row.sync_unavailable_at && row.is_active !== false && row.active !== false;
}
function unique(rows: Row[]) {
  return [...new Map(rows.filter(row => row.id).map(row => [String(row.id), row])).values()];
}
function stockKey(row: Row) {
  return [row.product_id, row.owner_operator_id, row.custodian_operator_id].map(String).join(':');
}

/** Project a complete available source snapshot. The pull owns the all-table RW transaction. */
export async function projectSyncSnapshot(rowsByTable: Record<string, Row[]>, context: Context): Promise<void> {
  if (!Dexie.currentTransaction || Dexie.currentTransaction.mode !== 'readwrite') {
    throw new Error('Snapshot projection requires the caller\'s all-table RW transaction.');
  }
  return withProjectionQueue(async (projectionQueue, pending) => {
  const identity = getSyncIdentity();
  if (identity.userId !== context.userId) throw new Error('Snapshot account does not match the active account.');
  const now = new Date().toISOString();
  const metadata = { sync_source_user_id: context.userId, sync_source_scope: context.scope, sync_unavailable_at: null };
  const pendingIds = new Set(pending.flatMap(row => [row.localId, ...aliases(row.payload)]));
  const before = new Map<string, Row[]>();
  for (const name of [...Object.values(tables), 'routeStops', 'inventory']) {
    before.set(name, await offlineDb.table(name).toArray());
  }
  const operatorMovements: Row[] = [
    ...await offlineDb.operatorInventoryMovements.toArray(),
    ...pending.filter(item => item.entityName === 'operator_inventory_movement').map(item => ({ ...item.payload, sync_status: 'pending' })),
  ];
  const warehouseMovements: Row[] = [
    ...(before.get('warehouseMovements') ?? []),
    ...pending.filter(item => item.entityName === 'warehouse_movement').map(item => ({ ...item.payload, sync_status: 'pending' })),
  ];
  const foreign = (row: Row) => Boolean(row.sync_source_user_id && row.sync_source_user_id !== context.userId
    || row.sync_actor_user_id && row.sync_actor_user_id !== context.userId);
  const dirty = (row: Row) => row.sync_status !== 'synced' || intersects(row, pendingIds)
    || Date.parse(String(row.updated_offline_at ?? '')) > context.readStartedAt;
  const protectedRow = (row: Row) => foreign(row) || dirty(row);
  const aliasIndex = new Map<string, Map<string, Row[]>>();
  const stockIndex = new Map<string, Row[]>();
  const assignmentsByRoute = new Map<unknown, Row[]>();
  const append = <K, V>(index: Map<K, V[]>, key: K, value: V) => {
    const entries = index.get(key);
    if (entries) entries.push(value); else index.set(key, [value]);
  };
  for (const [name, rows] of before) {
    const index = new Map<string, Row[]>();
    for (const row of rows) {
      for (const id of aliases(row)) append(index, id, row);
      if (name === 'operatorInventoryStock') append(stockIndex, stockKey(row), row);
      if (name === 'routeAssignments') append(assignmentsByRoute, row.route_id, row);
    }
    aliasIndex.set(name, index);
  }
  const legacyParents: Record<string, [string, string, string?]> = {
    saleItems: ['sales', 'sale_id'], changeItems: ['changes', 'change_id'],
    routeLoadItems: ['routeLoads', 'seller_load_id'], routeClosureItems: ['routeClosures', 'route_closure_id'],
    routeReceptions: ['routeClosures', 'route_closure_id'], routeReceptionItems: ['routeReceptions', 'route_reception_id'],
    routeStops: ['routeAssignments', 'route_id', 'route_id'],
  };
  const ownOperatorIds = new Set((before.get('userOperatorMemberships') ?? [])
    .filter(row => row.user_id === context.userId).map(row => String(row.operator_id)));
  function legacyOwned(name: string, row: Row): boolean {
    if (row.sync_source_user_id || row.sync_actor_user_id && row.sync_actor_user_id !== context.userId) return false;
    if (['seller_id', 'user_id', 'prospectist_user_id', 'assigned_user_id', 'assigned_to']
      .some(field => row[field] === context.userId)) return true;
    const parent = legacyParents[name];
    if (parent) return (parent[2] ? assignmentsByRoute.get(row[parent[1]]) ?? []
      : aliasIndex.get(parent[0])?.get(String(row[parent[1]])) ?? []).some(candidate => !dirty(candidate)
      &&
      (parent[2] ? candidate[parent[2]] === row[parent[1]] : aliases(candidate).includes(String(row[parent[1]])))
      && (candidate.sync_source_user_id === context.userId || legacyOwned(parent[0], candidate)));
    return sharedCaches.has(name) && ['owner_operator_id', 'custodian_operator_id', 'operator_id', 'seller_operator_id']
      .some(field => ownOperatorIds.has(String(row[field])));
  }

  // Resolve the entire alias component, including legacy synced copies with an
  // outbox entry under a different local or remote identity.
  function copies(name: string, row: Row) {
    const ids = new Set(aliases(row));
    const result = new Set<Row>();
    const remaining = [...ids];
    for (let cursor = 0; cursor < remaining.length; cursor++) {
      for (const local of aliasIndex.get(name)?.get(remaining[cursor]) ?? []) {
        if (result.has(local)) continue;
        result.add(local);
        for (const id of aliases(local)) if (!ids.has(id)) { ids.add(id); remaining.push(id); }
      }
    }
    if (name === 'operatorInventoryStock') {
      for (const local of stockIndex.get(stockKey(row)) ?? []) {
        result.add(local);
        for (const id of aliases(local)) ids.add(id);
      }
    }
    return { rows: [...result], ids };
  }
  const aggregateChildren: Record<string, Array<[string, string]>> = {
    visits: [['sales', 'visit_id'], ['payments', 'visit_id'], ['changes', 'visit_id']],
    sales: [['saleItems', 'sale_id']], changes: [['changeItems', 'change_id']],
    routeLoads: [['routeLoadItems', 'seller_load_id']], routeClosures: [['routeClosureItems', 'route_closure_id']],
    routeReceptions: [['routeReceptionItems', 'route_reception_id']], settlements: [['settlementItems', 'settlement_id']],
    smartProductionOrders: [['smartProductionOrderItems', 'production_order_id'], ['routeLoadProposals', 'production_order_id']],
    routeLoadProposals: [['routeLoadProposalItems', 'proposal_id']],
  };
  const descendantIndex = new Map<string, Map<string, Array<{ name: string; row: Row }>>>();
  for (const [parentName, relations] of Object.entries(aggregateChildren)) {
    const index = new Map<string, Array<{ name: string; row: Row }>>();
    for (const [childName, parentField] of relations) {
      const children: Row[] = [...before.get(childName) ?? [], ...pending
        .filter(item => tables[item.tableName] === childName).map(item => ({ ...item.payload, sync_status: 'pending' }))];
      for (const child of children) {
        const id = String(child[parentField] ?? '');
        append(index, id, { name: childName, row: child });
      }
    }
    descendantIndex.set(parentName, index);
  }
  function hasPendingDescendant(name: string, row: Row): boolean {
    const ids = copies(name, row).ids;
    return [...ids].some(id => (descendantIndex.get(name)?.get(id) ?? [])
      .some(child => dirty(child.row) || hasPendingDescendant(child.name, child.row)));
  }
  const writable = (name: string, row: Row) => {
    const matches = copies(name, row);
    if (matches.rows.length && hasPendingDescendant(name, row)) return false;
    if (name === 'products' && warehouseMovements.some(movement => movement.sync_status !== 'synced'
      && matches.ids.has(String(movement.product_id)))) return false;
    if (name === 'operatorInventoryStock' && (operatorMovements.some(movement => movement.sync_status !== 'synced' && stockKey(movement) === stockKey(row))
      || warehouseMovements.some(movement => movement.sync_status !== 'synced' && movement.product_id === row.product_id
        && movement.operator_id === row.owner_operator_id && row.owner_operator_id === row.custodian_operator_id))) return false;
    return ![...matches.ids].some(id => pendingIds.has(id))
      && !matches.rows.some(local => dirty(local) || !sharedCaches.has(name) && foreign(local));
  };
  const revive = (name: string, row: Row): Row => {
    const retired = copies(name, row).rows.some(local => local.sync_unavailable_at);
    return { ...(retired ? { is_active: true, active: true, deleted_at: null } : {}), ...row, ...metadata };
  };
  const desired = new Map<string, Set<string>>();
  async function cache(name: string, rows: Row[]) {
    const incoming = unique(rows);
    desired.set(name, new Set(incoming.flatMap(row => [...copies(name, row).ids])));
    const safe = incoming.filter(row => writable(name, row)).map(row => revive(name, row));
    if (activityTables.has(name)) {
      // The activity helper can complete sibling executions. Protect its sibling
      // side effect too, including foreign accounts and alias outbox entries.
      if (name === 'routeExecutions') {
        for (const row of safe) {
          const siblings = (before.get(name) ?? []).filter(local => local.seller_id === row.seller_id && local.route_id === row.route_id);
          if (row.status === 'completed' && siblings.some(local => !writable(name, local))) {
            await cacheRemoteRows(name, [row], undefined, { preserveUnchanged: true, projectionQueue });
          } else await cacheRemoteActivityRows('routeExecutions', [row], { preserveUnchanged: true, projectionQueue });
        }
      } else await cacheRemoteActivityRows(name as Parameters<typeof cacheRemoteActivityRows>[0], safe, { preserveUnchanged: true, projectionQueue });
    } else if (name === 'operatorInventoryStock') {
      for (const row of safe) {
        const stocks = stockIndex.get(stockKey(row)) ?? [];
        if (stocks.some(local => !writable(name, local))) continue;
        if (stocks.length <= 1) {
          await cacheOperatorInventoryStock([row], context.readStartedAt);
          continue;
        }
        // The existing operator helper deletes duplicate composite stocks. Keep
        // their audit rows here and apply its optimistic-stock guards explicitly.
        const primary = stocks.find(local => local.local_id === row.id) ?? stocks.find(local => local.remote_id === row.id) ?? stocks[0];
        if (primary.server_updated_at && row.updated_at
          && Date.parse(String(primary.server_updated_at)) > Date.parse(String(row.updated_at))) continue;
        await offlineDb.table(name).put({ ...primary, ...row, local_id: primary.local_id,
          remote_id: String(row.id), sync_status: 'synced', sync_error: null,
          server_updated_at: row.updated_at ?? null,
          created_offline_at: primary.created_offline_at ?? row.created_at ?? now, updated_offline_at: now,
        });
      }
    } else if (!offlineDb.table(name).schema.indexes.some(index => index.name === 'remote_id')) {
      // Planning tables predate the remote_id index. Use the same metadata and
      // guarded alias resolution without issuing an invalid IndexedDB query.
      for (const row of safe) {
        const local = copies(name, row).rows[0];
        if (local?.server_updated_at && row.updated_at
          && Date.parse(String(local.server_updated_at)) > Date.parse(String(row.updated_at))) continue;
        await offlineDb.table(name).put({ ...local, ...row,
          local_id: String(local?.local_id ?? row.id), remote_id: String(row.id), sync_status: 'synced', sync_error: null,
          server_updated_at: row.updated_at ?? null,
          created_offline_at: String(local?.created_offline_at ?? row.created_at ?? now), updated_offline_at: now,
        });
      }
    } else await cacheRemoteRows(name, safe, undefined, { preserveUnchanged: true, projectionQueue });
  }

  const raw = (table: string) => rowsByTable[table] ?? [];
  const nested = (rows: Row[], field: string) => rows.map(row => joined(row[field])).filter((row): row is Row => Boolean(row));
  const products = unique([...nested(raw('operator_products'), 'products'), ...nested(raw('operator_inventory_stock'), 'products'), ...raw('products')]);
  const stores = unique([...nested(raw('route_stores'), 'stores'), ...raw('stores')]);
  const operators = unique([...nested(raw('user_operator_memberships'), 'operators'), ...raw('operators')]);
  const loads: Row[] = raw('seller_loads').map(row => ({ ...row,
    route_id: row.normalized_route_id ?? row.route_id ?? joined(row.load_plans)?.route_id ?? row.route_plan_id ?? null,
    ...(row.received_at ? { inventory_applied_at: row.received_at } : {}),
  }));
  const loadByRouteAndSeller = new Map<string, string>();
  for (const load of [...loads].filter(available).sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')))) {
    const key = `${load.route_id}:${load.seller_id}`;
    if (!loadByRouteAndSeller.has(key)) loadByRouteAndSeller.set(key, String(load.id));
  }
  const assignments: Row[] = raw('route_assignments').map(row => ({ ...row, routes: joined(row.routes),
    seller_load_id: loadByRouteAndSeller.get(`${row.route_id}:${row.user_id}`) ?? null,
  }));
  const normalized: Record<string, Row[]> = {
    products, stores, operators, seller_loads: loads, route_assignments: assignments,
    operator_products: raw('operator_products').map(row => ({ ...row, products: joined(row.products) })),
    operator_inventory_stock: raw('operator_inventory_stock').map(row => ({ ...row, products: joined(row.products) })),
    seller_load_items: raw('seller_load_items').map(row => ({ ...row,
      quantity: row.quantity ?? row.expected_quantity ?? 0,
      planned_quantity: row.planned_quantity ?? row.expected_quantity ?? 0,
      loaded_quantity: row.loaded_quantity ?? row.expected_quantity ?? 0,
    })),
    route_closure_items: raw('route_closure_items').map(row => ({ ...row, quantity: row.quantity ?? row.expected_quantity })),
  };
  for (const [source, name] of Object.entries(tables)) await cache(name, normalized[source] ?? raw(source));

  const routeIds = new Set(assignments.filter(available).map(row => String(row.route_id)));
  const storesById = new Map(stores.map(row => [String(row.id), row]));
  const stops = raw('route_stores').filter(row => available(row) && routeIds.has(String(row.route_id))).map(row => {
    const store = storesById.get(String(row.store_id)) ?? joined(row.stores);
    const localStore = store && copies('stores', store).rows.find(local => !foreign(local) && protectedRow(local));
    return { ...row, stores: localStore ?? store };
  }).filter(row => row.stores && available(row.stores));
  // The route planner uses local calendar accessors. Give it Mexico's calendar
  // date at local noon, independent of the machine timezone and pull start time.
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const part = (type: string) => Number(parts.find(value => value.type === type)?.value);
  const date = new Date(part('year'), part('month') - 1, part('day'), 12);
  await cache('routeStops', getOperationalRouteStoresForDate(stops as unknown as FixedRouteStore[], date) as unknown as Row[]);

  // Only pending local receipts supplement the authoritative available source.
  // Synced caches from a previous scope must never resurrect a removed receipt.
  function withPending(name: string, rows: Row[]) {
    const result = [...rows];
    for (const local of before.get(name) ?? []) {
      if (foreign(local) || !(local.sync_status !== 'synced' || intersects(local, pendingIds))) continue;
      const ids = copies(name, local).ids;
      for (let index = result.length - 1; index >= 0; index--) if (intersects(result[index], ids)) result.splice(index, 1);
      result.push({ ...local, id: local.remote_id ?? local.id ?? local.local_id });
    }
    return result;
  }
  const inventoryLoads = withPending('routeLoads', loads).filter(row => available(row) && row.received_at && row.is_test_load !== true && row.test_mode !== true);
  const inventoryItems = withPending('routeLoadItems', raw('seller_load_items').map(row => ({ ...row, received_quantity: row.received_quantity ?? 0 }))).filter(available);
  const receivedLoads = inventoryLoads.map(load => {
    const ids = copies('routeLoads', load).ids;
    return { ...load, seller_load_items: inventoryItems.filter(item => ids.has(String(item.seller_load_id))).map(item => ({
      product_id: item.product_id,
      received_quantity: item.received_quantity ?? item.loaded_quantity ?? item.quantity ?? item.expected_quantity ?? 0,
    })) };
  });
  const closures = withPending('routeClosures', raw('route_closures')).filter(available);
  const receptionItems = withPending('routeReceptionItems', raw('route_reception_items')).filter(available);
  const returns = withPending('routeReceptions', raw('route_receptions')).filter(row => available(row) && row.inventory_returned_at).map(row => ({
    ...row,
    route_closures: closures.find(closure => copies('routeClosures', closure).ids.has(String(row.route_closure_id))) ?? joined(row.route_closures),
    route_reception_items: receptionItems.filter(item => copies('routeReceptions', row).ids.has(String(item.route_reception_id))),
  }));
  const movements = new Map(raw('movements').filter(available).map(row => [String(row.id), row]));
  for (const item of pending) {
    if (item.tableName !== 'movements' || item.entityName !== 'inventory' || foreign(item.payload)
      || item.actorUserId && item.actorUserId !== context.userId) continue;
    const ids = new Set([item.localId, ...aliases(item.payload)]);
    // A raw remote movement and its queued legacy alias represent one debit.
    const remote = [...movements.values()].find(row => intersects(row, ids));
    if (!remote) movements.set(String(item.payload.remote_id ?? item.payload.id ?? item.localId), item.payload);
  }
  await applySellerInventorySnapshot([...movements.values()], receivedLoads, returns, {
    includeLocalLoad: () => false,
    includeQueuedMovement: () => false,
    cacheInventory: async rows => {
      desired.set('inventory', new Set(rows.flatMap(aliases)));
      for (const row of rows) {
        const previous = (before.get('inventory') ?? []).filter(local => local.product_id === row.product_id && local.seller_id === row.seller_id);
        if (!writable('inventory', row) || previous.some(protectedRow)) continue;
        const local = previous[0];
        await offlineDb.inventory.put({ ...local, ...revive('inventory', row),
          local_id: String(local?.local_id ?? row.local_id),
          created_offline_at: String(local?.created_offline_at ?? row.created_offline_at),
          updated_offline_at: String(row.updated_offline_at), sync_status: 'synced',
        });
        desired.get('inventory')!.add(String(local?.local_id ?? row.local_id));
      }
    },
  });
  if (!desired.has('inventory')) desired.set('inventory', new Set());

  for (const [name, locals] of before) {
    const ids = desired.get(name) ?? new Set<string>();
    for (const local of locals) {
      if (!(local.sync_source_user_id === context.userId || legacyOwned(name, local))
        || !writable(name, local) || intersects(local, ids)) continue;
      await offlineDb.table(name).update(String(local.local_id), {
        ...metadata,
        is_active: false, active: false, deleted_at: local.deleted_at ?? now,
        sync_unavailable_at: local.sync_unavailable_at ?? now,
      });
    }
  }
  assertSyncIdentity(identity);
  });
}
