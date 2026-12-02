import { supabase } from '@/lib/supabase/client';
import { offlineDb } from '@/lib/offline/db';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { withLocalReadDeadline } from '@/lib/offline/localReadDeadline';
import type { ItineraryControl, ProspectorItinerary } from './itineraryModel';

const cacheKey = (viewer: string, route: string, seller: string, date: string) => `prospector-itinerary:v1:${viewer}:${route}:${seller}:${date}`;
export async function readProspectorItinerary(route: string, seller: string, date: string, remote = true): Promise<ProspectorItinerary | null> {
  const identity = getSyncIdentity(); if (!identity.userId) return null;
  const key = cacheKey(identity.userId, route, seller, date);
  const started = Date.now();
  if (remote && navigator.onLine) {
    try {
      const { data, error } = await supabase.from('prospector_day_itineraries').select('*')
        .eq('route_id', route).eq('seller_id', seller).eq('work_date', date).maybeSingle();
      assertSyncIdentity(identity);
      if (error) throw error;
      await offlineDb.transaction('rw', offlineDb.syncMetadata, async () => {
        assertSyncIdentity(identity);
        const previous = await offlineDb.syncMetadata.get(key);
        if ((previous?.sequence ?? 0) > started || data && (previous?.value as ProspectorItinerary | undefined)?.revision! > data.revision) return;
        if (data) await offlineDb.syncMetadata.put({ key, owner: identity.userId!, sequence: started, expiresAt: Date.now() + 86400000, value: data });
        else await offlineDb.syncMetadata.delete(key);
      });
    } catch (error) {
      assertSyncIdentity(identity);
      if (['42501', 'PGRST301', 'PGRST302'].includes(String((error as {code?: string}).code))) {
        await offlineDb.syncMetadata.delete(key); throw error;
      }
    }
  }
  const cached = await withLocalReadDeadline(offlineDb.syncMetadata.get(key)); assertSyncIdentity(identity);
  const plan = cached?.value as ProspectorItinerary | undefined;
  return plan?.route_id === route && plan.seller_id === seller && plan.work_date === date
    && Array.isArray(plan.store_ids) && plan.store_ids.every(id => typeof id === 'string')
    && Number.isInteger(plan.revision) && plan.revision > 0 ? plan : null;
}

export async function readItineraryControl(route: string, seller: string, operator: string): Promise<ItineraryControl> {
  const identity = getSyncIdentity();
  if (!navigator.onLine) throw new Error('Sin conexion. Se conserva el recorrido confirmado.');
  const { data, error } = await withLocalReadDeadline(Promise.resolve(supabase.from('prospector_route_controls').select('*').eq('route_id', route).eq('seller_id', seller).maybeSingle()), 10000).catch(() => { throw new Error('No se pudo consultar el permiso del recorrido. Revisa tu conexión y pulsa Reintentar recorrido.'); });
  assertSyncIdentity(identity); if (error) throw new Error(error.message);
  return data ?? { route_id: route, seller_id: seller, operator_id: operator, can_optimize: true, pinned_store_ids: [] };
}

export async function saveItineraryControl(control: ItineraryControl) {
  const identity = getSyncIdentity();
  if (!navigator.onLine) throw new Error('Necesitas conexion para guardar el permiso.');
  const { data, error } = await supabase.from('prospector_route_controls').upsert(control).select('*').single();
  assertSyncIdentity(identity); if (error) throw new Error(error.message); return data as ItineraryControl;
}

export async function confirmProspectorItinerary(plan: Omit<ProspectorItinerary, 'updated_at' | 'updated_by'>) {
  const identity = getSyncIdentity();
  if (!navigator.onLine || identity.userId !== plan.seller_id) throw new Error('Conecta el perfil prospectista para confirmar el recorrido.');
  const { revision, ...payload } = plan;
  const query = revision === 0 ? supabase.from('prospector_day_itineraries').insert({ ...payload, expected_revision: revision })
    : supabase.from('prospector_day_itineraries').update({ ...payload, expected_revision: revision })
      .eq('route_id', plan.route_id).eq('seller_id', plan.seller_id).eq('work_date', plan.work_date);
  const { data, error } = await query.select('*').single(); assertSyncIdentity(identity);
  const matches = (row: ProspectorItinerary | null) => row?.operator_id === plan.operator_id
    && row.seller_id === plan.seller_id && row.route_id === plan.route_id && row.work_date === plan.work_date
    && [revision, revision + 1].includes(row.revision) && JSON.stringify(row.store_ids) === JSON.stringify(plan.store_ids)
    && (!plan.road_geometry || (row.road_geometry as { computedAt?: unknown } | undefined)?.computedAt
      === (plan.road_geometry as { computedAt?: unknown }).computedAt);
  if (!error && matches(data)) {
    await offlineDb.syncMetadata.put({ key: cacheKey(identity.userId!, plan.route_id, plan.seller_id, plan.work_date), owner: identity.userId!,
      sequence: Date.now(), expiresAt: Date.now() + 86400000, value: data });
    assertSyncIdentity(identity); return data as ProspectorItinerary;
  }
  if (['42501', 'PGRST301', 'PGRST302'].includes(String(error?.code))) throw new Error(error?.message);
  const acknowledged = await readProspectorItinerary(plan.route_id, plan.seller_id, plan.work_date);
  assertSyncIdentity(identity); if (matches(acknowledged)) return acknowledged!;
  throw new Error(error?.message ?? 'No se confirmo el recorrido. Actualiza antes de reintentar.');
}
