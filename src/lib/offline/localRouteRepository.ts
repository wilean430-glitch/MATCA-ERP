import { offlineDb } from '@/lib/offline/db';
import { createLocalId, nowIso } from '@/lib/offline/offlineTypes';
import { enqueueOfflineOperation } from '@/lib/offline/sync-engine';
import { cacheRemoteRows } from '@/lib/offline/remoteCache';
import { executionBelongsToJourney, latestJourney, type JourneyPeriod } from '@/domain/seller-operation/journeyPeriod';

export async function cacheRouteAssignment(record: Record<string, unknown>) {
  const localId = String(record.id ?? createLocalId('route_assignment'));
  const now = nowIso();

  await offlineDb.routeAssignments.put({
    ...record,
    local_id: localId,
    remote_id: String(record.id ?? ''),
    sync_status: 'synced',
    created_offline_at: now,
    updated_offline_at: now,
  });
}

export async function replaceCachedRouteAssignmentForUser(userId: string, record: Record<string, unknown> | null) {
  await offlineDb.transaction('rw', offlineDb.routeAssignments, async () => {
    await offlineDb.routeAssignments.where('user_id').equals(userId).delete();
    if (record) await cacheRouteAssignment(record);
  });
}

export async function cacheRouteStops(stops: Record<string, unknown>[]) {
  const now = nowIso();

  await offlineDb.routeStops.bulkPut(
    stops.map((stop) => ({
      ...stop,
      local_id: String(stop.id ?? createLocalId('route_stop')),
      remote_id: String(stop.id ?? ''),
      sync_status: 'synced',
      created_offline_at: now,
      updated_offline_at: now,
    })),
  );

  const stores = stops
    .map((stop) => stop.stores)
    .filter((store): store is Record<string, unknown> => Boolean(store && typeof store === 'object'));

  await cacheRemoteRows('stores', stores);
}

export async function cacheRouteExecution(record: Record<string, unknown>) {
  await cacheRemoteRows('routeExecutions', [record]);
}

export async function getCachedRouteStops(routeId: string) {
  return (await offlineDb.routeStops.where('route_id').equals(routeId).sortBy('sequence'))
    .filter(stop => stop.is_active !== false && stop.active !== false && !stop.deleted_at && !stop.sync_unavailable_at);
}

export async function getCachedRouteVisits(routeId: string, sellerId: string) {
  const visits = await offlineDb.visits.where('route_id').equals(routeId).toArray();
  return visits.filter(row => !row.sync_unavailable_at).filter((visit) => visit.seller_id === sellerId);
}

export async function getCachedRouteAssignment(userId: string, ownerOperatorIds: string[] = [], assignedDate?: string) {
  const assignments = await offlineDb.routeAssignments.where('user_id').equals(userId).toArray();
  return sortByMostRecent(
    assignments
      .filter(row => !row.sync_unavailable_at)
      .filter((assignment) => assignment.is_active !== false)
      .filter((assignment) => !assignedDate || assignment.assigned_date === assignedDate)
      .filter((assignment) => recordMatchesOwnerScope(assignment, ownerOperatorIds)),
  )[0] ?? null;
}

export async function getCachedRouteAssignmentForRoute(userId: string, routeId: string, ownerOperatorIds: string[] = []) {
  const assignments = await offlineDb.routeAssignments.where('user_id').equals(userId).toArray();
  return sortByMostRecent(
    assignments
      .filter(row => !row.sync_unavailable_at)
      .filter((assignment) => assignment.route_id === routeId && assignment.is_active !== false)
      .filter((assignment) => recordMatchesOwnerScope(assignment, ownerOperatorIds)),
  )[0] ?? null;
}

function executionIsAvailable(record: Record<string, unknown>) {
  return !record.deleted_at && !record.sync_unavailable_at && record.is_active !== false && record.active !== false;
}

function requireAvailableExecution<T extends Record<string, unknown>>(record: T) {
  if (!executionIsAvailable(record)) {
    throw Object.assign(new Error('Esta ejecucion fue retirada. Inicia una jornada nueva; el registro anterior se conserva para revision.'), { code: 'SYNC_CONFLICT' });
  }
  return record;
}

async function findExistingRouteExecution(localId: string, payload: Record<string, unknown>) {
  const direct = await offlineDb.routeExecutions.get(localId);
  if (direct) return requireAvailableExecution(direct);

  const byPayloadLocalId = payload.local_id ? await offlineDb.routeExecutions.get(String(payload.local_id)) : null;
  if (byPayloadLocalId) return requireAvailableExecution(byPayloadLocalId);

  const remoteId = payload.remote_id ?? payload.id;
  if (remoteId) {
    const byRemoteId = (
      await offlineDb.routeExecutions
        .where('remote_id')
        .equals(String(remoteId))
        .toArray()
        .catch(() => [])
    )[0];
    if (byRemoteId) return requireAvailableExecution(byRemoteId);
  }

  const routeId = payload.route_id ? String(payload.route_id) : null;
  const sellerId = payload.seller_id ? String(payload.seller_id) : null;
  if (!routeId || !sellerId) return null;
  if (payload.status === 'pending') return null;

  const executions = await offlineDb.routeExecutions.where('seller_id').equals(sellerId).toArray();
  const journey = latestJourney((await offlineDb.sellerJourneys.where('seller_id').equals(sellerId).toArray())
    .filter((row): row is typeof row & JourneyPeriod => executionIsAvailable(row)
      && typeof row.started_at === 'string' && typeof row.seller_id === 'string' && ['active', 'completed'].includes(String(row.status))));
  return executions.find((execution) => executionIsAvailable(execution) && executionBelongsToJourney({
    started_at: typeof execution.started_at === 'string' ? execution.started_at : null,
    route_id: typeof execution.route_id === 'string' ? execution.route_id : null, status: String(execution.status),
  }, journey)
    && execution.route_id === routeId && execution.status === 'active') ?? null;
}

