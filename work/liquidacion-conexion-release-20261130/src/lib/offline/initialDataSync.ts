import { supabase } from '@/lib/supabase/client';
import { offlineDb } from '@/lib/offline/db';
import { cacheProducts } from '@/lib/offline/localInventoryRepository';
import { cacheRouteAssignment, cacheRouteStops } from '@/lib/offline/localRouteRepository';
import { nowIso } from '@/lib/offline/offlineTypes';
import {
  cacheCommercialAgreements,
  cacheOperatorInventoryStock,
  cacheOperatorProducts,
  cacheOperators,
  cacheSettlements,
} from '@/domain/operators/operatorsApi';
import { applyStoreOwnerScope } from '@/domain/stores/storeOwnership';
import { type FixedRouteStore } from '@/domain/routes/fixedRoutePlanning';
import { getAssignedRoutesForDate, getCachedFixedRouteIds } from '@/domain/routes/fixedRouteAssignments';
import { rebuildReceivedInventory } from '@/domain/seller-operation/rebuildInventory';
import { cacheRemoteProspects, cacheRemoteProspectFollowups } from '@/lib/offline/localProspectRepository';
import { refreshSharedSellerActivity } from '@/lib/offline/sharedCommercialData';
import { cacheRemoteRows } from '@/lib/offline/remoteCache';
import { readRemotePages } from '@/lib/offline/readRemotePages';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';

type InitialDataSyncResult = {
  warnings?: string[];
  products: number;
  stores: number;
  routeAssignments: number;
  routeStops: number;
  prospects: number;
  prospectFollowups: number;
  routeLoads: number;
  routeLoadItems: number;
  sellerInventory: number;
  routeClosures: number;
  routeClosureItems: number;
  smartProductionOrders: number;
  smartProductionOrderItems: number;
  routeLoadProposals: number;
  routeLoadProposalItems: number;
  operators: number;
  userOperatorMemberships: number;
  operatorProducts: number;
  operatorInventoryStock: number;
  commercialAgreements: number;
  settlements: number;
  operatorIds?: string[];
};

type CacheableRemoteTable =
  | 'routeLoads'
  | 'routeLoadItems'
  | 'routeClosures'
  | 'routeClosureItems'
  | 'smartProductionOrders'
  | 'smartProductionOrderItems'
  | 'routeLoadProposals'
  | 'routeLoadProposalItems';

async function cacheStores(stores: Record<string, unknown>[]) {
  await cacheRemoteRows('stores', stores);
}

async function purgeOutOfScopeSyncedStores(operatorIds: string[]) {
  const visibleOperatorIds = new Set(operatorIds.filter(Boolean));
  if (visibleOperatorIds.size === 0) return;

  await offlineDb.transaction('rw', offlineDb.stores, async () => {
    const cachedStores = (await offlineDb.stores.toArray()) as Record<string, unknown>[];

    for (const store of cachedStores) {
      const ownerOperatorId = String(store.owner_operator_id ?? '');
      const localId = String(store.local_id ?? store.id ?? '');
      if (!localId || !ownerOperatorId || visibleOperatorIds.has(ownerOperatorId)) continue;
      if (store.sync_status !== 'synced') continue;

      await offlineDb.stores.delete(localId);
    }
  });
}

async function cacheSyncedRemoteRows(tableName: CacheableRemoteTable, rows: Record<string, unknown>[]) {
  await cacheRemoteRows(tableName, rows, row => ({
      ...(tableName === 'routeLoads' && row.received_at ? { inventory_applied_at: row.received_at } : {}),
      ...(tableName === 'routeClosureItems' ? { quantity: row.quantity ?? row.expected_quantity } : {}),
      ...(tableName === 'routeLoadItems' ? {
        quantity: row.quantity ?? row.expected_quantity ?? 0,
        planned_quantity: row.planned_quantity ?? row.expected_quantity ?? 0,
        loaded_quantity: row.loaded_quantity ?? row.expected_quantity ?? 0,
      } : {}),
  }));
}

