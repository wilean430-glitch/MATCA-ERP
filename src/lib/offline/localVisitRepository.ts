import { offlineDb } from '@/lib/offline/db';
import { createLocalId, nowIso } from '@/lib/offline/offlineTypes';
import { enqueueOfflineOperation } from '@/lib/offline/sync-engine';
import { beginSellerJourney } from '@/lib/offline/localJourneyRepository';
import { cacheRemoteRows } from '@/lib/offline/remoteCache';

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
  return offlineDb.transaction('rw', offlineDb.visits, offlineDb.sellerJourneys, offlineDb.syncQueue, async () => {
  const requestedId = String(payload.local_id ?? payload.id ?? createLocalId('visit'));
  const now = nowIso();
  const existing = await findExistingVisit(requestedId, payload);
  if (!existing && payload.seller_id && ['en_curso', 'en_proceso', 'active', 'pendiente'].includes(String(payload.status ?? 'en_curso').toLowerCase())) {
    // The first visit must not precede the journey created in this same transaction.
    const arrival = String(payload.arrival_at ?? payload.created_at ?? now);
    const startedAt = Number.isFinite(new Date(arrival).getTime()) ? arrival : now;
    await beginSellerJourney(String(payload.seller_id), payload.operator_id ? String(payload.operator_id) : null,
      payload.route_id ? String(payload.route_id) : null, startedAt);
  }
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
  });
}

export async function getCachedVisits(routeId: string, sellerId: string) {
  const visits = await offlineDb.visits.where('seller_id').equals(sellerId).toArray();
  return visits.filter(row => !row.sync_unavailable_at).filter((visit) => visit.route_id === routeId);
}

export async function getCachedStoreVisitsForSeller(storeId: string, sellerId: string) {
  const visits = await offlineDb.visits.where('store_id').equals(storeId).toArray();
  return visits.filter(row => !row.sync_unavailable_at).filter((visit) => visit.seller_id === sellerId);
}

export async function getCachedOpenVisit(storeId: string, sellerId: string) {
  const visits = await offlineDb.visits.where('store_id').equals(storeId).toArray();
  return visits.filter(row => !row.sync_unavailable_at).find((visit) => visit.seller_id === sellerId && visit.status === 'en_curso') ?? null;
}

export async function cacheRemoteVisits(visits: Record<string, unknown>[]) {
  await cacheRemoteRows('visits', visits);
}
