import { supabase } from '@/lib/supabase/client';
import { getSyncIdentity, assertSyncIdentity } from '@/lib/offline/syncIdentity';
import type { DeviceHealthRow } from '@/lib/offline/deviceTelemetryTypes';

export async function listDeviceHealth() {
  const identity = getSyncIdentity();
  if (!identity.userId || !navigator.onLine) throw new Error('Sin conexion para consultar dispositivos.');
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const { data, error } = await Promise.race([
      Promise.resolve(supabase.rpc('list_sync_device_health')),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('La consulta de dispositivos excedio el tiempo de espera.')), 8000); }),
    ]);
    assertSyncIdentity(identity);
    if (error) throw error;
    const result = data as { protocol: number; userId: string; serverNow: string; devices: DeviceHealthRow[] };
    if (result?.protocol !== 1 || result.userId !== identity.userId || !Number.isFinite(Date.parse(result.serverNow)) || !Array.isArray(result.devices)
      || result.devices.some(row => !row.user_id || !row.device_id || !Number.isFinite(Date.parse(row.received_at)) || row.status?.protocol !== 1)) {
      throw new Error('El servidor no confirmo el listado completo de dispositivos.');
    }
    return result;
  } finally { if (timer !== undefined) clearTimeout(timer); }
}

export function describeDeviceHealth(row: DeviceHealthRow, serverNow: string, elapsedMs = 0) {
  const ageMs = Math.max(0, Date.parse(serverNow) - Date.parse(row.received_at)) + Math.max(0, elapsedMs);
  if (!Number.isFinite(ageMs) || ageMs > 90000) return { label: 'Sin señal reciente', tone: 'warning' };
  const s = row.status;
  if (!s.online) return { label: 'Reportó sin conexión', tone: 'warning' };
  if (s.errors || s.unknown_owner || s.cycle_state === 'error' || s.storage_warning) return { label: 'Requiere revisión', tone: 'error' };
  if (s.cycle_state === 'running' && row.last_attempt_at && Date.parse(serverNow) - Date.parse(row.last_attempt_at) + elapsedMs > 180000) return { label: 'Sincronización prolongada', tone: 'warning' };
  if (s.visibility === 'hidden') return { label: 'En segundo plano', tone: 'muted' };
  if (s.pending + s.waiting + s.syncing) return { label: 'Con pendientes', tone: 'warning' };
  if (s.cycle_state === 'running') return { label: 'Sincronizando', tone: 'pending' };
  if (s.cycle_state === 'blocked' || s.cycle_state === 'incomplete') return { label: 'Actualización incompleta', tone: 'warning' };
  if (s.cycle_state === 'success') return { label: 'Al día', tone: 'ready' };
  return { label: 'Sin ciclo confirmado', tone: 'muted' };
}
