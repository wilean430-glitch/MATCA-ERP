import { offlineDb } from '@/lib/offline/db';
import { createLocalId, nowIso } from '@/lib/offline/offlineTypes';
import { enqueueOfflineOperation } from '@/lib/offline/sync-engine';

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

  await offlineDb.stores.bulkPut(
    stores.map((store) => ({
      ...store,
      local_id: String(store.id),
      remote_id: String(store.id),
      sync_status: 'synced' as const,
      created_offline_at: now,
      updated_offline_at: now,
    })),
  );
}

export async function cacheRouteExecution(record: Record<string, unknown>) {
  const remoteId = record.id ? String(record.id) : null;
  const existing = await findExistingRouteExecution(String(record.local_id ?? record.id ?? ''), record);
  const localId = String(existing?.local_id ?? existing?.id ?? record.id ?? createLocalId('route_execution'));
  const now = nowIso();
  const keepLocalActiveState = existing?.status === 'active' && existing?.sync_status !== 'synced' && record.status === 'active';
  const nextRecord = keepLocalActiveState
    ? {
        ...record,
        ...existing,
        id: localId,
        local_id: localId,
        remote_id: remoteId ?? existing.remote_id ?? null,
        sync_status: existing.sync_status,
        updated_offline_at: String(existing.updated_offline_at ?? now),
      }
    : {
        ...(existing ?? {}),
        ...record,
        id: localId,
        local_id: localId,
        remote_id: remoteId ?? existing?.remote_id ?? null,
        sync_status: 'synced' as const,
        created_offline_at: String(existing?.created_offline_at ?? record.created_at ?? now),
        updated_offline_at: now,
      };

  await offlineDb.routeExecutions.put(nextRecord);
}

export async function getCachedRouteStops(routeId: string) {
  return offlineDb.routeStops.where('route_id').equals(routeId).sortBy('sequence');
}

export async function getCachedRouteVisits(routeId: string, sellerId: string) {
  const visits = await offlineDb.visits.where('route_id').equals(routeId).toArray();
  return visits.filter((visit) => visit.seller_id === sellerId);
}

export async function getCachedRouteAssignment(userId: string) {
  const assignments = await offlineDb.routeAssignments.where('user_id').equals(userId).toArray();
  return sortByMostRecent(assignments.filter((assignment) => assignment.is_active !== false))[0] ?? null;
}

export async function getCachedRouteAssignmentForRoute(userId: string, routeId: string) {
  const assignments = await offlineDb.routeAssignments.where('user_id').equals(userId).toArray();
  return sortByMostRecent(assignments.filter((assignment) => assignment.route_id === routeId && assignment.is_active !== false))[0] ?? null;
}

async function findExistingRouteExecution(localId: string, payload: Record<string, unknown>) {
  const direct = await offlineDb.routeExecutions.get(localId);
  if (direct) return direct;

  const byPayloadLocalId = payload.local_id ? await offlineDb.routeExecutions.get(String(payload.local_id)) : null;
  if (byPayloadLocalId) return byPayloadLocalId;

  const remoteId = payload.remote_id ?? payload.id;
  if (remoteId) {
    const byRemoteId = (
      await offlineDb.routeExecutions
        .where('remote_id')
        .equals(String(remoteId))
        .toArray()
        .catch(() => [])
    )[0];
    if (byRemoteId) return byRemoteId;
  }

  const routeId = payload.route_id ? String(payload.route_id) : null;
  const sellerId = payload.seller_id ? String(payload.seller_id) : null;
  if (!routeId || !sellerId) return null;
  if (payload.status === 'pending') return null;

  const executions = await offlineDb.routeExecutions.where('seller_id').equals(sellerId).toArray();
  return executions.find((execution) => execution.route_id === routeId && (execution.status === 'active' || execution.status === 'completed')) ?? null;
}

export async function saveLocalRouteExecution(payload: Record<string, unknown>) {
  const requestedId = String(payload.local_id ?? payload.id ?? createLocalId('route_execution'));
  const now = nowIso();
  const existing = await findExistingRouteExecution(requestedId, payload);
  const localId = String(existing?.local_id ?? existing?.id ?? requestedId);
  const remoteId = existing?.remote_id ?? (payload.remote_id ? String(payload.remote_id) : null);
  const record = {
    ...(existing ?? {}),
    ...payload,
    id: localId,
    local_id: localId,
    remote_id: remoteId,
    sync_status: 'pending' as const,
    created_offline_at: String(payload.created_at ?? now),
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
}

export async function getCachedActiveRouteExecution(sellerId: string, routeId?: string) {
  const executions = await offlineDb.routeExecutions.where('seller_id').equals(sellerId).toArray();
  return sortRouteExecutions(
    executions.filter((execution) => execution.status === 'active' && (!routeId || execution.route_id === routeId)),
  )[0] ?? null;
}

export async function getCachedRouteExecution(sellerId: string, routeId: string) {
  const executions = await offlineDb.routeExecutions.where('seller_id').equals(sellerId).toArray();
  return sortRouteExecutions(executions.filter((execution) => execution.route_id === routeId))[0] ?? null;
}

export async function getCachedRouteExecutionForAssignment(sellerId: string, routeAssignmentId: string) {
  const executions = await offlineDb.routeExecutions.where('seller_id').equals(sellerId).toArray();
  return sortRouteExecutions(executions.filter((execution) => execution.route_assignment_id === routeAssignmentId))[0] ?? null;
}

export async function saveCachedRouteProgress(routeId: string, sellerId: string, nextStoreId: string | null) {
  const executions = await offlineDb.routeExecutions.where('seller_id').equals(sellerId).toArray();
  const execution = sortRouteExecutions(executions.filter((record) => record.route_id === routeId && (record.status === 'active' || record.status === 'completed')))[0];

  if (!execution) return null;
  if (execution.status === 'completed') return execution;

  const updatedExecution = {
    ...execution,
    current_store_id: nextStoreId,
    status: nextStoreId ? execution.status : 'completed',
    completed_at: nextStoreId ? execution.completed_at : nowIso(),
    updated_offline_at: nowIso(),
  };

  await offlineDb.routeExecutions.put(updatedExecution);
  return updatedExecution;
}

export async function getCachedStore(storeId: string) {
  return offlineDb.stores.where('id').equals(storeId).first();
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
