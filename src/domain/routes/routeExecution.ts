import { readRecoverySnapshot } from '@/features/recovery/recoveryApi';
import { getAssignedRoutesForDate } from '@/domain/routes/fixedRouteAssignments';
import { supabase } from '@/lib/supabase/client';
import { getDistanceMeters } from '@/lib/gps/distance';
import { RouteAssignment, RouteExecution, RouteProgress, RouteStoreStop, RouteVisit } from '@/domain/routes/types';
import { getOperationalRouteStoresForDate, normalizeVisitDay, ROUTE_VISIT_DAYS } from '@/domain/routes/fixedRoutePlanning';
import {
  cacheRouteAssignment,
  cacheRouteExecution,
  cacheRouteStops,
  getCachedActiveRouteExecution,
  getCachedRouteAssignment,
  getCachedRouteAssignmentForRoute,
  getCachedRouteExecutionForAssignment,
  getCachedRouteExecution,
  getCachedRouteStops,
  saveLocalRouteExecution,
  replaceCachedRouteAssignmentForUser,
} from '@/lib/offline/localRouteRepository';
import { cacheRemoteVisits, getCachedVisits } from '@/lib/offline/localVisitRepository';
import { offlineDb } from '@/lib/offline/db';
import { processSyncQueue } from '@/lib/offline/syncProcessor';
import { beginSellerJourney, getSellerJourneys } from '@/lib/offline/localJourneyRepository';
import { businessDateKey, executionBelongsToJourney, latestJourney } from '@/domain/seller-operation/journeyPeriod';
import { effectiveDailyRouteStops } from '@/features/routes/dailyRouteOrders';
import { getSyncIdentity, assertSyncIdentity } from '@/lib/offline/syncIdentity';
import { calculateSellerRouteProgress, effectiveRouteVisits } from '@/features/seller/operation/sellerRouteProgress';
import { readCombinationDay } from '@/features/routes/combinations/api';
import { combinationAssignment, combinationProgressStops } from '@/features/routes/combinations/model';

export const arrivalSettings = {
  radiusMeters: 50,
  minSeconds: 15,
};

type RouteExecutionScope = {
  operatorId?: string | null;
  operatorIds?: string[] | null;
};

const ROUTE_EXECUTION_SELECT = 'id,route_assignment_id,route_id,seller_id,started_at,completed_at,current_store_id,status,routes(owner_operator_id,visit_day)';

