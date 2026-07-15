import { supabase } from '@/lib/supabase/client';
import { getDistanceMeters } from '@/lib/gps/distance';
import { RouteAssignment, RouteExecution, RouteProgress, RouteStoreStop, RouteVisit } from '@/domain/routes/types';
import {
  cacheRouteAssignment,
  cacheRouteExecution,
  cacheRouteStops,
  getCachedActiveRouteExecution,
  getCachedRouteAssignment,
  getCachedRouteExecutionForAssignment,
  getCachedRouteStops,
  saveLocalRouteExecution,
} from '@/lib/offline/localRouteRepository';
import { cacheRemoteVisits, getCachedVisits } from '@/lib/offline/localVisitRepository';
import { offlineDb } from '@/lib/offline/db';
import { processSyncQueue } from '@/lib/offline/syncProcessor';

export const arrivalSettings = {
  radiusMeters: 50,
  minSeconds: 15,
};

export function getTodayDateKey() {
  return new Date().toISOString().slice(0, 10);
}

export function normalizeRouteStop(rawStop: unknown): RouteStoreStop {
  const stop = rawStop as RouteStoreStop & { stores?: RouteStoreStop['stores'] | RouteStoreStop['stores'][] };

  return {
    ...stop,
    stores: Array.isArray(stop.stores) ? stop.stores[0] ?? null : stop.stores ?? null,
  };
}

function getStringField(record: unknown, field: string) {
  if (!record || typeof record !== 'object') return null;

  const value = (record as Record<string, unknown>)[field];
  return typeof value === 'string' && value.trim() ? value : null;
}

