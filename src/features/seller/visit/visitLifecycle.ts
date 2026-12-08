import { businessDateKey, isInJourneyPeriod, type JourneyPeriod } from '@/domain/seller-operation/journeyPeriod';

export type LifecycleVisit = Record<string, unknown>;
export const visitAliases = (v: LifecycleVisit) => [v.id, v.local_id, v.remote_id].filter(Boolean).map(String);
export const visitIsFinished = (v: LifecycleVisit) => Boolean(v.administrative_closed_at)
  || ['cerrada', 'completada', 'finalizada', 'closed', 'completed', 'cancelada'].includes(String(v.status).toLowerCase())
  || String(v.domain_state).toUpperCase() === 'FINALIZADA';
export const visitIsAvailable = (v: LifecycleVisit) => !v.deleted_at && !v.sync_unavailable_at;
export function scopedVisits(rows: LifecycleVisit[], seller: string, operator: string, store: string) {
  const canonical = new Map<string, LifecycleVisit>();
  for (const v of rows) {
    if (!visitIsAvailable(v) || v.seller_id !== seller || v.store_id !== store || v.operator_id && v.operator_id !== operator) continue;
    const id = String(v.remote_id ?? v.id ?? v.local_id);
    const previous = canonical.get(id);
    if (!previous || previous.sync_status === 'synced' && v.sync_status !== 'synced') canonical.set(id, v);
  }
  return [...canonical.values()].sort((a, b) => Date.parse(String(b.arrival_at ?? b.created_at)) - Date.parse(String(a.arrival_at ?? a.created_at)));
}

export function visitIsCurrent(v: LifecycleVisit, journey: JourneyPeriod | null, now: string | Date = new Date()) {
  return journey ? journey.status === 'active' && isInJourneyPeriod(String(v.arrival_at ?? v.created_at ?? ''), journey)
    : businessDateKey(String(v.arrival_at ?? v.created_at ?? '')) === businessDateKey(now);
}

export function selectVisitEntry(rows: LifecycleVisit[], input: {seller: string; operator: string; store: string; journey: JourneyPeriod | null; repeatOf?: string; now?: Date | string}) {
  const now = input.now ?? new Date(), scoped = scopedVisits(rows, input.seller, input.operator, input.store);
  const current = scoped.filter(v => visitIsCurrent(v, input.journey, now));
  const active = current.find(v => !visitIsFinished(v));
  const historical = scoped.filter(v => !visitIsCurrent(v, input.journey, now) && !visitIsFinished(v));
  if (active) return {visit: active, historical, repeatOf: null};
  if (input.repeatOf) {
    const parent = scoped.find(v => visitAliases(v).includes(input.repeatOf!));
    if (!parent || !visitIsFinished(parent) || parent.administrative_closed_at
      || businessDateKey(String(parent.arrival_at ?? parent.created_at)) !== businessDateKey(now)) {
      throw new Error('Para otra visita, abre una visita terminada de hoy. Las visitas anteriores se conservan.');
    }
    const aliases = visitAliases(parent);
    const child = scoped.find(v => aliases.includes(String(v.repeat_of_visit_id ?? '')));
    return {visit: child ?? null, historical, repeatOf: String(parent.remote_id ?? parent.id ?? parent.local_id)};
  }
  return {visit: current[0] ?? null, historical, repeatOf: null};
}
