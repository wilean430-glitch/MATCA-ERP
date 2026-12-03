import { supabase } from '@/lib/supabase/client';
import { offlineDb } from '@/lib/offline/db';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { withLocalReadDeadline } from '@/lib/offline/localReadDeadline';
import { businessDateKey } from '@/domain/seller-operation/journeyPeriod';
import { sameItineraryContent } from '@/features/routes/roadRouteModel';
import type { ItineraryControl, ProspectorItinerary } from './itineraryModel';

export type PendingItinerary = Omit<ProspectorItinerary, 'updated_at' | 'updated_by'>;
const cacheKey = (viewer: string, route: string, seller: string, date: string) => `prospector-itinerary:v1:${viewer}:${route}:${seller}:${date}`;
const pendingKey = (viewer: string, route: string, seller: string, date: string) => `prospector-itinerary-pending:v1:${viewer}:${route}:${seller}:${date}`;
const isPermissionError = (e: unknown) => { const code = String((e as { code?: unknown })?.code ?? ''); return code === '42501' || code.startsWith('PGRST30'); };
const fail = (message: string, code: string) => Object.assign(new Error(message), { code });
function validPlan(p: ProspectorItinerary | null | undefined, route: string, seller: string, date: string): p is ProspectorItinerary {
  return Boolean(p && p.route_id === route && p.seller_id === seller && p.work_date === date && p.operator_id
    && Array.isArray(p.store_ids) && p.store_ids.every(id => typeof id === 'string') && new Set(p.store_ids).size === p.store_ids.length
    && Number.isInteger(p.revision) && p.revision > 0);
}
function matches(row: ProspectorItinerary | null, plan: PendingItinerary) {
  return validPlan(row, plan.route_id, plan.seller_id, plan.work_date) && row.operator_id === plan.operator_id
    && [plan.revision, plan.revision + 1].includes(row.revision) && sameItineraryContent(row.store_ids, plan.store_ids)
    && sameItineraryContent(row.road_geometry ?? null, plan.road_geometry ?? null);
}
async function remotePlan(route: string, seller: string, date: string) {
  const identity = getSyncIdentity();
  const result = await withLocalReadDeadline(Promise.resolve(supabase.from('prospector_day_itineraries').select('*')
    .eq('route_id', route).eq('seller_id', seller).eq('work_date', date).maybeSingle()), 25000);
  assertSyncIdentity(identity); if (result.error) throw result.error;
  if (result.data !== null && !validPlan(result.data, route, seller, date)) throw fail('El servidor no confirmó el recorrido completo.', 'ROUTE_RESPONSE_INVALID');
  return result.data as ProspectorItinerary | null;
}
async function cachePlan(plan: ProspectorItinerary, started = Date.now()) {
  const identity = getSyncIdentity(); if (!identity.userId) return;
  await offlineDb.transaction('rw', offlineDb.syncMetadata, async () => {
    assertSyncIdentity(identity); const key = cacheKey(identity.userId!, plan.route_id, plan.seller_id, plan.work_date);
    const previous = await offlineDb.syncMetadata.get(key);
    if ((previous?.sequence ?? 0) > started || ((previous?.value as ProspectorItinerary | undefined)?.revision ?? 0) > plan.revision) return;
    await offlineDb.syncMetadata.put({ key, owner: identity.userId!, sequence: started, expiresAt: Date.now() + 86400000, value: plan });
  });
}
export async function readPendingItinerary(route: string, seller: string, date: string): Promise<PendingItinerary | null> {
  const identity = getSyncIdentity(); if (!identity.userId || identity.userId !== seller) return null;
  const row = await withLocalReadDeadline(offlineDb.syncMetadata.get(pendingKey(identity.userId, route, seller, date)));
  assertSyncIdentity(identity); const p = row?.value as PendingItinerary | undefined;
  return row?.owner === identity.userId && p?.route_id === route && p.seller_id === seller && p.work_date === date && p.operator_id
    && Number.isInteger(p.revision) && Array.isArray(p.store_ids) ? p : null;
}
export async function readProspectorItinerary(route: string, seller: string, date: string, remote = true): Promise<ProspectorItinerary | null> {
  const identity = getSyncIdentity(); if (!identity.userId) return null;
  const key = cacheKey(identity.userId, route, seller, date), started = Date.now();
  if (remote && navigator.onLine) {
    try {
      const data = await remotePlan(route, seller, date); assertSyncIdentity(identity);
      if (data) {
        try { await cachePlan(data, started); } catch { assertSyncIdentity(identity); return { ...data, local_cache_failed: true }; }
        const pending = await readPendingItinerary(route, seller, date);
        if (pending && matches(data, pending)) { assertSyncIdentity(identity); await offlineDb.syncMetadata.delete(pendingKey(identity.userId, route, seller, date)); }
      } else await offlineDb.transaction('rw', offlineDb.syncMetadata, async () => {
        assertSyncIdentity(identity); const previous = await offlineDb.syncMetadata.get(key);
        if ((previous?.sequence ?? 0) <= started) await offlineDb.syncMetadata.delete(key);
      });
    } catch (error) {
      assertSyncIdentity(identity);
      if (isPermissionError(error)) { await offlineDb.syncMetadata.delete(key); throw error; }
    }
  }
  const cached = await withLocalReadDeadline(offlineDb.syncMetadata.get(key)); assertSyncIdentity(identity);
  const plan = cached?.value as ProspectorItinerary | undefined;
  return cached?.owner === identity.userId && (cached.expiresAt ?? 0) > Date.now() && validPlan(plan, route, seller, date) ? plan : null;
}
export async function readItineraryControl(route: string, seller: string, operator: string, date = businessDateKey()): Promise<ItineraryControl> {
  const identity = getSyncIdentity();
  if (!navigator.onLine) throw new Error('Sin conexión. Se conserva el recorrido confirmado.');
  const { data, error } = await withLocalReadDeadline(Promise.resolve(supabase.rpc('prospector_itinerary_context', {
    p_route: route, p_seller: seller, p_operator: operator, p_day: date,
  })), 10000);
  assertSyncIdentity(identity); if (error) throw Object.assign(new Error(error.code === 'PGRST202'
    ? 'Esta revisión necesita el parche de recorridos antes de usarse en producción.' : error.message), { code: error.code });
  const c = data?.control;
  if (data?.actor_id !== identity.userId || c?.route_id !== route || c.seller_id !== seller || c.operator_id !== operator
    || typeof c.can_optimize !== 'boolean' || !Array.isArray(c.pinned_store_ids) || !Array.isArray(data.stops) || !/^[a-f0-9]{32}$/.test(data.contextFingerprint)) {
    throw fail('No se recibió la lista completa de paradas y permisos. Actualiza el recorrido.', 'ROUTE_RESPONSE_INVALID');
  }
  return { ...c, day_stops: data.stops, contextFingerprint: data.contextFingerprint };
}
export async function saveItineraryControl(control: ItineraryControl) {
  const identity = getSyncIdentity(); if (!navigator.onLine) throw new Error('Necesitas conexión para guardar el permiso.');
  const { day_stops: _stops, contextFingerprint: _fingerprint, ...payload } = control;
  const { data, error } = await supabase.from('prospector_route_controls').upsert(payload).select('*').single();
  assertSyncIdentity(identity); if (error) throw new Error(error.message); return data as ItineraryControl;
}
export async function confirmProspectorItinerary(plan: PendingItinerary) {
  const identity = getSyncIdentity();
  if (!navigator.onLine || identity.userId !== plan.seller_id) throw new Error('Conecta el perfil prospectista para comprobar o confirmar el recorrido.');
  const pk = pendingKey(identity.userId, plan.route_id, plan.seller_id, plan.work_date);
  await offlineDb.transaction('rw', offlineDb.syncMetadata, async () => { assertSyncIdentity(identity);
    await offlineDb.syncMetadata.put({ key: pk, owner: identity.userId!, expiresAt: Number.MAX_SAFE_INTEGER, value: plan }); });
  const { revision, local_cache_failed: _cacheWarning, ...payload } = plan;
  let row: ProspectorItinerary | null = null, failure: unknown;
  try {
    const query = revision === 0 ? supabase.from('prospector_day_itineraries').insert({ ...payload, expected_revision: revision })
      : supabase.from('prospector_day_itineraries').update({ ...payload, expected_revision: revision })
        .eq('route_id', plan.route_id).eq('seller_id', plan.seller_id).eq('work_date', plan.work_date);
    const { data, error } = await withLocalReadDeadline(Promise.resolve(query.select('*').single()), 25000);
    assertSyncIdentity(identity); row = data; failure = error;
  } catch (error) { assertSyncIdentity(identity); failure = error; }
  if (isPermissionError(failure)) { await offlineDb.syncMetadata.delete(pk); throw fail('No tienes permiso para guardar este recorrido. Actualiza tu sesión y los permisos.', '42501'); }
  if (failure || !matches(row, plan)) {
    try { row = await remotePlan(plan.route_id, plan.seller_id, plan.work_date); }
    catch (error) {
      assertSyncIdentity(identity);
      if (isPermissionError(error)) { await offlineDb.syncMetadata.delete(pk); throw error; }
      throw fail('No sabemos aún si el servidor lo guardó. El recorrido anterior se conserva. Pulsa Comprobar guardado cuando tengas conexión.', 'ROUTE_CONFIRMATION_UNKNOWN');
    }
    assertSyncIdentity(identity);
    if (!matches(row, plan)) {
      const code = String((failure as { code?: unknown })?.code ?? '');
      if (['PT409', '23514', '23505'].includes(code) || row && row.revision > revision) {
        await offlineDb.syncMetadata.delete(pk);
        throw fail('El recorrido cambió o la propuesta venció. Actualiza y calcula de nuevo; se conserva el último recorrido confirmado.', 'ROUTE_CHANGED');
      }
      throw fail('El servidor aún no confirma el guardado. Pulsa Comprobar guardado antes de preparar otra propuesta.', 'ROUTE_CONFIRMATION_UNKNOWN');
    }
  }
  assertSyncIdentity(identity);
  let cacheFailed = false;
  await cachePlan(row!).catch(() => { cacheFailed = true; });
  assertSyncIdentity(identity); await offlineDb.syncMetadata.delete(pk).catch(() => undefined);
  return cacheFailed ? { ...row!, local_cache_failed: true } : row!;
}
