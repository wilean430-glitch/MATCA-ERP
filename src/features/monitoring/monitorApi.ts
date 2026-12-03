import { readRecoverySnapshot } from '@/features/recovery/recoveryApi';
import { supabase } from '@/lib/supabase/client';
import { getSyncIdentity, assertSyncIdentity } from '@/lib/offline/syncIdentity';
import type { MonitorSnapshot } from './operationalMonitor';

export async function readOperationalMonitor(): Promise<MonitorSnapshot> {
  const identity = getSyncIdentity();
  if (!identity.userId || !navigator.onLine) throw new Error('Sin conexion para consultar monitoreo.');
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const [{ data, error }, combinations] = await Promise.race([
      Promise.all([Promise.resolve(supabase.rpc('operational_monitor_live', { p_actor_id: identity.userId })),
        Promise.resolve(supabase.rpc('route_combination_monitor', { p_actor: identity.userId }))]),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('La consulta excedio el tiempo de espera.')), 12000); }),
    ]);
    assertSyncIdentity(identity);
    if (error) throw error;
    const result = data as MonitorSnapshot;
    if (result?.protocol !== 1 || result.complete !== true || result.userId !== identity.userId
      || !Number.isFinite(Date.parse(result.snapshotAt)) || !Array.isArray(result.rows)
      || !Array.isArray(result.workers) || !Array.isArray(result.devices)
      || result.workers.some(row => !row.id || typeof row.name !== 'string' || !Array.isArray(row.roles))
      || result.rows.length > 50000 || result.workers.length > 5000
      || result.rows.some(entry => !entry.table || !entry.id || entry.row?.id !== entry.id)
      || new Set(result.rows.map(entry => `${entry.table}:${entry.id}`)).size !== result.rows.length
      || new Set(result.workers.map(worker => worker.id)).size !== result.workers.length
      || result.devices.some(row => !row.user_id || !row.device_id || row.status?.protocol !== 1 || !Number.isFinite(Date.parse(row.received_at)))) {
      throw new Error('El servidor no confirmo una consulta completa de monitoreo.');
    }
    if (result.locations !== undefined && (!Array.isArray(result.locations) || result.locations.some(row =>
      !row.user_id || !row.device_id || !['active','paused','denied','unavailable'].includes(row.state)
      || !Number.isFinite(Date.parse(row.received_at)) || row.state === 'active' && (row.latitude === null || row.longitude === null
        || !Number.isFinite(row.latitude) || !Number.isFinite(row.longitude) || Math.abs(row.latitude) > 90 || Math.abs(row.longitude) > 180
        || !Number.isFinite(row.accuracy_m) || !Number.isFinite(Date.parse(row.located_at ?? '')))))) {
      throw new Error('El servidor no confirmo las ubicaciones.');
    }
    assertSyncIdentity(identity);
    if (combinations.error && combinations.error.code !== 'PGRST202') throw combinations.error;
    if (!combinations.error) {
      if (combinations.data?.actor_id !== identity.userId || !Array.isArray(combinations.data.plans)) throw new Error('No se confirmó el recorrido combinado de Monitoreo.');
      result.combinations = combinations.data.plans;
    }
    try {
      const recoveries = await readRecoverySnapshot(); assertSyncIdentity(identity);
      result.recoveries = recoveries?.requests ?? [];
      for (const route of recoveries?.routes ?? []) if(!result.rows.some(r=>r.table==='routes'&&r.id===route.id))
        result.rows.push({table:'routes',id:route.id,row:{...route}});
    } catch {
      assertSyncIdentity(identity);
      result.recoveryError='No se confirmaron las reprogramaciones. Se muestran los datos operativos disponibles; actualiza antes de revisar el recorrido completo.';
    }
    return result;
  } finally { if (timer !== undefined) clearTimeout(timer); }
}
