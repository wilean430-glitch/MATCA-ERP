import { offlineDb } from '@/lib/offline/db';
import { createLocalId, nowIso } from '@/lib/offline/offlineTypes';
import { enqueueOfflineOperation } from '@/lib/offline/sync-engine';

function toRemotePayload(payload: Record<string, unknown>) {
  const {
    local_id,
    remote_id,
    sync_status,
    sync_error,
    created_offline_at,
    updated_offline_at,
    ...remotePayload
  } = payload;

  return remotePayload;
}

function isUuid(value: unknown) {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

async function findExistingVisit(localId: string, payload: Record<string, unknown>) {
  const direct = await offlineDb.visits.get(localId);
  if (direct) return direct;

  const byPayloadLocalId = payload.local_id ? await offlineDb.visits.get(String(payload.local_id)) : null;
  if (byPayloadLocalId) return byPayloadLocalId;

  const byRemoteId = (
    await offlineDb.visits
      .where('remote_id')
      .equals(localId)
      .toArray()
      .catch(() => [])
  )[0];

  return byRemoteId ?? null;
}

export async function saveLocalVisit(payload: Record<string, unknown>) {
  const requestedId = String(payload.local_id ?? payload.id ?? createLocalId('visit'));
  const now = nowIso();
  const existing = await findExistingVisit(requestedId, payload);
  const localId = String(existing?.local_id ?? existing?.id ?? requestedId);
  const existingRemoteId = existing?.remote_id;
  const remoteVisitId = isUuid(existingRemoteId) ? String(existingRemoteId) : isUuid(localId) ? localId : createLocalId('visit_remote');
  const record = {
    ...(existing ?? {}),
    ...payload,
    id: localId,
    local_id: localId,
    remote_id: existing?.remote_id ?? null,
    sync_status: 'pending' as const,
    created_offline_at: String(existing?.created_offline_at ?? payload.created_at ?? now),
    updated_offline_at: now,
  };
  const syncPayload = toRemotePayload({
    ...record,
    id: remoteVisitId,
  });

  await offlineDb.visits.put(record);
  await enqueueOfflineOperation({
    localId,
    entityName: 'visit',
    tableName: 'visits',
    operation: existing?.remote_id ? 'update' : 'upsert',
    payload: syncPayload,
  });

  return record;
}

export async function getCachedVisits(routeId: string, sellerId: string) {
  const visits = await offlineDb.visits.where('seller_id').equals(sellerId).toArray();
  return visits.filter((visit) => visit.route_id === routeId);
}

export async function getCachedOpenVisit(storeId: string, sellerId: string) {
  const visits = await offlineDb.visits.where('store_id').equals(storeId).toArray();
  return visits.find((visit) => visit.seller_id === sellerId && visit.status === 'en_curso') ?? null;
}

export async function cacheRemoteVisits(visits: Record<string, unknown>[]) {
  const now = nowIso();
  await offlineDb.visits.bulkPut(
    visits.map((visit) => ({
      ...visit,
      local_id: String(visit.id),
      remote_id: String(visit.id),
      sync_status: 'synced' as const,
      created_offline_at: String(visit.created_at ?? now),
      updated_offline_at: now,
    })),
  );
}
