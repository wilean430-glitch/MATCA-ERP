import { offlineDb } from '@/lib/offline/db';
import Dexie from 'dexie';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { createLocalId, nowIso } from '@/lib/offline/offlineTypes';
import { enqueueOfflineOperation } from '@/lib/offline/sync-engine';
import { businessDateKey, latestJourney, type JourneyPeriod } from '@/domain/seller-operation/journeyPeriod';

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

export type JourneyPreparation = {
  identity: ReturnType<typeof getSyncIdentity>; sellerId: string; operatorId: string | null; routeId: string | null;
  startedAt: string; expectedJourneyId?: string; allowCreate: boolean;
};
function validateActive(current: JourneyPeriod, p: JourneyPreparation) {
  if (businessDateKey(current.started_at) !== businessDateKey(p.startedAt)) throw Object.assign(new Error('Hay una jornada anterior abierta. Revisa sus visitas y después termina esa jornada; tus ventas y cobros se conservan.'), {code:'PREVIOUS_JOURNEY_OPEN'});
  if (p.operatorId && current.operator_id && p.operatorId !== current.operator_id) throw new Error('La jornada abierta pertenece a otro operador.');
  if (p.routeId && current.route_id && p.routeId !== current.route_id) throw new Error('Hay otra ruta en curso. Revisa la jornada o utiliza la combinación autorizada.');
}
export async function prepareSellerJourney(sellerId: string, operatorId?: string | null, routeId?: string | null, startedAt = nowIso()): Promise<JourneyPreparation> {
  if (Dexie.currentTransaction) throw Object.assign(new Error('La jornada debe prepararse antes de abrir el guardado local. No se cambió la visita.'), { code: 'LOCAL_PREPARATION_REQUIRED' });
  const identity = getSyncIdentity();
  if (!identity.userId || identity.userId !== sellerId) throw new Error('La cuenta cambió. Actualiza la sesión antes de iniciar la visita.');
  if (!businessDateKey(startedAt)) throw new Error('La fecha de inicio no es válida.');
  const p: JourneyPreparation = { identity, sellerId, operatorId: operatorId ?? null, routeId: routeId ?? null, startedAt, allowCreate: true };
  const current = latestJourney(await getSellerJourneys(sellerId)); assertSyncIdentity(identity);
  // An already-confirmed active journey is sufficient offline. Never reopen it
  // over the network for each store, and never do network work inside IndexedDB.
  if (current?.status === 'active') { validateActive(current, p); return { ...p, expectedJourneyId: current.id ?? current.local_id }; }
  const { beginCombinationIfPresent } = await import('@/features/routes/combinations/api'); assertSyncIdentity(identity);
  const combined = await beginCombinationIfPresent(sellerId, operatorId, routeId); assertSyncIdentity(identity);
  if (combined) {
    if (combined.status !== 'active') throw new Error('La jornada combinada ya terminó. Actualiza Mi día antes de continuar.');
    validateActive(combined, p); return { ...p, expectedJourneyId: combined.id ?? combined.local_id, allowCreate: false };
  }
  return p;
}
// Pure local commit: callers may include this in a larger visits/outbox transaction.
export async function ensureLocalSellerJourney(p: JourneyPreparation) {
  assertSyncIdentity(p.identity);
  if (p.identity.userId !== p.sellerId) throw new Error('La jornada no pertenece a la sesión actual.');
  const current = latestJourney(await getSellerJourneys(p.sellerId)); assertSyncIdentity(p.identity);
  if (p.expectedJourneyId && (current?.id ?? current?.local_id) !== p.expectedJourneyId) throw new Error('La jornada cambió mientras se preparaba la visita. Actualiza antes de continuar.');
  if (current?.status === 'active') {
    validateActive(current, p);
    if ((!current.route_id && p.routeId) || (!current.operator_id && p.operatorId)) return saveJourney({ ...current, route_id: current.route_id ?? p.routeId, operator_id: current.operator_id ?? p.operatorId });
    return current;
  }
  if (p.expectedJourneyId || !p.allowCreate) throw new Error('La jornada cambió o terminó. Actualiza antes de iniciar la visita.');
  if ((await getSellerJourneys(p.sellerId)).some(j=>j.status==='completed' && businessDateKey(j.started_at)===businessDateKey(p.startedAt)))
    throw new Error('Tu jornada de ese día ya terminó. Solicita autorización para una jornada adicional desde Mi día.');
  assertSyncIdentity(p.identity);
  return saveJourney({ seller_id: p.sellerId, operator_id: p.operatorId, route_id: p.routeId,
    started_at: p.startedAt, finished_at: null, status: 'active' });
}
export async function beginSellerJourney(sellerId: string, operatorId?: string | null, routeId?: string | null, startedAt = nowIso()) {
  const prepared = await prepareSellerJourney(sellerId, operatorId, routeId, startedAt);
  return offlineDb.transaction('rw', offlineDb.sellerJourneys, offlineDb.syncQueue, async () => {
    const journey = await ensureLocalSellerJourney(prepared); assertSyncIdentity(prepared.identity); return journey;
  });
}

export async function finishSellerJourney(sellerId: string, finishedAt = nowIso(), expectedJourneyId?: string) {
  const identity = getSyncIdentity();
  if (!identity.userId || identity.userId !== sellerId) throw new Error('La jornada no pertenece a la sesión actual.');
  return offlineDb.transaction('rw', offlineDb.sellerJourneys, offlineDb.syncQueue, async () => {
  assertSyncIdentity(identity);
  const current = latestJourney(await getSellerJourneys(sellerId));
  if (expectedJourneyId && current?.id !== expectedJourneyId) throw new Error('La jornada activa cambio. Actualiza el resumen antes de cerrarla.');
  if (!current || current.status === 'completed') return current;
  const saved = await saveJourney({ ...current, status: 'completed', finished_at: finishedAt });
  assertSyncIdentity(identity); return saved;
  });
}
