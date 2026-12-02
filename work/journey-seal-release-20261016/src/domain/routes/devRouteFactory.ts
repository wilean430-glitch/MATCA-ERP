import { getTodayDateKey, normalizeRouteStop } from '@/domain/routes/routeExecution';
import { ROUTE_VISIT_DAYS } from '@/domain/routes/fixedRoutePlanning';
import { RouteAssignment, RouteExecution, RouteStoreStop } from '@/domain/routes/types';
import { applyStoreOwnerScope } from '@/domain/stores/storeOwnership';
import { cacheProducts } from '@/lib/offline/localInventoryRepository';
import { createRouteLoad } from '@/lib/offline/localRouteLoadRepository';
import { cacheRouteAssignment, cacheRouteStops } from '@/lib/offline/localRouteRepository';
import { offlineDb } from '@/lib/offline/db';
import { nowIso } from '@/lib/offline/offlineTypes';
import { supabase } from '@/lib/supabase/client';

type StoreRow = {
  id: string;
  code: string | null;
  name: string;
  owner_operator_id?: string | null;
};

type ProductRow = {
  id: string;
  name: string;
  current_stock?: number | null;
  item_type?: string | null;
  is_raw_material?: boolean | null;
};

type RouteRow = {
  id: string;
  code: string;
  name: string;
  visit_day?: string | null;
  max_stores?: number | null;
  default_seller_id?: string | null;
  owner_operator_id?: string | null;
};

type SellerLoadRow = {
  id: string;
};

type RoutePlanRow = {
  id: string;
};

type LoadPlanRow = {
  id: string;
};

type DevRouteResult = {
  assignment: RouteAssignment;
  execution: RouteExecution | null;
  stops: RouteStoreStop[];
  sellerLoadId: string;
};

function assertDevMode() {
  if (!import.meta.env.DEV) {
    throw new Error('Crear ruta de prueba solo esta disponible en modo desarrollo.');
  }
}

function getDevRouteCodePrefix(sellerId: string) {
  return `DEV-${sellerId.slice(0, 8).toUpperCase()}`;
}

async function getRequiredData<T>(result: { data: T | null; error: { message: string } | null }, message: string) {
  if (result.error) throw new Error(result.error.message);
  if (!result.data) throw new Error(message);
  return result.data;
}

export async function createDevTestRouteForSeller(sellerId: string): Promise<DevRouteResult> {
  assertDevMode();

  if (!navigator.onLine) {
    throw new Error('Necesitas conexion para crear una ruta de prueba en Supabase.');
  }

  await deactivateExistingDevAssignments(sellerId);

  const operatorIds = await getOperatorIdsForUser(sellerId);
  const ownerOperatorId = operatorIds[0] ?? null;
  if (!ownerOperatorId) {
    throw new Error('El vendedor no tiene un operador activo para crear la ruta de prueba.');
  }

  const stores = await getThreeAvailableStores(operatorIds);
  const route = await createRoute(sellerId, ownerOperatorId);
  const routeStops = await createRouteStores(route.id, stores);
  const assignment = await createRouteAssignment(route, sellerId);
  const routePlanId = await createRoutePlan(route.id, sellerId);
  const loadPlanId = await createLoadPlan(routePlanId, route.id, sellerId);
  const sellerLoad = await createLocalSellerLoad(routePlanId, loadPlanId, sellerId, ownerOperatorId);
  const sellerLoadId = String(sellerLoad.routeLoad.id);

  await cacheRouteAssignment({ ...assignment, seller_load_id: sellerLoadId });
  await cacheRouteStops(routeStops as unknown as Record<string, unknown>[]);

  return {
    assignment: { ...assignment, seller_load_id: sellerLoadId },
    execution: null,
    stops: routeStops,
    sellerLoadId,
  };
}

async function deactivateExistingDevAssignments(sellerId: string) {
  const prefix = getDevRouteCodePrefix(sellerId);
  const { data: routes, error: routesError } = await supabase.from('routes').select('id').ilike('code', `${prefix}%`);
  if (routesError) throw routesError;

  const routeIds = (routes ?? []).map((route) => route.id);
  if (routeIds.length === 0) return;

  const { error: assignmentError } = await supabase
    .from('route_assignments')
    .update({ is_active: false })
    .eq('user_id', sellerId)
    .in('route_id', routeIds);

  if (assignmentError) throw assignmentError;

  const { error: executionError } = await supabase
    .from('route_executions')
    .update({
      status: 'completed',
      completed_at: new Date().toISOString(),
      current_store_id: null,
    })
    .eq('seller_id', sellerId)
    .eq('status', 'active')
    .in('route_id', routeIds);

  if (executionError) throw executionError;

  await archiveLocalDevRouteState(sellerId, routeIds);
}

