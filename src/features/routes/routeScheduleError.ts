import { businessDateKey } from '@/domain/seller-operation/journeyPeriod';
import { supabase } from '@/lib/supabase/client';

export type ScheduleStoreLabel = { id: string; name: string; currentDate?: string | null };
type VisitActivity = { store_id: string; status: string; arrival_at: string | null; created_at: string | null };
const activityMessage = 'Esta tienda tiene actividad hoy o una visita en curso. Revisa su cierre antes de reprogramar.';
const closedStatuses = ['cerrada', 'completada', 'completed', 'closed', 'FINALIZADA'];

/** Explain an existing server rejection; this never decides whether a schedule is allowed. */
export async function routeScheduleErrorMessage(
  error: { message?: string; code?: string }, routeId: string, date: string, stores: ScheduleStoreLabel[],
): Promise<string> {
  const original = error.message || 'No se confirmo la programacion.';
  if (original !== activityMessage || error.code && error.code !== 'PT409') return original;
  const selected = [...new Map(stores.filter(store => store.currentDate !== date).map(store => [store.id, store])).values()];
  const name = (store: ScheduleStoreLabel) => store.name.trim() || 'Tienda sin nombre';
  const named = (blocked: ScheduleStoreLabel[]) => blocked.length === 1
    ? `${name(blocked[0])} tiene actividad hoy o una visita en curso. Revisa su cierre antes de reprogramar.`
    : `Estas tiendas tienen actividad hoy o una visita en curso: ${blocked.map(name).join('; ')}. Revisa sus cierres antes de reprogramar.`;
  if (!selected.length) return original;
  if (selected.length === 1) return named(selected);

  const fallback = `No se pudo identificar cuál de estas tiendas bloquea la programación: ${selected.map(name).join('; ')}. Alguna tiene actividad hoy o una visita en curso. Revisa sus cierres o vuelve a intentar.`;
  const today = businessDateKey();
  // A broad UTC lower bound keeps Mexico's whole day, without relying on the phone's timezone.
  const lowerBound = new Date(Date.parse(today + 'T00:00:00Z') - 86400000).toISOString();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const expired = new Promise<null>(resolve => {
      timer = setTimeout(() => { controller.abort(); resolve(null); }, 3000);
    });
    const query = supabase.from('visits').select('store_id,status,arrival_at,created_at')
      .eq('route_id', routeId).in('store_id', selected.map(store => store.id)).is('deleted_at', null)
      .in('status', ['en_curso', ...closedStatuses])
      .or(`status.eq.en_curso,arrival_at.gte.${lowerBound},created_at.gte.${lowerBound}`)
      .limit(1000).abortSignal(controller.signal);
    const rows = await Promise.race([
      Promise.resolve(query).then(({ data, error: readError }) => readError ? null : data as VisitActivity[] | null), expired,
    ]);
    if (!rows) return fallback;
    const blockedIds = new Set(rows.filter(visit => visit.status === 'en_curso'
      || closedStatuses.includes(visit.status) && businessDateKey(visit.arrival_at ?? visit.created_at ?? '') === today)
      .map(visit => visit.store_id));
    const blocked = selected.filter(store => blockedIds.has(store.id));
    // Never present a truncated list as a complete answer.
    if (!blocked.length || rows.length >= 1000 && blocked.length !== selected.length) return fallback;
    return named(blocked);
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
