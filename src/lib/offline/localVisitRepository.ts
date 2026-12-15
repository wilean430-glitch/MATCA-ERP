import { offlineDb } from '@/lib/offline/db';
import { createLocalId, nowIso } from '@/lib/offline/offlineTypes';
import { enqueueOfflineOperation } from '@/lib/offline/sync-engine';
import Dexie from 'dexie';
import { ensureLocalSellerJourney, prepareSellerJourney } from '@/lib/offline/localJourneyRepository';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { cacheRemoteRows } from '@/lib/offline/remoteCache';
import { scopedVisits, visitAliases, visitIsCurrent, visitIsFinished } from '@/features/seller/visit/visitLifecycle';
import { directAdminVisitWindow, isAdminDirectPreparation, type VisitPreparation } from '@/lib/offline/visitPreparation';
import { businessDateKey } from '@/domain/seller-operation/journeyPeriod';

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

const opening = (status: unknown) => ['en_curso', 'en_proceso', 'active', 'pendiente', 'reenviada_al_final'].includes(String(status ?? 'en_curso').toLowerCase());
function assertVisitOwner(existing: Record<string, unknown> | null, payload: Record<string, unknown>, actor: string) {
  if (payload.seller_id && payload.seller_id !== actor || existing?.seller_id && existing.seller_id !== actor) throw new Error('La visita pertenece a otra cuenta. Actualiza la sesión.');
  if (!existing) return;
  if (existing.administrative_closed_at && !sameRequestedFields(existing,payload)) throw new Error('Esta visita antigua ya fue regularizada. Su historial se conserva; inicia otra visita por separado.');
  for (const key of ['store_id', 'operator_id', 'route_id', 'repeat_of_visit_id']) if (existing[key] != null && payload[key] !== undefined && existing[key] !== payload[key]) throw new Error('La tienda, ruta, visita anterior u operador de una visita guardada no puede cambiar.');
  if (existing.deleted_at || existing.sync_unavailable_at) throw new Error('Esta visita ya no está disponible para editarse. Actualiza la ruta.');
  if (visitIsFinished(existing) && opening(payload.status)) throw new Error('Esta visita ya terminó. Actualiza la tienda para iniciar una visita nueva autorizada.');
}
function sameRequestedFields(existing: Record<string, unknown>, payload: Record<string, unknown>) {
  const ignored = new Set(['id', 'local_id', 'remote_id', 'sync_status', 'sync_error', 'created_offline_at', 'updated_offline_at', 'updated_at']);
  const normalize = (v: unknown): unknown => Array.isArray(v) ? v.map(normalize) : v && typeof v === 'object'
    ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, normalize(v)])) : v;
  return Object.entries(payload).every(([k, v]) => ignored.has(k) || JSON.stringify(normalize(v)) === JSON.stringify(normalize(existing[k])));
}
export async function saveLocalVisit(payload: Record<string, unknown>, prepared?: VisitPreparation) {
  const identity = getSyncIdentity(); if (!identity.userId) throw new Error('Inicia sesión antes de guardar la visita.');
  if (prepared) assertSyncIdentity(prepared.identity);
  const requestedId = String(payload.local_id ?? payload.id ?? createLocalId('visit'));
  const now = nowIso(), initial = await findExistingVisit(requestedId, payload); assertSyncIdentity(identity);
  assertVisitOwner(initial, payload, identity.userId);
  let preparation = prepared;
  if (!initial && payload.seller_id && opening(payload.status)) {
    const arrival = String(payload.arrival_at ?? payload.created_at ?? now);
    const startedAt = Number.isFinite(new Date(arrival).getTime()) ? arrival : now;
    if (!preparation) preparation = Dexie.currentTransaction ? {
      identity, sellerId: String(payload.seller_id), operatorId: payload.operator_id ? String(payload.operator_id) : null,
      routeId: payload.route_id ? String(payload.route_id) : null, startedAt, allowCreate: false,
    } : await prepareSellerJourney(String(payload.seller_id), payload.operator_id ? String(payload.operator_id) : null,
      payload.route_id ? String(payload.route_id) : null, startedAt);
    assertSyncIdentity(identity);
    if (preparation.sellerId !== payload.seller_id || preparation.operatorId !== (payload.operator_id ?? null)
      || preparation.routeId !== (payload.route_id ?? null)) throw new Error('La preparación no corresponde a esta visita. Actualiza la ruta.');
  }
  try {
  return await offlineDb.transaction('rw', [offlineDb.visits, offlineDb.sellerJourneys, offlineDb.syncQueue, ...(preparation && isAdminDirectPreparation(preparation) ? [offlineDb.authProfiles] : [])], async () => {
  assertSyncIdentity(identity);
  const existing = await findExistingVisit(requestedId, payload);
  assertSyncIdentity(identity); assertVisitOwner(existing, payload, identity.userId!);
  if (existing && sameRequestedFields(existing, payload)) return existing;
  if (!existing && payload.seller_id && opening(payload.status)) {
    if (!preparation) throw new Error('Actualiza la jornada antes de iniciar la visita.');
    const journey = isAdminDirectPreparation(preparation)
      ? await directAdminVisitWindow(preparation, String(payload.arrival_at ?? payload.created_at ?? now))
      : await ensureLocalSellerJourney(preparation);
    const scoped = scopedVisits(await offlineDb.visits.where('store_id').equals(String(payload.store_id ?? '')).toArray(),
      String(payload.seller_id), String(payload.operator_id ?? ''), String(payload.store_id ?? ''));
    const other = scoped.find(v => !visitIsFinished(v) && visitIsCurrent(v, journey));
    if (other) throw Object.assign(new Error('La visita actual ya está abierta. Se continuará esa misma visita.'), {code: 'VISIT_ALREADY_OPEN', visitId: other.id});
    if (payload.repeat_of_visit_id) {
      const parent = scoped.find(v => visitAliases(v).includes(String(payload.repeat_of_visit_id)));
      if (!parent || !visitIsFinished(parent) || parent.administrative_closed_at
        || parent.operator_id !== payload.operator_id
        || businessDateKey(String(parent.arrival_at ?? parent.created_at)) !== businessDateKey(String(payload.arrival_at ?? now))
        || new Date(String(payload.arrival_at ?? now)).getTime() < new Date(String(parent.departure_at ?? parent.created_at)).getTime())
        throw new Error('La visita anterior debe estar terminada antes de comenzar otra.');
      if (scoped.some(v => visitAliases(parent).includes(String(v.repeat_of_visit_id ?? ''))))
        throw Object.assign(new Error('La siguiente visita ya existe. Actualiza para continuarla.'), {code: 'VISIT_ALREADY_OPEN'});
    }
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
  assertSyncIdentity(identity);
  return record;
  });
  } catch (error) {
    if (['TransactionInactiveError', 'PrematureCommitError', 'SubTransactionError', 'InvalidStateError'].includes(String((error as {name?: unknown})?.name))) {
      throw Object.assign(new Error('No se pudo confirmar el guardado local. Actualiza la visita para comprobar su estado antes de reintentar.'), { code: 'LOCAL_VISIT_TRANSACTION', cause: error });
    }
    throw error;
  }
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
  return visits.filter(row => !row.sync_unavailable_at && !row.administrative_closed_at).find((visit) => visit.seller_id === sellerId && visit.status === 'en_curso') ?? null;
}

export async function cacheRemoteVisits(visits: Record<string, unknown>[]) {
  await cacheRemoteRows('visits', visits);
}
