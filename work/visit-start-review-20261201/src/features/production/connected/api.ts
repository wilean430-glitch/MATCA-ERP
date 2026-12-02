import { supabase } from '@/lib/supabase/client';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import type { ConnectedSnapshot } from './model';

export async function loadConnectedProduction(): Promise<ConnectedSnapshot> {
  const identity = getSyncIdentity();
  if (!identity.userId) throw new Error('Inicia sesión para consultar los pedidos.');
  const { data, error } = await supabase.rpc('production_connected_snapshot');
  assertSyncIdentity(identity);
  if (error) throw Object.assign(new Error(error.code === 'PGRST202' ? 'La conexión de los nuevos pedidos aún no está habilitada. No se modificaron datos.' : error.message), { code: error.code });
  if (data?.actor_id !== identity.userId || !['orders', 'jobs', 'products', 'staff', 'revisions', 'confirmed_requests', 'legacy_pending', 'legacy_orders'].every(k => Array.isArray(data[k]))) throw new Error('No se recibió la lista completa. Actualiza antes de confirmar.');
  const confirmed = new Set(data.confirmed_requests);
  try {
    const prefix = `matca:connected-production:${identity.userId}:`;
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key?.startsWith(prefix) && confirmed.has(localStorage.getItem(key))) localStorage.removeItem(key);
    }
  } catch { /* The authoritative receipts remain on the server. */ }
  return data;
}
export async function connectedCommand(command: Record<string, unknown>) {
  const identity = getSyncIdentity();
  if (!identity.userId) throw new Error('Inicia sesión antes de confirmar.');
  const key = `matca:connected-production:${identity.userId}:${JSON.stringify(command)}`;
  let id: string;
  try { id = localStorage.getItem(key) ?? crypto.randomUUID(); localStorage.setItem(key, id); }
  catch { throw new Error('No se pudo proteger el reintento. No se registró nada.'); }
  if (!navigator.onLine) throw new Error('Necesitas conexión para confirmar. Conservamos la misma solicitud para reintentar.');
  const { data, error } = await supabase.rpc('production_connected_command', { p_id: id, p_command: command });
  assertSyncIdentity(identity);
  if (error) throw new Error(/Insufficient warehouse stock/i.test(error.message)
    ? 'Falta material en bodega para registrar este resultado. Actualiza las existencias y revisa los insumos. No se registró ningún movimiento de esta solicitud.'
    : error.message);
  if (!data?.ok || data.id !== id || data.actor_id !== identity.userId) throw new Error('Falta la confirmación completa. Reintenta la misma operación.');
  // Cleanup failure must not turn a committed command into a new stock movement.
  try { localStorage.removeItem(key); } catch { /* server receipts also protect retries */ }
  return data as { id: string; ok: boolean; actor_id: string; order_id: string };
}
