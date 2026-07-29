import { supabase } from '@/lib/supabase/client';
import { offlineDb } from '@/lib/offline/db';
import { cacheProducts } from '@/lib/offline/localInventoryRepository';
import { cacheRouteAssignment, cacheRouteStops } from '@/lib/offline/localRouteRepository';
import { nowIso } from '@/lib/offline/offlineTypes';

type InitialDataSyncResult = {
  products: number;
  stores: number;
  routeAssignments: number;
  routeStops: number;
  routeLoads: number;
  routeLoadItems: number;
  sellerInventory: number;
  routeClosures: number;
  routeClosureItems: number;
  smartProductionOrders: number;
  smartProductionOrderItems: number;
  routeLoadProposals: number;
  routeLoadProposalItems: number;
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
  const now = nowIso();

  await offlineDb.stores.bulkPut(
    stores
      .filter((store) => store.id)
      .map((store) => ({
        ...store,
        local_id: String(store.id),
        remote_id: String(store.id),
        sync_status: 'synced' as const,
        created_offline_at: now,
        updated_offline_at: now,
      })),
  );
}

async function cacheSyncedRemoteRows(tableName: CacheableRemoteTable, rows: Record<string, unknown>[]) {
  const table = offlineDb.table(tableName);
  const now = nowIso();

  for (const row of rows) {
    if (!row.id) continue;

    const localId = String(row.id);
    const existing = (await table.get(localId)) as Record<string, unknown> | undefined;

    if (existing && existing.sync_status !== 'synced') {
      continue;
    }

    await table.put({
      ...(existing ?? {}),
      ...row,
      local_id: String(existing?.local_id ?? localId),
      remote_id: localId,
      sync_status: 'synced',
      sync_error: null,
      created_offline_at: String(existing?.created_offline_at ?? row.created_at ?? now),
      updated_offline_at: now,
    });
  }
}

export async function syncInitialOfflineData(_userId: string): Promise<InitialDataSyncResult> {
  if (!navigator.onLine) {
    return {
        products: 0,
        stores: 0,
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
    };
  }

  const [{ data: products, error: productsError }, { data: stores, error: storesError }] = await Promise.all([
    supabase.from('products').select('*').order('name'),
    supabase.from('stores').select('*').order('name'),
  ]);

  if (productsError) throw productsError;
  if (storesError) throw storesError;

  await cacheProducts((products ?? []) as Record<string, unknown>[]);
  await cacheStores((stores ?? []) as Record<string, unknown>[]);

  const { data: routeAssignments, error: routeAssignmentsError } = await supabase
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
        name
      )
    `,
    )
    .eq('is_active', true);

  if (routeAssignmentsError) throw routeAssignmentsError;

  const visibleAssignments = (routeAssignments ?? []) as Record<string, unknown>[];

  const routeIds = [...new Set(visibleAssignments.map((assignment) => assignment.route_id).filter(Boolean).map(String))];
  const { sellerLoadsByRouteAndSeller, sellerLoads } = await getSellerLoadsByRouteAndSeller(routeIds);
  await cacheSyncedRemoteRows('routeLoads', sellerLoads);

  const sellerLoadIds = sellerLoads.map((sellerLoad) => sellerLoad.id).filter(Boolean).map(String);
  let sellerLoadItems: Record<string, unknown>[] = [];

  if (sellerLoadIds.length > 0) {
    const { data, error } = await supabase.from('seller_load_items').select('*').in('seller_load_id', sellerLoadIds);
    if (!error) {
      sellerLoadItems = (data ?? []) as Record<string, unknown>[];
      await cacheSyncedRemoteRows('routeLoadItems', sellerLoadItems);
    } else {
      console.warn('[initialDataSync] seller_load_items could not be cached', error);
    }
  }

  const sellerInventoryRows = await rebuildSellerInventoryFromMovements();

  for (const assignment of visibleAssignments) {
    const sellerLoadId = sellerLoadsByRouteAndSeller.get(`${String(assignment.route_id)}:${String(assignment.user_id)}`) ?? null;
    await cacheRouteAssignment({
      ...assignment,
      seller_load_id: sellerLoadId,
    });
  }

  let routeStops: Record<string, unknown>[] = [];

  if (routeIds.length > 0) {
    const { data, error } = await supabase
      .from('route_stores')
      .select(
        `
        id,
        route_id,
        store_id,
        sequence,
        is_active,
        stores (
          id,
          code,
          name,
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
      .order('sequence', { ascending: true });

    if (error) throw error;
    routeStops = (data ?? []) as Record<string, unknown>[];
    await cacheRouteStops(routeStops);
  }

  const { data: routeClosures, error: routeClosuresError } = await supabase.from('route_closures').select('*');
  if (routeClosuresError) throw routeClosuresError;

  const cachedRouteClosures = (routeClosures ?? []) as Record<string, unknown>[];
  await cacheSyncedRemoteRows('routeClosures', cachedRouteClosures);

  const routeClosureIds = cachedRouteClosures.map((closure) => closure.id).filter(Boolean).map(String);
  let routeClosureItems: Record<string, unknown>[] = [];

  if (routeClosureIds.length > 0) {
    const { data, error } = await supabase.from('route_closure_items').select('*').in('route_closure_id', routeClosureIds);
    if (error) throw error;

    routeClosureItems = (data ?? []) as Record<string, unknown>[];
    await cacheSyncedRemoteRows('routeClosureItems', routeClosureItems);
  }

  const planningArtifacts = await cacheSmartPlanningArtifacts();

  return {
    products: products?.length ?? 0,
    stores: stores?.length ?? 0,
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
  };
}