async function archiveLocalDevRouteState(sellerId: string, routeIds: string[]) {
  const now = nowIso();
  const routeIdSet = new Set(routeIds);
  const [assignments, executions] = await Promise.all([
    offlineDb.routeAssignments.where('user_id').equals(sellerId).toArray(),
    offlineDb.routeExecutions.where('seller_id').equals(sellerId).toArray(),
  ]);

  await offlineDb.transaction('rw', [offlineDb.routeAssignments, offlineDb.routeExecutions], async () => {
    for (const assignment of assignments) {
      if (!routeIdSet.has(String(assignment.route_id ?? ''))) continue;

      await offlineDb.routeAssignments.put({
        ...assignment,
        is_active: false,
        updated_offline_at: now,
      });
    }

    for (const execution of executions) {
      if (!routeIdSet.has(String(execution.route_id ?? ''))) continue;

      await offlineDb.routeExecutions.put({
        ...execution,
        status: 'completed',
        completed_at: execution.completed_at ?? now,
        current_store_id: null,
        updated_offline_at: now,
      });
    }
  });
}

async function getThreeAvailableStores(operatorIds: string[]) {
  const { data, error } = await applyStoreOwnerScope(supabase.from('stores').select('id, code, name, owner_operator_id'), operatorIds).order('name').limit(3);
  if (error) throw error;

  const stores = (data ?? []) as StoreRow[];
  if (stores.length < 3) {
    throw new Error('Se necesitan al menos 3 tiendas reales para crear una ruta de prueba.');
  }

  return stores;
}

async function createRoute(sellerId: string, ownerOperatorId: string) {
  const timestamp = Date.now().toString().slice(-8);
  const code = `${getDevRouteCodePrefix(sellerId)}-${timestamp}`;
  const data = await getRequiredData(
    await supabase
      .from('routes')
      .insert({
        code,
        name: `Ruta de prueba ${timestamp}`,
        visit_day: getTodayVisitDay(),
        max_stores: 20,
        default_seller_id: sellerId,
        owner_operator_id: ownerOperatorId,
      })
      .select('id, code, name, visit_day, max_stores, default_seller_id, owner_operator_id')
      .single(),
    'No fue posible crear la ruta de prueba.',
  );

  return data as unknown as RouteRow;
}

async function createRouteStores(routeId: string, stores: StoreRow[]) {
  const rows = stores.map((store, index) => ({
    route_id: routeId,
    store_id: store.id,
    sequence: index + 1,
    is_active: true,
  }));

  const { error } = await supabase
    .from('route_stores')
    .insert(rows)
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
          owner_operator_id,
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
    );

  if (error) throw error;

  return getRouteStops(routeId);
}

async function createRouteAssignment(route: RouteRow, sellerId: string) {
  const assignedDate = getTodayDateKey();
  const ownerRouteIds = await getRouteIdsForOwner(route.owner_operator_id ?? null);

  if (ownerRouteIds.length > 0) {
    const { error: deactivateSellerError } = await supabase
      .from('route_assignments')
      .update({ is_active: false })
      .eq('user_id', sellerId)
      .eq('assigned_date', assignedDate)
      .eq('is_active', true)
      .in('route_id', ownerRouteIds);

    if (deactivateSellerError) throw deactivateSellerError;
  }

  const data = await getRequiredData(
    await supabase
      .from('route_assignments')
      .insert({
        route_id: route.id,
        user_id: sellerId,
        assigned_date: assignedDate,
        is_active: true,
      })
      .select('id, route_id, user_id, assigned_date, is_active')
      .single(),
    'No fue posible asignar la ruta de prueba al vendedor.',
  );

  return {
    ...(data as unknown as Omit<RouteAssignment, 'routes'>),
    routes: {
      id: route.id,
      code: route.code,
      name: route.name,
      owner_operator_id: route.owner_operator_id ?? null,
    },
  } satisfies RouteAssignment;
}

async function getRouteIdsForOwner(ownerOperatorId: string | null) {
  if (!ownerOperatorId) return [];

  const { data, error } = await supabase
    .from('routes')
    .select('id')
    .eq('owner_operator_id', ownerOperatorId);

  if (error) throw error;
  return (data ?? []).map((route) => String(route.id));
}

function getTodayVisitDay() {
  const dayIndex = new Date().getDay();
  const mondayFirstIndex = dayIndex === 0 ? 6 : dayIndex - 1;
  return ROUTE_VISIT_DAYS[mondayFirstIndex];
}

async function createRoutePlan(routeId: string, sellerId: string) {
  const planDate = getTodayDateKey();
  const { data: existing, error: existingError } = await supabase
    .from('route_plans')
    .select('id')
    .eq('route_id', routeId)
    .eq('seller_id', sellerId)
    .eq('plan_date', planDate)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existingError) throw existingError;
  if (existing?.id) return String((existing as RoutePlanRow).id);

  const data = await getRequiredData(
    await supabase
      .from('route_plans')
      .insert({
        route_id: routeId,
        seller_id: sellerId,
        plan_date: planDate,
      })
      .select('id')
      .single(),
    'No fue posible crear el plan de ruta de prueba.',
  );

  return String((data as RoutePlanRow).id);
}