export function getTodayDateKey() {
  return businessDateKey();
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

function normalizeOperatorScope(scope?: RouteExecutionScope | string | null) {
  if (!scope) return [];
  if (typeof scope === 'string') return scope ? [scope] : [];

  return [...(scope.operatorIds ?? []), scope.operatorId ?? '']
    .map((id) => String(id).trim())
    .filter(Boolean);
}

function getRouteOwnerId(record: RouteAssignment | null | undefined) {
  return String(record?.routes?.owner_operator_id ?? '').trim();
}

function assignmentMatchesScope(assignment: RouteAssignment | null | undefined, operatorIds: string[]) {
  if (operatorIds.length === 0) return true;
  return operatorIds.includes(getRouteOwnerId(assignment));
}

function getCurrentRouteVisitDay() {
  const dayIndex = new Date().getDay();
  return ROUTE_VISIT_DAYS[dayIndex === 0 ? 6 : dayIndex - 1];
}

function routeMatchesCurrentVisitDay(route: { visit_day?: string | null } | null | undefined) {
  const routeDay = normalizeVisitDay(route?.visit_day);
  return !routeDay || routeDay === getCurrentRouteVisitDay();
}

function buildDefaultRouteAssignment(route: {
  id: string;
  code: string;
  name: string;
  owner_operator_id?: string | null;
  visit_day?: string | null;
}, userId: string, assignedDate: string): RouteAssignment {
  return {
    id: `default-route-${route.id}-${assignedDate}`,
    route_id: route.id,
    user_id: userId,
    assigned_date: assignedDate,
    is_active: true,
    routes: {
      id: route.id,
      code: route.code,
      name: route.name,
      owner_operator_id: route.owner_operator_id ?? null,
      visit_day: route.visit_day ?? null,
    },
  };
}

function executionMatchesScope(execution: RouteExecution | null | undefined, operatorIds: string[]) {
  if (operatorIds.length === 0) return true;
  return operatorIds.includes(String(execution?.operator_id ?? ''));
}

async function executionInCurrentJourney(execution: RouteExecution | null, sellerId: string, operatorIds: string[]) {
  if (!execution || !executionMatchesScope(execution, operatorIds)) return null;
  const journey = latestJourney((await getSellerJourneys(sellerId)).filter(row =>
    operatorIds.length === 0 || operatorIds.includes(String(row.operator_id ?? ''))));
  return executionBelongsToJourney(execution, journey) ? execution : null;
}

export async function getCachedRouteExecutionForCurrentJourney(sellerId: string, routeId: string, scope?: RouteExecutionScope | string | null) {
  return executionInCurrentJourney((await getCachedRouteExecution(sellerId, routeId)) as unknown as RouteExecution | null,
    sellerId, normalizeOperatorScope(scope));
}

function normalizeRouteExecution(raw: unknown): RouteExecution | null {
  if (!raw || typeof raw !== 'object') return null;

  const record = raw as RouteExecution & {
    routes?: { owner_operator_id?: string | null; visit_day?: string | null } | Array<{ owner_operator_id?: string | null; visit_day?: string | null }> | null;
  };
  const route = Array.isArray(record.routes) ? record.routes[0] : record.routes;

  return {
    ...record,
    operator_id: record.operator_id ?? route?.owner_operator_id ?? null,
    route_visit_day: route?.visit_day ?? record.route_visit_day ?? null,
  };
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

export async function getActiveAssignmentForSeller(userId: string, assignedDate = getTodayDateKey(), scope?: RouteExecutionScope | string | null, preferredRouteId?: string) {
  const assignments = await getAssignedRoutesForDate(userId, normalizeOperatorScope(scope), false, assignedDate);
  const assignment = preferredRouteId ? assignments.find(row => row.route_id === preferredRouteId) ?? null : assignments.length === 1 ? assignments[0] : null;
  if (assignment && !assignment.combination_id) await cacheRouteAssignment(assignment as unknown as Record<string, unknown>);
  return assignment;
}

export async function getRouteAssignmentOfflineFirst(userId: string, scope?: RouteExecutionScope | string | null, localOnly = false, preferredRouteId?: string) {
  const operatorIds = normalizeOperatorScope(scope);
  const journey = latestJourney((await getSellerJourneys(userId)).filter(row =>
    operatorIds.length === 0 || operatorIds.includes(String(row.operator_id ?? ''))));
  if (journey?.route_id && (journey.status === 'active' || businessDateKey(journey.started_at) === getTodayDateKey())) {
    const combined = await readCombinationDay(userId, businessDateKey(journey.started_at), localOnly);
    if (combined?.primary_route_id === journey.route_id && (!operatorIds.length || operatorIds.includes(combined.operator_id))) return combinationAssignment(combined);
    const cached = await getCachedRouteAssignmentForRoute(userId, journey.route_id, operatorIds);
    if (cached) return cached as unknown as RouteAssignment;
    if (navigator.onLine && !localOnly) {
      const { data, error } = await supabase.from('routes')
        .select('id,code,name,owner_operator_id,visit_day').eq('id', journey.route_id).single();
      if (!error && data && (operatorIds.length === 0 || operatorIds.includes(String(data.owner_operator_id)))) {
        return buildDefaultRouteAssignment(data, userId, businessDateKey(journey.started_at));
      }
    }
  }

  const recoveries = await readRecoverySnapshot(false).catch(() => null);
  const extra = recoveries?.requests.find(r => r.seller_id === userId && r.status === 'approved' && r.target_date === getTodayDateKey()
    && (operatorIds.length === 0 || operatorIds.includes(r.operator_id)));
  const recoveryRoute = extra && recoveries?.routes.find(r => r.id === extra.target_route_id && r.seller_id === userId);
  if (recoveryRoute && routeMatchesCurrentVisitDay(recoveryRoute)) return buildDefaultRouteAssignment({ ...recoveryRoute, code: recoveryRoute.code ?? '' }, userId, getTodayDateKey());
  const select = (rows: RouteAssignment[]) => preferredRouteId ? rows.find(row => row.route_id === preferredRouteId) ?? null : rows.length === 1 ? rows[0] : null;
  if (!navigator.onLine || localOnly) return select(await getAssignedRoutesForDate(userId, operatorIds, true));
  try { return await getActiveAssignmentForSeller(userId, getTodayDateKey(), scope, preferredRouteId); }
  catch (error) {
    const code = String((error as {code?: string})?.code ?? '');
    if (code === '42501' || code.startsWith('PGRST30')) throw error;
    return select(await getAssignedRoutesForDate(userId, operatorIds, true));
  }
}

export async function getRouteStops(routeId: string, date = new Date()) {
  const { data, error } = await supabase
    .from('route_stores')
    .select(
      `
      id,
      route_id,
      store_id,
      sequence,
      is_active,
      visit_cycle_start_date,
      routes (
        id,
        owner_operator_id
      ),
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
    .eq('route_id', routeId)
    .eq('is_active', true)
    .order('sequence', { ascending: true });

  if (error) throw error;

  const stops = getOperationalRouteStoresForDate((data ?? []).map(normalizeRouteStop), date).filter((stop) => {
    const routeOwnerId = String((stop as unknown as Record<string, { owner_operator_id?: string | null } | null>).routes?.owner_operator_id ?? '');
    const storeOwnerId = String(stop.stores?.owner_operator_id ?? '');
    return !routeOwnerId || !storeOwnerId || routeOwnerId === storeOwnerId;
  });
  await cacheRouteStops(stops as unknown as Record<string, unknown>[]);
  return effectiveDailyRouteStops(routeId,stops,businessDateKey(date));
}

export async function getRouteStopsOfflineFirst(routeId: string, date = new Date(), localOnly = false) {
  const seller = getSyncIdentity().userId;
  if (seller) {
    const combination = await readCombinationDay(seller, businessDateKey(date), localOnly);
    if (combination?.primary_route_id === routeId) return combinationProgressStops(combination);
  }
  if (!navigator.onLine || localOnly) {
    return effectiveDailyRouteStops(routeId,getOperationalRouteStoresForDate((await getCachedRouteStops(routeId)) as unknown as RouteStoreStop[],date),businessDateKey(date),false);
  }

  try {
    // An empty successful calendar is authoritative; never replace it with old stops.
    return await getRouteStops(routeId, date);
  } catch (error) {
    console.warn('[routeExecution] using cached route stops', error);
  }

  return effectiveDailyRouteStops(routeId,getOperationalRouteStoresForDate((await getCachedRouteStops(routeId)) as unknown as RouteStoreStop[],date),businessDateKey(date),false);
}

export async function getRouteVisits(routeId: string, sellerId: string) {
  const { data, error } = await supabase
    .from('visits')
    .select('*')
    .eq('route_id', routeId)
    .eq('seller_id', sellerId)
    .is('deleted_at', null);

  if (error) throw error;

  return (data ?? []) as RouteVisit[];
}

export async function getRouteVisitsOfflineFirst(routeId: string, sellerId: string, localOnly = false) {
  const identity = getSyncIdentity();
  if (!navigator.onLine || localOnly) {
    return (await getCachedVisits(routeId, sellerId)) as unknown as RouteVisit[];
  }

  try {
    const visits = await getRouteVisits(routeId, sellerId);
    assertSyncIdentity(identity);
    await cacheRemoteVisits(visits as unknown as Record<string, unknown>[]);
    const cachedVisits = await getCachedVisits(routeId, sellerId);
    assertSyncIdentity(identity);
    const merged = new Map<string, RouteVisit>();
    for (const visit of [...visits, ...(cachedVisits as unknown as RouteVisit[])]) {
      const id = String((visit as unknown as Record<string, unknown>).remote_id ?? visit.id);
      const previous = merged.get(id);
      // Server terminal states cannot reopen. Keep pending local work in the
      // cache/queue, but do not route the seller back to a confirmed closed visit.
      if (previous && ['cerrada', 'completada'].includes(previous.status)
        && !['cerrada', 'completada'].includes(visit.status)) continue;
      merged.set(id, visit);
    }
    return [...merged.values()];
  } catch (error) {
    assertSyncIdentity(identity);
    console.warn('[routeExecution] using cached visits', error);
    return (await getCachedVisits(routeId, sellerId)) as unknown as RouteVisit[];
  }
}

export async function getActiveRouteExecution(routeId: string, sellerId: string, scope?: RouteExecutionScope | string | null) {
  const operatorIds = normalizeOperatorScope(scope);
  const { data, error } = await supabase
    .from('route_executions')
    .select(ROUTE_EXECUTION_SELECT)
    .eq('route_id', routeId)
    .eq('seller_id', sellerId)
    .eq('status', 'active')
    .is('deleted_at', null)
    .order('started_at', { ascending: false })
    .limit(20);

  if (error) throw error;

  return (data ?? []).map(normalizeRouteExecution).find((execution) =>
    executionMatchesScope(execution, operatorIds),
  ) ?? null;
}

export async function getActiveRouteExecutionForSeller(sellerId: string, scope?: RouteExecutionScope | string | null) {
  const operatorIds = normalizeOperatorScope(scope);
  const { data, error } = await supabase
    .from('route_executions')
    .select(ROUTE_EXECUTION_SELECT)
    .eq('seller_id', sellerId)
    .eq('status', 'active')
    .is('deleted_at', null)
    .order('started_at', { ascending: false })
    .limit(20);

  if (error) throw error;

  return (data ?? []).map(normalizeRouteExecution).find((execution) =>
    executionMatchesScope(execution, operatorIds),
  ) ?? null;
}

export async function getActiveRouteExecutionOfflineFirst(routeId: string, sellerId: string, scope?: RouteExecutionScope | string | null) {
  const operatorIds = normalizeOperatorScope(scope);
  if (!navigator.onLine) {
    return executionInCurrentJourney((await getCachedActiveRouteExecution(sellerId, routeId, operatorIds)) as unknown as RouteExecution | null, sellerId, operatorIds);
  }

  try {
    const execution = await executionInCurrentJourney(await getActiveRouteExecution(routeId, sellerId, scope), sellerId, operatorIds);
    if (execution) {
      const localExecution = (await getCachedRouteExecution(sellerId, routeId).catch(() => null)) as unknown as RouteExecution | null;
      if (localExecution?.status === 'completed' && new Date(localExecution.completed_at ?? '').getTime() >= new Date(execution.started_at ?? '').getTime()) return localExecution;
      await cacheRouteExecution(execution as unknown as Record<string, unknown>);
      return execution;
    }
  } catch (error) {
    console.warn('[routeExecution] using cached route execution', error);
  }

  return executionInCurrentJourney((await getCachedActiveRouteExecution(sellerId, routeId, operatorIds)) as unknown as RouteExecution | null, sellerId, operatorIds);
}

export async function getActiveSellerRouteExecutionOfflineFirst(sellerId: string, scope?: RouteExecutionScope | string | null, localOnly = false) {
  const operatorIds = normalizeOperatorScope(scope);
  if (!navigator.onLine || localOnly) {
    const execution = (await getCachedActiveRouteExecution(sellerId, undefined, operatorIds)) as unknown as RouteExecution | null;
    if (!execution) return null;
    return executionInCurrentJourney(execution, sellerId, operatorIds);
  }

  let remoteLookupSucceeded = false;
  try {
    const execution = await executionInCurrentJourney(await getActiveRouteExecutionForSeller(sellerId, scope), sellerId, operatorIds);
    remoteLookupSucceeded = true;
    if (execution) {
      const localExecution = (await getCachedRouteExecution(sellerId, execution.route_id).catch(() => null)) as unknown as RouteExecution | null;
      if (localExecution?.status === 'completed' && new Date(localExecution.completed_at ?? '').getTime() >= new Date(execution.started_at ?? '').getTime()) return localExecution;
      await cacheRouteExecution(execution as unknown as Record<string, unknown>);
      return execution;
    }
  } catch (error) {
    console.warn('[routeExecution] using cached active route execution', error);
  }

  const execution = (await getCachedActiveRouteExecution(sellerId, undefined, operatorIds)) as unknown as RouteExecution | null;
  if (!execution) return null;
  // An empty remote result must not discard an active journal still waiting
  // for synchronization, including retryable/error states after app suspension.
  if (remoteLookupSucceeded && (execution as RouteExecution & { sync_status?: string }).sync_status === 'synced') return null;
  return executionInCurrentJourney(execution, sellerId, operatorIds);
}

export async function getRouteExecutionForAssignment(routeAssignmentId: string, sellerId: string, scope?: RouteExecutionScope | string | null) {
  const operatorIds = normalizeOperatorScope(scope);
  const { data, error } = await supabase
    .from('route_executions')
    .select(ROUTE_EXECUTION_SELECT)
    .eq('route_assignment_id', routeAssignmentId)
    .eq('seller_id', sellerId)
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;

  const execution = normalizeRouteExecution(data);
  if (execution && !executionMatchesScope(execution, operatorIds)) return null;

  return execution;
}

export async function getRouteExecutionForAssignmentOfflineFirst(routeAssignmentId: string, sellerId: string, scope?: RouteExecutionScope | string | null, localOnly = false) {
  const operatorIds = normalizeOperatorScope(scope);
  if (routeAssignmentId.startsWith('combination:')) {
    const plan = await readCombinationDay(sellerId, getTodayDateKey(), localOnly);
    if (!plan || 'combination:' + plan.id !== routeAssignmentId || !plan.execution_id) return null;
    return getCachedRouteExecutionForCurrentJourney(sellerId, plan.primary_route_id, scope);
  }
  if (!navigator.onLine || localOnly) {
    const cached = (await getCachedRouteExecutionForAssignment(sellerId, routeAssignmentId)) as unknown as RouteExecution | null;
    return executionInCurrentJourney(cached, sellerId, operatorIds);
  }

  try {
    const execution = await executionInCurrentJourney(await getRouteExecutionForAssignment(routeAssignmentId, sellerId, scope), sellerId, operatorIds);
    if (execution) {
      await cacheRouteExecution(execution as unknown as Record<string, unknown>);
      return execution;
    }
  } catch (error) {
    console.warn('[routeExecution] using cached assignment execution', error);
  }

  const cached = (await getCachedRouteExecutionForAssignment(sellerId, routeAssignmentId)) as unknown as RouteExecution | null;
  return executionInCurrentJourney(cached, sellerId, operatorIds);
}

export async function updateRouteExecutionAsActive(
  executionId: string,
  assignment: RouteAssignment,
  sellerId: string,
  currentStoreId: string | null,
  existingStartedAt?: string | null,
) {
  const operatorId = getRouteOwnerId(assignment);
  if (!operatorId) throw new Error('La ruta no tiene operador asignado.');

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
    .select(ROUTE_EXECUTION_SELECT)
    .single();

  if (error) throw error;

  return { ...normalizeRouteExecution(data), operator_id: operatorId, seller_load_id: sellerLoadId } as RouteExecution;
}

export async function startRouteExecution(assignment: RouteAssignment, sellerId: string, currentStoreId: string | null) {
  const operatorId = getRouteOwnerId(assignment);
  if (!operatorId) throw new Error('La ruta no tiene operador asignado.');

  const sellerLoadId = await getSellerLoadIdForRoute(assignment, sellerId);
  const routeAssignmentId = /^[0-9a-f-]{36}$/i.test(assignment.id) ? assignment.id : null;
  await beginSellerJourney(sellerId, operatorId, assignment.route_id);
  if (assignment.combination_id) {
    const started = await getCachedActiveRouteExecution(sellerId, assignment.route_id, [operatorId]);
    if (!started) throw new Error('No se recibió el inicio completo del recorrido combinado. Actualiza la ruta.');
    return started as unknown as RouteExecution;
  }
  const localExecution = await saveLocalRouteExecution({
    route_assignment_id: routeAssignmentId,
    route_id: assignment.route_id,
    seller_id: sellerId,
    operator_id: operatorId,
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
        ROUTE_EXECUTION_SELECT
      )
      .single();

    if (error) throw error;

    return normalizeRouteExecution(data) as RouteExecution;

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
    .select(ROUTE_EXECUTION_SELECT)
    .single();

  if (error) throw error;

  return normalizeRouteExecution(data) as RouteExecution;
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
  if (stops.some(s => s.combination_id)) return calculateSellerRouteProgress(stops, visits);
  const routeStoreIds = new Set(stops.map(stop => stop.store_id));
  const completedStoreIds = new Set(
    effectiveRouteVisits(visits)
      .filter((visit) => routeStoreIds.has(visit.store_id) && (visit.status === 'cerrada' || visit.status === 'completada'))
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
