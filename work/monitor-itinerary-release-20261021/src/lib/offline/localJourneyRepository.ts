import { offlineDb } from '@/lib/offline/db';
import { createLocalId, nowIso } from '@/lib/offline/offlineTypes';
import { enqueueOfflineOperation } from '@/lib/offline/sync-engine';
import { latestJourney, type JourneyPeriod } from '@/domain/seller-operation/journeyPeriod';

export async function getSellerJourneys(sellerId: string) {
  return (await offlineDb.sellerJourneys.where('seller_id').equals(sellerId).toArray())
    .filter(row => !row.sync_unavailable_at).filter(row => !row.deleted_at) as unknown as JourneyPeriod[];
}

async function saveJourney(payload: JourneyPeriod) {
  return offlineDb.transaction('rw', offlineDb.sellerJourneys, offlineDb.syncQueue, async () => {
  const id = payload.id ?? createLocalId();
  const existing = await offlineDb.sellerJourneys.get(id);
  const now = nowIso();
  const row = { ...existing, ...payload, id, local_id: id, remote_id: existing?.remote_id ?? null,
    sync_status: 'pending' as const, created_offline_at: existing?.created_offline_at ?? now, updated_offline_at: now };
  await offlineDb.sellerJourneys.put(row);
  await enqueueOfflineOperation({ localId: id, entityName: 'seller_journey', tableName: 'seller_journeys',
    operation: 'upsert', payload: { ...payload, id, updated_at: now } });
  return row as unknown as JourneyPeriod;
  });
}

export async function beginSellerJourney(sellerId: string, operatorId?: string | null, routeId?: string | null, startedAt = nowIso()) {
  return offlineDb.transaction('rw', offlineDb.sellerJourneys, offlineDb.syncQueue, async () => {
  const current = latestJourney(await getSellerJourneys(sellerId));
  if (current?.status === 'active') {
    if (!current.route_id && routeId) return saveJourney({ ...current, route_id: routeId });
    return current;
  }
  return saveJourney({ seller_id: sellerId, operator_id: operatorId ?? null, route_id: routeId ?? null,
    started_at: startedAt, finished_at: null, status: 'active' });
  });
}

export async function finishSellerJourney(sellerId: string, finishedAt = nowIso(), expectedJourneyId?: string) {
  return offlineDb.transaction('rw', offlineDb.sellerJourneys, offlineDb.syncQueue, async () => {
  const current = latestJourney(await getSellerJourneys(sellerId));
  if (expectedJourneyId && current?.id !== expectedJourneyId) throw new Error('La jornada activa cambio. Actualiza el resumen antes de cerrarla.');
  if (!current || current.status === 'completed') return current;
  return saveJourney({ ...current, status: 'completed', finished_at: finishedAt });
  });
}
