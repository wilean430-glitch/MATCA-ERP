import { offlineDb } from '@/lib/offline/db';
import { createLocalId, nowIso, SyncQueueRecord } from '@/lib/offline/offlineTypes';

const executionFields = ['route_assignment_id', 'route_id', 'seller_id', 'operator_id', 'seller_load_id',
  'started_at', 'completed_at', 'current_store_id', 'status'] as const;
const timestamp = (value: unknown) => typeof value === 'string' ? Date.parse(value) : NaN;

// Only recover a new departure demonstrably written over a withdrawn, previously
// acknowledged execution. Missing rows alone never authorize recreation.
export async function recoverWithdrawnExecution(
  record: SyncQueueRecord,
  userId: string,
  confirmRemoteState: (oldId: string, journey: Record<string, unknown>) => Promise<boolean>,
  assertSession: () => void,
) {
  const payload = record.payload;
  const retiredAt = timestamp(payload.sync_unavailable_at);
  const startedAt = timestamp(payload.started_at);
  if (!record.id || record.entityName !== 'route_execution' || record.tableName !== 'route_executions'
    || record.actorUserId !== userId || payload.seller_id !== userId || payload.status !== 'active'
    || payload.completed_at || !['error', 'pending'].includes(record.status) || record.retryCount < 1 || record.operation !== 'update'
    || !payload.operator_id || payload.remote_id !== record.localId
    || timestamp(payload.deleted_at) !== retiredAt || !(retiredAt < timestamp(record.createdAt))
    || !(timestamp(record.createdAt) <= startedAt)) return false;

  const local = await offlineDb.routeExecutions.get(record.localId);
  if (!local || local.remote_id !== record.localId || local.seller_id !== userId
    || local.started_at !== payload.started_at || local.sync_unavailable_at !== payload.sync_unavailable_at
    || local.deleted_at !== payload.deleted_at || local.status !== 'active' || local.completed_at) return false;

  const history = (await offlineDb.syncQueue.where('localId').equals(record.localId).toArray())
    .filter(row => row.id !== record.id && row.entityName === 'route_execution' && row.status === 'synced'
      && row.actorUserId === userId && row.payload.seller_id === userId
      && row.payload.route_id === payload.route_id && row.payload.operator_id === payload.operator_id
      && !row.payload.deleted_at && !row.payload.sync_unavailable_at
      && timestamp(row.payload.started_at) < retiredAt && timestamp(row.updatedAt) < retiredAt)
    .sort((a, b) => timestamp(b.updatedAt) - timestamp(a.updatedAt))[0];
  if (!history) return false;

  const journeys = (await offlineDb.sellerJourneys.where('seller_id').equals(userId).toArray())
    .filter(row => row.status === 'active' && row.sync_status === 'synced' && !row.deleted_at && !row.sync_unavailable_at
      && !row.finished_at && row.route_id === payload.route_id && row.operator_id === payload.operator_id
      && retiredAt < timestamp(row.started_at) && timestamp(row.started_at) <= startedAt);
  if (journeys.length !== 1) return false;
  const journey = journeys[0];
  if (!await confirmRemoteState(record.localId, journey)) return false;
  assertSession();

  return offlineDb.transaction('rw', offlineDb.tables, async () => {
    assertSession();
    const latest = await offlineDb.syncQueue.get(record.id!);
    const currentLocal = await offlineDb.routeExecutions.get(record.localId);
    const currentJourney = await offlineDb.sellerJourneys.get(journey.local_id);
    if (!latest || JSON.stringify(latest) !== JSON.stringify(record)
      || JSON.stringify(currentLocal) !== JSON.stringify(local)
      || JSON.stringify(currentJourney) !== JSON.stringify(journey)) return false;
    const siblings = await offlineDb.routeExecutions.where('seller_id').equals(userId).toArray();
    if (siblings.some(row => row.local_id !== record.localId && row.status === 'active'
      && !row.deleted_at && !row.sync_unavailable_at && row.active !== false && row.is_active !== false)) return false;
    const closures = await offlineDb.routeClosures.toArray();
    if (closures.some(row => row.route_execution_id === record.localId || row.route_execution_id === payload.remote_id)) return false;

    const newId = createLocalId('route_execution');
    const now = nowIso();
    const newLocal = {
      ...Object.fromEntries(executionFields.filter(field => field in payload).map(field => [field, payload[field]])),
      id: newId, local_id: newId, remote_id: null, sync_status: 'pending' as const,
      created_offline_at: local.created_offline_at, updated_offline_at: now,
    };
    await offlineDb.recoverySnapshots.put({
      key: `matca:withdrawn-execution-recovery:${userId}:${record.id}:${record.revision ?? 0}`,
      userId,
      value: JSON.stringify({ recoveredAt: now, oldLocal: local, oldQueue: record, historicalQueueId: history.id,
        journeyId: journey.local_id, replacementId: newId }),
    });
    await offlineDb.routeExecutions.put({
      ...history.payload, id: record.localId, local_id: record.localId, remote_id: record.localId,
      sync_status: 'synced', sync_error: null,
      created_offline_at: String(history.payload.created_offline_at ?? history.createdAt), updated_offline_at: now,
      sync_unavailable_at: payload.sync_unavailable_at, deleted_at: payload.deleted_at, is_active: false, active: false,
    });
    await offlineDb.routeExecutions.put(newLocal);
    await offlineDb.syncQueue.update(record.id!, {
      localId: newId, operation: 'insert', payload: newLocal, revision: (record.revision ?? 0) + 1,
      status: 'pending', retryCount: 0, nextAttemptAt: null, errorMessage: null, updatedAt: now,
    });
    return true;
  });
}