export async function syncInitialOfflineData(_userId: string, options: { includePlanning?: boolean } = {}): Promise<InitialDataSyncResult> {
  const identity = getSyncIdentity();
  if (!navigator.onLine) {
    return {
        products: 0,
        stores: 0,
      prospects: 0,
      prospectFollowups: 0,
        routeAssignments: 0,
        routeStops: 0,
        routeLoads: 0,
        routeLoadItems: 0,
        sellerInventory: 0,
        routeClosures: 0,
        routeClosureItems: 0,
        smartProductionOrders: 0,
        smartProductionOrderItems: 0,
        routeLoadProposals: 0,
        routeLoadProposalItems: 0,
        operators: 0,
        userOperatorMemberships: 0,
        operatorProducts: 0,
        operatorInventoryStock: 0,
        commercialAgreements: 0,
        settlements: 0,
    };
  }

  const operatorCache = await cacheInitialOperatorData(_userId);
  assertSyncIdentity(identity);

  const [products, stores] = await Promise.all([
    readRemotePages((from, to) => supabase.from('products').select('*').order('id').range(from, to)),
    readRemotePages((from, to) => applyStoreOwnerScope(supabase.from('stores').select('*'), operatorCache.operatorIds ?? []).order('id').range(from, to)),
  ]);

  assertSyncIdentity(identity);
  await cacheProducts((products ?? []) as Record<string, unknown>[]);
  await cacheStores((stores ?? []) as Record<string, unknown>[]);
  await purgeOutOfScopeSyncedStores(operatorCache.operatorIds ?? []);

  const [prospects, prospectFollowups] = await Promise.all([
    readRemotePages((from, to) => supabase.from('prospects').select('*').eq('prospectist_user_id', _userId).order('id').range(from, to)),
    readRemotePages((from, to) => supabase.from('prospect_followups').select('*').eq('assigned_user_id', _userId).order('id').range(from, to)),
  ]);

  assertSyncIdentity(identity);
  await cacheRemoteProspects(prospects ?? []);
  await cacheRemoteProspectFollowups(prospectFollowups ?? []);
  await refreshSharedSellerActivity([_userId]);
  assertSyncIdentity(identity);

  const routeAssignments = await readRemotePages((from, to) => supabase
    .from('route_assignments')
    .select(
      `
      id,
      route_id,
      user_id,
      assigned_date,
      is_active,
      routes (
        id,
        code,
        name,
        owner_operator_id,
        visit_day
      )
    `,
    )
    .eq('is_active', true).order('id').range(from, to));

  const operatorIds = operatorCache.operatorIds ?? [];
  const visibleAssignments = ((routeAssignments ?? []) as Record<string, unknown>[]).filter((assignment) => {
    if (operatorIds.length === 0) return false;
    const routes = assignment.routes;
    const route = Array.isArray(routes) ? routes[0] : routes;
    const ownerOperatorId = route && typeof route === 'object' ? String((route as Record<string, unknown>).owner_operator_id ?? '') : '';
    return operatorIds.includes(ownerOperatorId);
  });

  const fixedAssignments = await getAssignedRoutesForDate(_userId, operatorIds);
  assertSyncIdentity(identity);
  for (const assignment of fixedAssignments) await cacheRouteAssignment(assignment as unknown as Record<string, unknown>);
  const fixedIds = await getCachedFixedRouteIds(_userId, operatorIds);
  const routeIds = [...new Set([...visibleAssignments.map((assignment) => assignment.route_id).filter(Boolean).map(String), ...fixedIds])];
  const { sellerLoadsByRouteAndSeller, sellerLoads } = await getSellerLoadsByRouteAndSeller(routeIds, _userId);
  assertSyncIdentity(identity);
  await cacheSyncedRemoteRows('routeLoads', sellerLoads);

  const sellerLoadIds = sellerLoads.map((sellerLoad) => sellerLoad.id).filter(Boolean).map(String);
  let sellerLoadItems: Record<string, unknown>[] = [];

  if (sellerLoadIds.length > 0) {
    sellerLoadItems = await readRemotePages((from, to) => supabase.from('seller_load_items').select('*').in('seller_load_id', sellerLoadIds).order('id').range(from, to));
    await cacheSyncedRemoteRows('routeLoadItems', sellerLoadItems);
  }

  const sellerInventoryRows = await rebuildSellerInventoryFromMovements();
  assertSyncIdentity(identity);

  for (const assignment of visibleAssignments) {
    assertSyncIdentity(identity);
    const sellerLoadId = sellerLoadsByRouteAndSeller.get(`${String(assignment.route_id)}:${String(assignment.user_id)}`) ?? null;
    await cacheRouteAssignment({
      ...assignment,
      seller_load_id: sellerLoadId,
    });
  }

  let routeStops: Record<string, unknown>[] = [];

  if (routeIds.length > 0) {
    const data = await readRemotePages((from, to) => supabase
      .from('route_stores')
      .select(
        `
        id,
        route_id,
        store_id,
        sequence,
        is_active,
        visit_cycle_start_date,
        stores (
          id,
          code,
          name,
          owner_operator_id,
          visit_day,
          visit_frequency,
          visit_cycle_start_date,
          operative_status,
          store_locations (
            id,
            address,
            reference,
            latitude,
            longitude,
            is_primary
          )
        )
      `,
      )
      .in('route_id', routeIds)
      .eq('is_active', true)
      .order('sequence', { ascending: true }).order('id').range(from, to));
    const normalizedRouteStops = ((data ?? []) as Record<string, unknown>[]).map((stop) => ({
        ...stop,
        stores: Array.isArray(stop.stores) ? stop.stores[0] ?? null : stop.stores ?? null,
      })) as FixedRouteStore[];

    // Keep both weeks offline. Execution filters and numbers the requested business date.
    routeStops = normalizedRouteStops as unknown as Record<string, unknown>[];
    await cacheRouteStops(routeStops);
  }

  const routeClosures = await readRemotePages((from, to) => supabase.from('route_closures').select('*').order('id').range(from, to));

  const visibleRouteIdSet = new Set(routeIds);
  const cachedRouteClosures = ((routeClosures ?? []) as Record<string, unknown>[]).filter((closure) => {
    const operatorId = String(closure.operator_id ?? '');
    const routeId = String(closure.route_id ?? closure.route_plan_id ?? '');
    return (operatorId && operatorIds.includes(operatorId)) || (routeId && visibleRouteIdSet.has(routeId));
  });
  await cacheSyncedRemoteRows('routeClosures', cachedRouteClosures);

  const routeClosureIds = cachedRouteClosures.map((closure) => closure.id).filter(Boolean).map(String);
  let routeClosureItems: Record<string, unknown>[] = [];

  if (routeClosureIds.length > 0) {
    routeClosureItems = await readRemotePages((from, to) => supabase.from('route_closure_items').select('*').in('route_closure_id', routeClosureIds).order('id').range(from, to));
    await cacheSyncedRemoteRows('routeClosureItems', routeClosureItems);
  }

  const planningArtifacts = options.includePlanning === false ? {
    smartProductionOrders: 0, smartProductionOrderItems: 0, routeLoadProposals: 0, routeLoadProposalItems: 0, warnings: [] as string[],
  } : await cacheSmartPlanningArtifacts();
  assertSyncIdentity(identity);

  return {
    products: products?.length ?? 0,
    stores: stores?.length ?? 0,
    prospects: prospects?.length ?? 0,
    prospectFollowups: prospectFollowups?.length ?? 0,
    routeAssignments: visibleAssignments.length,
    routeStops: routeStops.length,
    routeLoads: sellerLoads.length,
    routeLoadItems: sellerLoadItems.length,
    sellerInventory: sellerInventoryRows,
    routeClosures: cachedRouteClosures.length,
    routeClosureItems: routeClosureItems.length,
    smartProductionOrders: planningArtifacts.smartProductionOrders,
    smartProductionOrderItems: planningArtifacts.smartProductionOrderItems,
    routeLoadProposals: planningArtifacts.routeLoadProposals,
    routeLoadProposalItems: planningArtifacts.routeLoadProposalItems,
    operators: operatorCache.operators,
    userOperatorMemberships: operatorCache.userOperatorMemberships,
    operatorProducts: operatorCache.operatorProducts,
    operatorInventoryStock: operatorCache.operatorInventoryStock,
    commercialAgreements: operatorCache.commercialAgreements,
    settlements: operatorCache.settlements,
    warnings: planningArtifacts.warnings,
  };
}