async function cacheSmartPlanningArtifacts() {
  const empty = {
    smartProductionOrders: 0,
    smartProductionOrderItems: 0,
    routeLoadProposals: 0,
    routeLoadProposalItems: 0,
  };

  const { data: orders, error: ordersError } = await supabase
    .from('smart_production_orders')
    .select('*')
    .order('created_at', { ascending: false });
  if (ordersError) return empty;

  const smartProductionOrders = (orders ?? []) as Record<string, unknown>[];
  await cacheSyncedRemoteRows('smartProductionOrders', smartProductionOrders);

  const orderIds = smartProductionOrders.map((order) => order.id).filter(Boolean).map(String);
  let smartProductionOrderItems: Record<string, unknown>[] = [];
  let routeLoadProposals: Record<string, unknown>[] = [];
  let routeLoadProposalItems: Record<string, unknown>[] = [];

  if (orderIds.length > 0) {
    const [{ data: items, error: itemsError }, { data: proposals, error: proposalsError }] = await Promise.all([
      supabase.from('smart_production_order_items').select('*').in('production_order_id', orderIds),
      supabase.from('route_load_proposals').select('*').in('production_order_id', orderIds),
    ]);

    if (!itemsError) {
      smartProductionOrderItems = (items ?? []) as Record<string, unknown>[];
      await cacheSyncedRemoteRows('smartProductionOrderItems', smartProductionOrderItems);
    }

    if (!proposalsError) {
      routeLoadProposals = (proposals ?? []) as Record<string, unknown>[];
      await cacheSyncedRemoteRows('routeLoadProposals', routeLoadProposals);
    }
  }

  const proposalIds = routeLoadProposals.map((proposal) => proposal.id).filter(Boolean).map(String);
  if (proposalIds.length > 0) {
    const { data: items, error } = await supabase.from('route_load_proposal_items').select('*').in('proposal_id', proposalIds);
    if (!error) {
      routeLoadProposalItems = (items ?? []) as Record<string, unknown>[];
      await cacheSyncedRemoteRows('routeLoadProposalItems', routeLoadProposalItems);
    }
  }

  return {
    smartProductionOrders: smartProductionOrders.length,
    smartProductionOrderItems: smartProductionOrderItems.length,
    routeLoadProposals: routeLoadProposals.length,
    routeLoadProposalItems: routeLoadProposalItems.length,
  };
}

async function getSellerLoadsByRouteAndSeller(routeIds: string[]) {
  const sellerLoadsByRouteAndSeller = new Map<string, string>();
  if (routeIds.length === 0) return { sellerLoadsByRouteAndSeller, sellerLoads: [] as Record<string, unknown>[] };

  const { data, error } = await supabase
    .from('seller_loads')
    .select('*')
    .in('route_plan_id', routeIds)
    .order('created_at', { ascending: false });

  if (error) {
    console.warn('[initialDataSync] seller_loads could not be cached', error);
    return { sellerLoadsByRouteAndSeller, sellerLoads: [] as Record<string, unknown>[] };
  }

  const sellerLoads = (data ?? []) as Record<string, unknown>[];
  for (const sellerLoad of sellerLoads) {
    const routePlanId = String(sellerLoad.route_plan_id ?? '');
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

async function rebuildSellerInventoryFromMovements() {
  const { data, error } = await supabase
    .from('movements')
    .select('id, product_id, seller_id, quantity, created_at')
    .not('seller_id', 'is', null)
    .order('created_at', { ascending: true });

  if (error) {
    console.warn('[initialDataSync] seller inventory could not be rebuilt from movements', error);
    return 0;
  }

  const totals = new Map<string, { product_id: string; seller_id: string; quantity: number; updated_at: string }>();

  for (const movement of (data ?? []) as Record<string, unknown>[]) {
    const productId = String(movement.product_id ?? '');
    const sellerId = String(movement.seller_id ?? '');
    const quantity = Number(movement.quantity ?? 0);
    if (!productId || !sellerId || !Number.isFinite(quantity)) continue;

    const key = `${productId}:${sellerId}`;
    const current = totals.get(key);
    totals.set(key, {
      product_id: productId,
      seller_id: sellerId,
      quantity: Number(current?.quantity ?? 0) + quantity,
      updated_at: String(movement.created_at ?? nowIso()),
    });
  }

  const now = nowIso();
  const rows = [...totals.values()].map((row) => ({
    local_id: `${row.product_id}:${row.seller_id}`,
    product_id: row.product_id,
    seller_id: row.seller_id,
    quantity: row.quantity,
    sync_status: 'synced' as const,
    created_offline_at: now,
    updated_offline_at: row.updated_at || now,
  }));

  if (rows.length > 0) {
    await offlineDb.inventory.bulkPut(rows);
  }

  return rows.length;
}
