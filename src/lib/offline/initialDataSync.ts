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
  routeClosures: number;
  routeClosureItems: number;
};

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

async function cacheSyncedRemoteRows(tableName: 'routeClosures' | 'routeClosureItems', rows: Record<string, unknown>[]) {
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
      routeClosures: 0,
      routeClosureItems: 0,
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
  const sellerLoadsByRouteAndSeller = await getSellerLoadsByRouteAndSeller(routeIds);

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

  return {
    products: products?.length ?? 0,
    stores: stores?.length ?? 0,
    routeAssignments: visibleAssignments.length,
    routeStops: routeStops.length,
    routeClosures: cachedRouteClosures.length,
    routeClosureItems: routeClosureItems.length,
  };
}

async function getSellerLoadsByRouteAndSeller(routeIds: string[]) {
  const sellerLoadsByRouteAndSeller = new Map<string, string>();
  if (routeIds.length === 0) return sellerLoadsByRouteAndSeller;

  const { data, error } = await supabase
    .from('seller_loads')
    .select('id, route_plan_id, seller_id, created_at')
    .in('route_plan_id', routeIds)
    .order('created_at', { ascending: false });

  if (error) {
    console.warn('[initialDataSync] seller_loads could not be cached', error);
    return sellerLoadsByRouteAndSeller;
  }

  for (const sellerLoad of (data ?? []) as Record<string, unknown>[]) {
    const routePlanId = String(sellerLoad.route_plan_id ?? '');
    const sellerId = String(sellerLoad.seller_id ?? '');
    const id = String(sellerLoad.id ?? '');
    if (!routePlanId || !sellerId || !id) continue;

    const key = `${routePlanId}:${sellerId}`;
    if (!sellerLoadsByRouteAndSeller.has(key)) {
      sellerLoadsByRouteAndSeller.set(key, id);
    }
  }

  return sellerLoadsByRouteAndSeller;
}