async function cacheInitialOperatorData(userId: string) {
  const identity = getSyncIdentity();
  const empty = {
    operators: 0,
    userOperatorMemberships: 0,
    operatorProducts: 0,
    operatorInventoryStock: 0,
    commercialAgreements: 0,
    settlements: 0,
    operatorIds: [],
  };

  const { data: memberships, error: membershipsError } = await supabase
    .from('user_operator_memberships')
    .select('*, operators(*)')
    .eq('user_id', userId)
    .eq('active', true);

  if (membershipsError) {
    throw membershipsError;
  }
  assertSyncIdentity(identity);

  const membershipRows = (memberships ?? []) as Record<string, unknown>[];
  const operators = membershipRows.map((membership) => membership.operators).filter(Boolean) as Record<string, unknown>[];
  const operatorIds = membershipRows.map((membership) => membership.operator_id).filter(Boolean).map(String);

  await cacheOperators(operators);
  await offlineDb.userOperatorMemberships.bulkPut(
    membershipRows
      .filter((row) => row.id)
      .map((row) => ({
        ...row,
        local_id: String(row.id),
        remote_id: String(row.id),
        sync_status: 'synced' as const,
        created_offline_at: String(row.created_at ?? nowIso()),
        updated_offline_at: nowIso(),
      })),
  );

  if (operatorIds.length === 0) return { ...empty, operators: operators.length, userOperatorMemberships: membershipRows.length };

  const stockReadStartedAt = Date.now();
  const [operatorProducts, operatorInventoryStock, agreements, settlements] = await Promise.all([
    readRemotePages((from, to) => supabase.from('operator_products').select('*, products(*)').in('operator_id', operatorIds).eq('active', true).order('id').range(from, to)),
    readRemotePages((from, to) => supabase
      .from('operator_inventory_stock')
      .select('*, products(name, sku, sale_price)')
      .in('custodian_operator_id', operatorIds).order('id').range(from, to)),
    readRemotePages((from, to) => supabase
      .from('commercial_agreements')
      .select('*')
      .or(`owner_operator_id.in.(${operatorIds.join(',')}),seller_operator_id.in.(${operatorIds.join(',')})`)
      .eq('active', true).order('id').range(from, to)),
    readRemotePages((from, to) => supabase
      .from('settlements')
      .select('*')
      .or(`owner_operator_id.in.(${operatorIds.join(',')}),seller_operator_id.in.(${operatorIds.join(',')})`)
      .order('id').range(from, to)),
  ]);

  assertSyncIdentity(identity);
  await cacheOperatorProducts(operatorProducts);
  await cacheOperatorInventoryStock(operatorInventoryStock, stockReadStartedAt);
  await cacheCommercialAgreements(agreements);
  await cacheSettlements(settlements);

  return {
    operators: operators.length,
    userOperatorMemberships: membershipRows.length,
    operatorProducts: operatorProducts.length,
    operatorInventoryStock: operatorInventoryStock.length,
    commercialAgreements: agreements.length,
    settlements: settlements.length,
    operatorIds,
  };
}