async function createLoadPlan(routePlanId: string, routeId: string, sellerId: string) {
  const planDate = getTodayDateKey();
  const { data: existing, error: existingError } = await supabase
    .from('load_plans')
    .select('id')
    .eq('route_plan_id', routePlanId)
    .eq('route_id', routeId)
    .eq('seller_id', sellerId)
    .eq('plan_date', planDate)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existingError) throw existingError;
  if (existing?.id) return String((existing as LoadPlanRow).id);

  const data = await getRequiredData(
    await supabase
      .from('load_plans')
      .insert({
        route_plan_id: routePlanId,
        route_id: routeId,
        seller_id: sellerId,
        plan_date: planDate,
      })
      .select('id')
      .single(),
    'No fue posible crear el plan de carga de prueba.',
  );

  return String((data as LoadPlanRow).id);
}

async function createSellerLoad(routePlanId: string, routeId: string, sellerId: string, ownerOperatorId: string) {
  const existing = await getSellerLoadId(routePlanId, sellerId);
  if (existing) return existing;

  const loadPlanId = await createLoadPlan(routePlanId, routeId, sellerId);
  const data = await getRequiredData(
    await supabase
      .from('seller_loads')
      .insert({
        load_plan_id: loadPlanId,
        route_plan_id: routePlanId,
        seller_id: sellerId,
        operator_id: ownerOperatorId,
      })
      .select('id')
      .single(),
    'No fue posible crear seller_load para la ruta de prueba.',
  );

  return String((data as SellerLoadRow).id);
}

async function createLocalSellerLoad(routePlanId: string, loadPlanId: string, sellerId: string, ownerOperatorId: string) {
  const items = await getDevLoadItems();
  return createRouteLoad({
    sellerId,
    actor: 'Modo de pruebas',
    operatorId: ownerOperatorId,
    routePlanId,
    loadPlanId,
    items,
  });
}

async function getDevLoadItems() {
  const { data, error } = await supabase.from('products').select('*').order('name').limit(50);
  if (error) throw error;

  const products = ((data ?? []) as ProductRow[]).filter((product) => {
    const isRawMaterial = product.is_raw_material === true || String(product.item_type ?? '') === 'MATERIA_PRIMA';
    return !isRawMaterial && Number(product.current_stock ?? 0) > 0;
  });

  if (products.length === 0) {
    throw new Error('No hay productos terminados con stock disponible para crear la carga de prueba.');
  }

  await cacheProducts(data as Record<string, unknown>[]);

  return products.slice(0, 3).map((product) => ({
    productId: product.id,
    quantity: Math.max(1, Math.min(5, Math.floor(Number(product.current_stock ?? 0)))),
  }));
}

async function createRouteExecution(assignment: RouteAssignment, sellerId: string, currentStoreId: string | null, sellerLoadId: string) {
  const startedAt = new Date().toISOString();
  const data = await getRequiredData(
    await supabase
      .from('route_executions')
      .insert({
        route_assignment_id: assignment.id,
        route_id: assignment.route_id,
        seller_id: sellerId,
        started_at: startedAt,
        completed_at: null,
        current_store_id: currentStoreId,
        status: 'active',
      })
      .select('id,route_assignment_id,route_id,seller_id,started_at,completed_at,current_store_id,status')
      .single(),
    'No fue posible crear la ejecucion de la ruta de prueba.',
  );

  return { ...(data as unknown as RouteExecution), seller_load_id: sellerLoadId } satisfies RouteExecution;
}

async function getAssignmentForRoute(route: RouteRow, sellerId: string) {
  const { data, error } = await supabase
    .from('route_assignments')
    .select('id, route_id, user_id, assigned_date, is_active')
    .eq('route_id', route.id)
    .eq('user_id', sellerId)
    .eq('is_active', true)
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;

  return {
    ...(data as unknown as Omit<RouteAssignment, 'routes'>),
    routes: {
      id: route.id,
      code: route.code,
      name: route.name,
      owner_operator_id: route.owner_operator_id ?? null,
    },
  } satisfies RouteAssignment;
}

async function getRouteStops(routeId: string) {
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
        owner_operator_id,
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
    .eq('route_id', routeId)
    .eq('is_active', true)
    .order('sequence', { ascending: true });

  if (error) throw error;
  return (data ?? []).map(normalizeRouteStop);
}

async function getOperatorIdsForUser(userId: string) {
  const { data, error } = await supabase
    .from('user_operator_memberships')
    .select('operator_id')
    .eq('user_id', userId)
    .eq('active', true);

  if (error) throw error;
  return (data ?? []).map((membership) => String(membership.operator_id)).filter(Boolean);
}

async function getSellerLoadId(routePlanId: string, sellerId: string) {
  const { data, error } = await supabase
    .from('seller_loads')
    .select('id')
    .eq('route_plan_id', routePlanId)
    .eq('seller_id', sellerId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return data?.id ? String(data.id) : null;
}

async function getSellerLoadIdForRoute(routeId: string, sellerId: string) {
  const { data, error } = await supabase
    .from('route_plans')
    .select('id')
    .eq('route_id', routeId)
    .eq('seller_id', sellerId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  const routePlanId = data?.id ? String((data as RoutePlanRow).id) : null;
  return routePlanId ? getSellerLoadId(routePlanId, sellerId) : null;
}
