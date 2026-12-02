import { supabase } from '@/lib/supabase/client';
import { offlineDb } from '@/lib/offline/db';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { withLocalReadDeadline } from '@/lib/offline/localReadDeadline';
import { validCalendarDate, type RecoveryRequest, type RecoverySnapshot } from '@/features/recovery/recoveryModel';
const key = (actor: string) => `visit-recoveries:v1:${actor}`;
export const RECOVERIES_CHANGED = 'matca:visit-recoveries-changed';
export async function readRecoverySnapshot(remote = true): Promise<RecoverySnapshot | null> {
  const identity = getSyncIdentity(); if (!identity.userId) return null;
  if (remote && navigator.onLine) {
    const { data, error } = await supabase.rpc('visit_recovery_snapshot');
    assertSyncIdentity(identity); if (error) {
      if (['42501','PGRST301','PGRST302'].includes(String(error.code))) await offlineDb.syncMetadata.delete(key(identity.userId));
      throw error;
    }
    const result = data as RecoverySnapshot;
    if (result?.protocol !== 1 || result.actor_id !== identity.userId || !Array.isArray(result.requests)
      || !Array.isArray(result.routes) || !Number.isFinite(Date.parse(result.snapshot_at))) throw new Error('No se confirmó la consulta de reprogramaciones.');
    await offlineDb.transaction('rw', offlineDb.syncMetadata, async () => {
      assertSyncIdentity(identity);
      const previous = await offlineDb.syncMetadata.get(key(identity.userId!));
      const old = previous?.value as RecoverySnapshot | undefined;
      if (!old || old.snapshot_at <= result.snapshot_at) await offlineDb.syncMetadata.put({ key: key(identity.userId!), owner: identity.userId!, expiresAt: Date.now() + 86400000, value: result as unknown as Record<string, unknown> });
    });
    assertSyncIdentity(identity); return result;
  }
  const saved = await withLocalReadDeadline(offlineDb.syncMetadata.get(key(identity.userId)));
  assertSyncIdentity(identity); const result = saved?.value as RecoverySnapshot | undefined;
  return result?.actor_id === identity.userId ? result : null;
}
function requireConnection() {
  const identity = getSyncIdentity();
  if (!identity.userId || !navigator.onLine) throw new Error('Conéctate para enviar o autorizar. La visita original se conserva y puedes continuar la ruta.');
  return identity;
}
export async function proposeRecovery(input: Pick<RecoveryRequest, 'seller_id'|'operator_id'|'store_id'|'source_route_id'|'source_date'|'source_visit_id'|'reason'|'proposed_date'|'note'>) {
  const identity = requireConnection();
  if (!validCalendarDate(input.proposed_date) || !validCalendarDate(input.source_date) || input.proposed_date <= input.source_date) throw new Error('Elige una fecha posterior a la visita pendiente.');
  const { data, error } = await supabase.rpc('request_visit_recovery', { p_request: input });
  assertSyncIdentity(identity); if (error) throw error;
  const confirmed = (Array.isArray(data) ? data.length===1 ? data[0] : null : data) as RecoveryRequest;
  if (!confirmed?.id || confirmed.seller_id !== input.seller_id || confirmed.store_id !== input.store_id
    || confirmed.source_date !== input.source_date || !['pending','approved','cancelled'].includes(confirmed.status)) throw new Error('El servidor no confirmó la propuesta. Actualiza antes de reintentar.');
  if(confirmed.status==='cancelled') throw new Error('La solicitud de ese día ya fue cancelada. Pide a administración que revise el caso.');
  window.dispatchEvent(new Event(RECOVERIES_CHANGED)); return confirmed;
}
export async function reviewRecovery(request: RecoveryRequest, decision: 'approved'|'cancelled', date: string, route: string, note: string) {
  const identity = requireConnection();
  const { data, error } = await supabase.rpc('review_visit_recovery', { p_id: request.id, p_revision: request.revision,
    p_decision: decision, p_date: decision === 'approved' ? date : null, p_route: decision === 'approved' ? route : null, p_note: note });
  assertSyncIdentity(identity); if (error) throw error;
  const confirmed=(Array.isArray(data)?data.length===1?data[0]:null:data) as RecoveryRequest;
  if(confirmed?.id!==request.id||confirmed.status!==decision||confirmed.revision!==request.revision+1)throw new Error('No se confirmó la decisión. Actualiza la consulta antes de reintentar.');
  window.dispatchEvent(new Event(RECOVERIES_CHANGED)); return confirmed;
}