async function cacheSmartPlanningArtifacts() {
  const identity = getSyncIdentity();
  const warnings: string[] = [];
  const empty = {
    warnings: [] as string[],
    smartProductionOrders: 0,
    smartProductionOrderItems: 0,
    routeLoadProposals: 0,
    routeLoadProposalItems: 0,
  };

  let smartProductionOrders: Record<string, unknown>[], smartProductionOrderItems: Record<string, unknown>[];
  let routeLoadProposals: Record<string, unknown>[], routeLoadProposalItems: Record<string, unknown>[];
  let warehouseOrders: Record<string, unknown>[];
  try {
    // RLS scopes each table. Full pagination avoids both response caps and huge IN filters.
    smartProductionOrders = await readRemotePages((from,to) => supabase.from('smart_production_orders').select('*').order('id').range(from,to));
    smartProductionOrderItems = await readRemotePages((from,to) => supabase.from('smart_production_order_items').select('*').order('id').range(from,to));
    routeLoadProposals = await readRemotePages((from,to) => supabase.from('route_load_proposals').select('*').order('id').range(from,to));
    routeLoadProposalItems = await readRemotePages((from,to) => supabase.from('route_load_proposal_items').select('*').order('id').range(from,to));
    warehouseOrders = await readRemotePages((from,to) => supabase.from('warehouse_orders').select('*').order('id').range(from,to));
    assertSyncIdentity(identity);
    await offlineDb.transaction('rw', [offlineDb.smartProductionOrders,offlineDb.smartProductionOrderItems,
      offlineDb.routeLoadProposals,offlineDb.routeLoadProposalItems,offlineDb.warehouseOrders,offlineDb.syncQueue], async () => {
      await cacheSyncedRemoteRows('smartProductionOrders',smartProductionOrders);
      await cacheSyncedRemoteRows('smartProductionOrderItems',smartProductionOrderItems);
      await cacheSyncedRemoteRows('routeLoadProposals',routeLoadProposals);
      await cacheSyncedRemoteRows('routeLoadProposalItems',routeLoadProposalItems);
      await cacheRemoteRows('warehouseOrders',warehouseOrders);
    });
  } catch (error) {
    assertSyncIdentity(identity);
    return { ...empty, warnings: ['No se actualizo la planeacion completa; se conserva la copia local. '
      + (error instanceof Error ? error.message : String((error as { message?: string })?.message ?? error))] };
  }

  return {
    warnings,
    smartProductionOrders: smartProductionOrders.length,
    smartProductionOrderItems: smartProductionOrderItems.length,
    routeLoadProposals: routeLoadProposals.length,
    routeLoadProposalItems: routeLoadProposalItems.length,
  };
}