export async function saveLocalRouteExecution(payload: Record<string, unknown>) {
  requireAvailableExecution(payload);
  return offlineDb.transaction('rw', offlineDb.routeExecutions, offlineDb.sellerJourneys, offlineDb.syncQueue, async () => {
  const requestedId = String(payload.local_id ?? payload.id ?? createLocalId('route_execution'));
  const now = nowIso();
  const existing = await findExistingRouteExecution(requestedId, payload);
  const localId = String(existing?.local_id ?? existing?.id ?? requestedId);
  const remoteId = existing?.remote_id ?? (payload.remote_id ? String(payload.remote_id) : null);
  const record = {
    ...(existing ?? {}),
    ...payload,
    started_at: existing?.started_at ?? payload.started_at,
    id: localId,
    local_id: localId,
    remote_id: remoteId,
    sync_status: 'pending' as const,
    created_offline_at: String(existing?.created_offline_at ?? payload.created_at ?? now),
    updated_offline_at: now,
  };
  const syncPayload = { ...record, id: localId };

  await offlineDb.routeExecutions.put(record);
  await enqueueOfflineOperation({
    localId,
    entityName: 'route_execution',
    tableName: 'route_executions',
    operation: remoteId ? 'update' : existing ? 'update' : 'insert',
    payload: syncPayload,
  });

  return record;
  });
}

export async function getCachedActiveRouteExecution(sellerId: string, routeId?: string, ownerOperatorIds: string[] = []) {
  const executions = await offlineDb.routeExecutions.where('seller_id').equals(sellerId).toArray();
  return sortRouteExecutions(
    executions
      .filter(executionIsAvailable)
      .filter((execution) => execution.status === 'active' && (!routeId || execution.route_id === routeId))
      .filter((execution) => recordMatchesOperatorScope(execution, ownerOperatorIds)),
  )[0] ?? null;
}

export async function getCachedRouteExecution(sellerId: string, routeId: string) {
  const executions = await offlineDb.routeExecutions.where('seller_id').equals(sellerId).toArray();
  return sortRouteExecutions(executions.filter(executionIsAvailable).filter((execution) => execution.route_id === routeId))[0] ?? null;
}

export async function getCachedRouteExecutionForAssignment(sellerId: string, routeAssignmentId: string) {
  const executions = await offlineDb.routeExecutions.where('seller_id').equals(sellerId).toArray();
  return sortRouteExecutions(executions.filter(executionIsAvailable).filter((execution) => execution.route_assignment_id === routeAssignmentId))[0] ?? null;
}

export async function saveCachedRouteProgress(routeId: string, sellerId: string, nextStoreId: string | null) {
  const executions = await offlineDb.routeExecutions.where('seller_id').equals(sellerId).toArray();
  const execution = sortRouteExecutions(executions.filter(executionIsAvailable).filter((record) => record.route_id === routeId && (record.status === 'active' || record.status === 'completed')))[0];

  if (!execution) return null;
  if (execution.status === 'completed') return execution;

  return saveLocalRouteExecution({
    ...execution,
    current_store_id: nextStoreId,
    // Completing the last store does not end the seller's working journey.
    status: execution.status,
    completed_at: execution.completed_at,
    updated_offline_at: nowIso(),
  });
}

export async function getCachedStore(storeId: string) {
  return (await offlineDb.stores.where('id').equals(storeId).toArray()).find(row => !row.sync_unavailable_at);
}

function sortRouteExecutions<T extends Record<string, unknown>>(executions: T[]) {
  return [...executions].sort((left, right) => {
    const leftStatus = left.status === 'active' ? 0 : left.status === 'pending' ? 1 : 2;
    const rightStatus = right.status === 'active' ? 0 : right.status === 'pending' ? 1 : 2;
    if (leftStatus !== rightStatus) return leftStatus - rightStatus;

    return getRecordTimestamp(right) - getRecordTimestamp(left);
  });
}

function sortByMostRecent<T extends Record<string, unknown>>(records: T[]) {
  return [...records].sort((left, right) => getRecordTimestamp(right) - getRecordTimestamp(left));
}

function getRecordTimestamp(record: Record<string, unknown>) {
  const value =
    record.updated_offline_at ??
    record.updated_at ??
    record.started_at ??
    record.assigned_date ??
    record.created_offline_at ??
    record.created_at;

  if (!value) return 0;

  const time = new Date(String(value)).getTime();
  return Number.isFinite(time) ? time : 0;
}

function recordMatchesOwnerScope(record: Record<string, unknown>, ownerOperatorIds: string[]) {
  if (ownerOperatorIds.length === 0) return true;
  const route = record.routes;
  const ownerOperatorId =
    route && typeof route === 'object'
      ? String((route as Record<string, unknown>).owner_operator_id ?? '')
      : String(record.owner_operator_id ?? record.operator_id ?? '');

  return ownerOperatorIds.includes(ownerOperatorId);
}

function recordMatchesOperatorScope(record: Record<string, unknown>, ownerOperatorIds: string[]) {
  if (ownerOperatorIds.length === 0) return true;
  return ownerOperatorIds.includes(String(record.operator_id ?? ''));
}