export async function resolveSellerLoadId(routePlanId: string, sellerId: string) {
  if (!navigator.onLine || !routePlanId || !sellerId) return null;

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

async function getSellerLoadIdForRoute(assignment: RouteAssignment, sellerId: string) {
  return getStringField(assignment, 'seller_load_id') ?? (await resolveSellerLoadId(assignment.route_id, sellerId));
}

export async function getActiveAssignmentForSeller(userId: string, assignedDate = getTodayDateKey()) {
  const { data, error } = await supabase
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
    .eq('user_id', userId)
    .eq('assigned_date', assignedDate)
    .eq('is_active', true)
    .maybeSingle();

  if (error) throw error;

  if (data) {
    await cacheRouteAssignment(data as unknown as Record<string, unknown>);
  }

  return data as unknown as RouteAssignment | null;
}

export async function getRouteAssignmentOfflineFirst(userId: string) {
  if (!navigator.onLine) {
    return (await getCachedRouteAssignment(userId)) as unknown as RouteAssignment | null;
  }

  try {
    const assignment = await getActiveAssignmentForSeller(userId);
    if (assignment) return assignment;
  } catch (error) {
    console.warn('[routeExecution] using cached assignment', error);
  }

  return (await getCachedRouteAssignment(userId)) as unknown as RouteAssignment | null;
}

export async function getRouteStops(routeId: string) {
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
    .eq('route_id', routeId)
    .eq('is_active', true)
    .order('sequence', { ascending: true });

  if (error) throw error;

  const stops = (data ?? []).map(normalizeRouteStop);
  await cacheRouteStops(stops as unknown as Record<string, unknown>[]);
  return stops;
}

export async function getRouteStopsOfflineFirst(routeId: string) {
  if (!navigator.onLine) {
    return (await getCachedRouteStops(routeId)) as unknown as RouteStoreStop[];
  }

  try {
    const stops = await getRouteStops(routeId);
    if (stops.length > 0) return stops;
  } catch (error) {
    console.warn('[routeExecution] using cached route stops', error);
  }

  return (await getCachedRouteStops(routeId)) as unknown as RouteStoreStop[];
}

export async function getRouteVisits(routeId: string, sellerId: string) {
  const { data, error } = await supabase
    .from('visits')
    .select('id, store_id, route_id, seller_id, status, arrival_at, departure_at, created_at, updated_at')
    .eq('route_id', routeId)
    .eq('seller_id', sellerId)
    .is('deleted_at', null);

  if (error) throw error;

  return (data ?? []) as RouteVisit[];
}

export async function getRouteVisitsOfflineFirst(routeId: string, sellerId: string) {
  if (!navigator.onLine) {
    return (await getCachedVisits(routeId, sellerId)) as unknown as RouteVisit[];
  }

  try {
    const visits = await getRouteVisits(routeId, sellerId);
    await cacheRemoteVisits(visits as unknown as Record<string, unknown>[]);
    const cachedVisits = await getCachedVisits(routeId, sellerId);
    const merged = new Map<string, RouteVisit>();
    for (const visit of [...visits, ...(cachedVisits as unknown as RouteVisit[])]) {
      merged.set(String(visit.id), visit);
    }
    return [...merged.values()];
  } catch (error) {
    console.warn('[routeExecution] using cached visits', error);
    return (await getCachedVisits(routeId, sellerId)) as unknown as RouteVisit[];
  }
}

export async function getActiveRouteExecution(routeId: string, sellerId: string) {
  const { data, error } = await supabase
    .from('route_executions')
    .select('id,route_assignment_id,route_id,seller_id,started_at,completed_at,current_store_id,status')
    .eq('route_id', routeId)
    .eq('seller_id', sellerId)
    .eq('status', 'active')
    .is('deleted_at', null)
    .order('started_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;

  return data as RouteExecution | null;
}

export async function getActiveRouteExecutionForSeller(sellerId: string) {
  const { data, error } = await supabase
    .from('route_executions')
    .select('id,route_assignment_id,route_id,seller_id,started_at,completed_at,current_store_id,status')
    .eq('seller_id', sellerId)
    .eq('status', 'active')
    .is('deleted_at', null)
    .order('started_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;

  return data as RouteExecution | null;
}

export async function getActiveRouteExecutionOfflineFirst(routeId: string, sellerId: string) {
  if (!navigator.onLine) {
    return (await getCachedActiveRouteExecution(sellerId, routeId)) as unknown as RouteExecution | null;
  }

  try {
    const execution = await getActiveRouteExecution(routeId, sellerId);
    if (execution) {
      await cacheRouteExecution(execution as unknown as Record<string, unknown>);
      return execution;
    }
  } catch (error) {
    console.warn('[routeExecution] using cached route execution', error);
  }

  return (await getCachedActiveRouteExecution(sellerId, routeId)) as unknown as RouteExecution | null;
}

export async function getActiveSellerRouteExecutionOfflineFirst(sellerId: string) {
  if (!navigator.onLine) {
    return (await getCachedActiveRouteExecution(sellerId)) as unknown as RouteExecution | null;
  }

  try {
    const execution = await getActiveRouteExecutionForSeller(sellerId);
    if (execution) {
      await cacheRouteExecution(execution as unknown as Record<string, unknown>);
      return execution;
    }
  } catch (error) {
    console.warn('[routeExecution] using cached active route execution', error);
  }

  return (await getCachedActiveRouteExecution(sellerId)) as unknown as RouteExecution | null;
}

export async function getRouteExecutionForAssignment(routeAssignmentId: string, sellerId: string) {
  const { data, error } = await supabase
    .from('route_executions')
    .select('id,route_assignment_id,route_id,seller_id,started_at,completed_at,current_store_id,status')
    .eq('route_assignment_id', routeAssignmentId)
    .eq('seller_id', sellerId)
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;

  return data as RouteExecution | null;
}

export async function getRouteExecutionForAssignmentOfflineFirst(routeAssignmentId: string, sellerId: string) {
  if (!navigator.onLine) {
    return (await getCachedRouteExecutionForAssignment(sellerId, routeAssignmentId)) as unknown as RouteExecution | null;
  }

  try {
    const execution = await getRouteExecutionForAssignment(routeAssignmentId, sellerId);
    if (execution) {
      await cacheRouteExecution(execution as unknown as Record<string, unknown>);
      return execution;
    }
  } catch (error) {
    console.warn('[routeExecution] using cached assignment execution', error);
  }

  return (await getCachedRouteExecutionForAssignment(sellerId, routeAssignmentId)) as unknown as RouteExecution | null;
}

export async function updateRouteExecutionAsActive(
  executionId: string,
  assignment: RouteAssignment,
  sellerId: string,
  currentStoreId: string | null,
  existingStartedAt?: string | null,
) {
  const sellerLoadId = await getSellerLoadIdForRoute(assignment, sellerId);
  const { data, error } = await supabase
    .from('route_executions')
    .update({
      route_assignment_id: assignment.id,
      route_id: assignment.route_id,
      seller_id: sellerId,
      started_at: existingStartedAt ?? new Date().toISOString(),
      completed_at: null,
      current_store_id: currentStoreId,
      status: 'active',
    })
    .eq('id', executionId)
    .select('id,route_assignment_id,route_id,seller_id,started_at,completed_at,current_store_id,status')
    .single();

  if (error) throw error;

  return { ...data, seller_load_id: sellerLoadId } as RouteExecution;
}

export async function startRouteExecution(assignment: RouteAssignment, sellerId: string, currentStoreId: string | null) {
  const sellerLoadId = await getSellerLoadIdForRoute(assignment, sellerId);
  const localExecution = await saveLocalRouteExecution({
    route_assignment_id: assignment.id,
    route_id: assignment.route_id,
    seller_id: sellerId,
    seller_load_id: sellerLoadId,
    started_at: new Date().toISOString(),
    completed_at: null,
    current_store_id: currentStoreId,
    status: 'active',
  });
  void processSyncQueue();
  return localExecution as unknown as RouteExecution;
}

export async function updateRouteExecutionCurrentStore(
  executionId: string,
  currentStoreId: string | null
) {

  try {

    const { data, error } = await supabase
      .from('route_executions')
      .update({
        current_store_id: currentStoreId,
      })
      .eq('id', executionId)
      .select(
        'id,route_assignment_id,route_id,seller_id,started_at,completed_at,current_store_id,status'
      )
      .single();

    if (error) throw error;

    return data as RouteExecution;

  } catch {

    const executions =
await offlineDb.routeExecutions.toArray();

const localExecution =
executions.find(
  execution => execution.id === executionId
);
    if (!localExecution) {
      throw new Error(
        'No existe ejecución local'
      );
    }

    const updated =
      await saveLocalRouteExecution({
        ...localExecution,
        current_store_id: currentStoreId,
      });

    return updated as unknown as RouteExecution;
  }
}

export async function completeRouteExecution(executionId: string) {
  const { data, error } = await supabase
    .from('route_executions')
    .update({
      completed_at: new Date().toISOString(),
      current_store_id: null,
      status: 'completed',
    })
    .eq('id', executionId)
    .select('id,route_assignment_id,route_id,seller_id,started_at,completed_at,current_store_id,status')
    .single();

  if (error) throw error;

  return data as RouteExecution;
}

export async function updateRouteExecutionCurrentStoreOffline(executionId: string, currentStoreId: string | null) {
  const localExecution = await offlineDb.routeExecutions.get(executionId);
  if (!localExecution) throw new Error('No existe ejecucion local');

  const updated = await saveLocalRouteExecution({
    ...localExecution,
    id: executionId,
    current_store_id: currentStoreId,
  });
  void processSyncQueue();
  return updated as unknown as RouteExecution;
}

export async function completeRouteExecutionOffline(executionId: string) {
  const localExecution = await offlineDb.routeExecutions.get(executionId);
  if (!localExecution) throw new Error('No existe ejecucion local');

  const updated = await saveLocalRouteExecution({
    ...localExecution,
    id: executionId,
    completed_at: new Date().toISOString(),
    current_store_id: null,
    status: 'completed',
  });
  void processSyncQueue();
  return updated as unknown as RouteExecution;
}

export function getVisitStateForStore(storeId: string, visits: RouteVisit[]) {
  const visit = visits.find((currentVisit) => currentVisit.store_id === storeId);

  if (!visit) return 'pendiente';
  if (visit.status === 'cerrada' || visit.status === 'completada') return 'completada';
  return 'en_proceso';
}

export function calculateRouteProgress(stops: RouteStoreStop[], visits: RouteVisit[]): RouteProgress {
  const completedStoreIds = new Set(
    visits
      .filter((visit) => visit.status === 'cerrada' || visit.status === 'completada')
      .map((visit) => visit.store_id),
  );

  const nextStop = stops.find((stop) => !completedStoreIds.has(stop.store_id)) ?? null;
  const totalStores = stops.length;
  const completedStores = completedStoreIds.size;
  const pendingStores = Math.max(totalStores - completedStores, 0);

  return {
    totalStores,
    completedStores,
    pendingStores,
    percent: totalStores > 0 ? Math.round((completedStores / totalStores) * 100) : 0,
    nextStop,
  };
}

export function estimateRouteKilometers(stops: RouteStoreStop[]) {
  const coordinates = stops
    .map((stop) => stop.stores?.store_locations?.find((location) => location.latitude !== null && location.longitude !== null))
    .filter((location): location is NonNullable<typeof location> => Boolean(location?.latitude && location?.longitude));

  if (coordinates.length < 2) return 0;

  const meters = coordinates.reduce((total, location, index) => {
    const previous = coordinates[index - 1];
    if (!previous) return total;

    return (
      total +
      getDistanceMeters(
        { latitude: Number(previous.latitude), longitude: Number(previous.longitude) },
        { latitude: Number(location.latitude), longitude: Number(location.longitude) },
      )
    );
  }, 0);

  return Number((meters / 1000).toFixed(1));
}

export function getPrimaryLocation(stop: RouteStoreStop | null) {
  return stop?.stores?.store_locations?.find((location) => location.is_primary) ?? stop?.stores?.store_locations?.[0] ?? null;
}

export function getEstimatedRemainingMinutes(pendingStores: number) {
  return pendingStores * 12;
}