async function getSellerLoadsByRouteAndSeller(routeIds: string[], sellerId: string) {
  const sellerLoadsByRouteAndSeller = new Map<string, string>();
  if (!sellerId) return { sellerLoadsByRouteAndSeller, sellerLoads: [] as Record<string, unknown>[] };

  const data = await readRemotePages((from, to) => supabase
    .from('seller_loads')
    .select('*, load_plans(route_id)')
    .or(`seller_id.eq.${sellerId}${routeIds.length > 0 ? `,route_plan_id.in.(${routeIds.join(',')})` : ''}`)
    .is('deleted_at', null)
    .order('created_at', { ascending: false }).order('id').range(from, to));

  const sellerLoads = (data ?? []).map((row) => {
    const plan = Array.isArray(row.load_plans) ? row.load_plans[0] : row.load_plans;
    return { ...row, route_id: plan?.route_id ?? row.route_plan_id ?? null };
  }) as Record<string, unknown>[];
  for (const sellerLoad of sellerLoads) {
    const routePlanId = String(sellerLoad.route_id ?? sellerLoad.route_plan_id ?? '');
    const sellerId = String(sellerLoad.seller_id ?? '');
    const id = String(sellerLoad.id ?? '');
    if (!routePlanId || !sellerId || !id) continue;

    const key = `${routePlanId}:${sellerId}`;
    if (!sellerLoadsByRouteAndSeller.has(key)) {
      sellerLoadsByRouteAndSeller.set(key, id);
    }
  }

  return { sellerLoadsByRouteAndSeller, sellerLoads };
}

export async function rebuildSellerInventoryFromMovements() {
  const identity = getSyncIdentity();
  const data = await readRemotePages((from, to) => supabase
    .from('movements')
    .select('id, product_id, seller_id, quantity, created_at, notes')
    .not('seller_id', 'is', null)
    .order('id').range(from, to));

  const receivedLoads = await readRemotePages((from, to) => supabase
    .from('seller_loads')
    .select('id, seller_id, received_at, seller_load_items(product_id, received_quantity)')
    .not('received_at', 'is', null)
    .is('deleted_at', null).order('id').range(from, to));
  const returnedInventory = await readRemotePages((from, to) => supabase
    .from('route_receptions')
    .select('id, inventory_closed_through_at, route_closures!route_receptions_route_closure_id_fkey(seller_id, operator_id), route_reception_items(product_id)')
    .not('inventory_returned_at', 'is', null).order('id').range(from, to));
  return offlineDb.transaction('rw', [offlineDb.routeLoads, offlineDb.routeLoadItems, offlineDb.syncQueue, offlineDb.inventory], async () => {
  assertSyncIdentity(identity);
  const count = await applySellerInventorySnapshot(data, receivedLoads, returnedInventory);
  assertSyncIdentity(identity);
  return count;
  });
}

type InventorySnapshotRow = Record<string, unknown>;
type ReceivedSnapshotLoad = InventorySnapshotRow & {
  seller_load_items?: Array<{ product_id?: unknown; received_quantity?: unknown }>;
};
type ReturnedSnapshotReception = InventorySnapshotRow & {
  route_closures?: { seller_id?: unknown } | Array<{ seller_id?: unknown }> | null;
  route_reception_items?: Array<{ product_id?: unknown }>;
};

