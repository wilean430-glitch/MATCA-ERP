import { supabase } from '@/lib/supabase/client';
import { offlineDb } from '@/lib/offline/db';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { withLocalReadDeadline } from '@/lib/offline/localReadDeadline';

import { validRoadRoute, type RoadRoute, type RoadScope, type RoadStop } from './roadRouteModel';
export type { RoadRoute, RoadScope, RoadStop } from './roadRouteModel';
export { validRoadRoute } from './roadRouteModel';
const cacheKey = (actor: string, scope: RoadScope) => `road-route:v1:${actor}:${scope.mode}:${scope.routeId}:${scope.sellerId}:${scope.operatorId}:${scope.workDate}`;
export async function requestRoadRoute(scope: RoadScope, stops: RoadStop[], origin: [number, number]): Promise<RoadRoute> {
  const identity = getSyncIdentity();
  if (!identity.userId || !navigator.onLine) throw new Error('Sin conexion. Se conserva el recorrido confirmado.');
  const { data, error } = await supabase.auth.getSession(); assertSyncIdentity(identity);
  if (error || !data.session?.access_token || data.session.user.id !== identity.userId) throw new Error('Inicia sesion para calcular el recorrido.');
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 55000);
  try {
    const response = await fetch('/api/road-route', { method: 'POST', credentials: 'omit', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}` },
      body: JSON.stringify({ ...scope, storeIds: stops.map(s => s.storeId), origin }), signal: controller.signal });
    assertSyncIdentity(identity);
    const result = await response.json(); assertSyncIdentity(identity);
    if (!response.ok) throw new Error(typeof result.error === 'string' ? result.error : 'El calculo por calles no se completo.');
    if (!validRoadRoute(result, scope, stops)) throw new Error('Cambian las tiendas o sus ubicaciones. Sincroniza antes de calcular.');
    return result;
  } catch (error) {
    assertSyncIdentity(identity);
    if (controller.signal.aborted) throw new Error('El servicio de calles tardo demasiado. El recorrido no cambio.');
    throw error;
  } finally { clearTimeout(timer); }
}
export async function cacheRoadRoute(scope: RoadScope, route: RoadRoute) {
  const identity = getSyncIdentity(); if (!identity.userId) return;
  await offlineDb.transaction('rw', offlineDb.syncMetadata, async () => {
    assertSyncIdentity(identity);
    await offlineDb.syncMetadata.put({ key: cacheKey(identity.userId!, scope), owner: identity.userId!,
      expiresAt: Date.now() + 86400000, value: route });
  });
}
export async function readCachedRoadRoute(scope: RoadScope, stops: RoadStop[]) {
  const identity = getSyncIdentity(); if (!identity.userId) return null;
  const cached = await withLocalReadDeadline(offlineDb.syncMetadata.get(cacheKey(identity.userId, scope)));
  assertSyncIdentity(identity);
  return cached?.owner === identity.userId && (cached.expiresAt ?? 0) > Date.now()
    && validRoadRoute(cached.value, scope, stops) ? cached.value : null;
}
