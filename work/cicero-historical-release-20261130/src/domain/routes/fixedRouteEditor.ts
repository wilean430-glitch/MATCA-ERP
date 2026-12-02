import { supabase } from '@/lib/supabase/client';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';

export type FixedRouteChanges = { code: string; name: string; visit_day: string | null; max_stores: number | null };
export async function saveFixedRoute(routeId: string, sellerId: string | null, changes: FixedRouteChanges | null = null) {
  const identity = getSyncIdentity();
  if (!navigator.onLine) throw new Error('Necesitas conexión para confirmar el vendedor fijo.');
  const { data, error } = await supabase.rpc('save_fixed_route', { p_route_id: routeId, p_user_id: sellerId, p_changes: changes });
  assertSyncIdentity(identity);
  if (error) {
    if (error.code === 'PGRST202') throw new Error('La actualización de asignaciones aún no está habilitada en este servidor. No se guardó el cambio.');
    throw new Error(error.message);
  }
  if (!data || data.id !== routeId || data.default_seller_id !== sellerId) throw new Error('No se recibió confirmación de la asignación. Actualiza la ruta antes de reintentar.');
  window.dispatchEvent(new Event('offline-data-refreshed'));
  return data;
}