// The caller owns the transaction; the optional policies let snapshot projection
// protect account boundaries and optimistic rows without changing legacy refresh.
export async function applySellerInventorySnapshot(
  data: InventorySnapshotRow[],
  receivedLoads: ReceivedSnapshotLoad[],
  returnedInventory: ReturnedSnapshotReception[],
  policies: {
    includeLocalLoad?: (row: InventorySnapshotRow) => boolean;
    includeQueuedMovement?: (row: InventorySnapshotRow) => boolean;
    cacheInventory?: (rows: InventorySnapshotRow[]) => Promise<void>;
  } = {},
) {
  const loadsById = new Map((receivedLoads ?? []).map(load => [String(load.id), load]));
  const localLoads = await offlineDb.routeLoads.toArray();
  for (const load of localLoads) {
    if (policies.includeLocalLoad && !policies.includeLocalLoad(load)) continue;
    if (!load.received_at || load.deleted_at || load.is_test_load === true || load.test_mode === true) continue;
    const loadId = String(load.remote_id ?? load.id ?? load.local_id);
    // A downloaded receipt supersedes its cached copy, including zero received items.
    if (load.sync_status === 'synced' && loadsById.has(loadId)) continue;
    const items = await offlineDb.routeLoadItems.where('seller_load_id').equals(String(load.id ?? load.local_id)).toArray();
    loadsById.set(String(load.remote_id ?? load.id ?? load.local_id), {
      id: String(load.remote_id ?? load.id ?? load.local_id), seller_id: String(load.seller_id),
      received_at: String(load.received_at),
      seller_load_items: items.filter(item => !item.deleted_at).map(item => ({
        product_id: String(item.product_id), received_quantity: Number(item.received_quantity ?? item.loaded_quantity ?? item.quantity ?? item.expected_quantity ?? 0),
      })),
    });
  }
  const movementsById = new Map((data ?? []).map(movement => [String(movement.id), movement as Record<string, unknown>]));
  const queuedMovements = await offlineDb.syncQueue.toArray();
  for (const queued of queuedMovements) {
    if (queued.entityName !== 'inventory' || queued.tableName !== 'movements') continue;
    if (policies.includeQueuedMovement && !policies.includeQueuedMovement(queued.payload)) continue;
    const id = String(queued.payload.remote_id ?? queued.payload.id ?? queued.localId);
    if (!movementsById.has(id)) movementsById.set(id, queued.payload);
  }
  const returns = returnedInventory.map(row => ({
    seller_id: String((Array.isArray(row.route_closures) ? row.route_closures[0] : row.route_closures)?.seller_id ?? ''),
    closed_through_at: String(row.inventory_closed_through_at ?? ''),
    product_ids: (row.route_reception_items ?? []).map(item => String(item.product_id)),
  }));
  const rebuilt = rebuildReceivedInventory([...movementsById.values()], [...loadsById.values()], returns);
  const realReceivedKeys = new Set([...loadsById.values()].flatMap(load =>
    (load.seller_load_items ?? []).filter(item => Number(item.received_quantity) > 0)
      .map(item => `${String(item.product_id)}:${String(load.seller_id)}`)));

  const now = nowIso();
  const existingInventory = await offlineDb.inventory.toArray();
  const protectedTestKeys = new Set(
    existingInventory
      .filter((row) => row.is_test_inventory === true || row.test_mode === true)
      .map((row) => `${String(row.product_id ?? '')}:${String(row.seller_id ?? '')}`),
  );
  const rows = rebuilt
    .filter((row) => realReceivedKeys.has(`${row.product_id}:${row.seller_id}`) || !protectedTestKeys.has(`${row.product_id}:${row.seller_id}`))
    .map((row) => ({
      local_id: `${row.product_id}:${row.seller_id}`,
      product_id: row.product_id,
      seller_id: row.seller_id,
      quantity: row.quantity,
      received_load_inventory: realReceivedKeys.has(`${row.product_id}:${row.seller_id}`),
      sync_status: 'synced' as const,
      created_offline_at: now,
      updated_offline_at: row.updated_at || now,
    }));

  if (rows.length > 0) {
    if (policies.cacheInventory) await policies.cacheInventory(rows);
    else await offlineDb.inventory.bulkPut(rows);
  }

  return rows.length;
}
