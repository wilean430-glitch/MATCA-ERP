import type { RouteStoreStop, RouteSummary } from '@/domain/routes/types';
import { businessDateKey } from '@/domain/seller-operation/journeyPeriod';

export type RecoveryRequest = {
  id: string; seller_id: string; operator_id: string; store_id: string; prospect_id: string | null;
  source_route_id: string; source_date: string; calendar_date?: string; source_visit_id: string | null;
  reason: 'not_reached' | 'temporarily_closed' | 'shopkeeper_absent'; proposed_date: string;
  status: 'pending' | 'approved' | 'cancelled'; target_date: string | null; target_route_id: string | null;
  note: string; review_note: string; revision: number; expected_revision?: number;
  created_at: string; reviewed_at: string | null; completed_visit_id?: string | null; continued_by_id?: string | null;
  store?: NonNullable<RouteStoreStop['stores']>; seller_name?: string;
};
export type RecoveryRoute = RouteSummary & { seller_id: string; owner_operator_id: string; };
export type RecoverySnapshot = { protocol: 1; actor_id: string; snapshot_at: string; requests: RecoveryRequest[]; routes: RecoveryRoute[]; };
export const recoveryReasons = { not_reached: 'No alcancé a visitarla', temporarily_closed: 'Cerrada temporalmente', shopkeeper_absent: 'No estaba el encargado' };
export const recoveryStatuses = { pending: 'Por autorizar', approved: 'Autorizada', cancelled: 'Cancelada' };
export function successfulRecoveryVisit(v: Record<string, unknown>) {
  return !v.deleted_at && !v.sync_unavailable_at && Boolean(v.departure_at)
    && ['cerrada','completada','completed','closed','FINALIZADA'].includes(String(v.status))
    && !['TIENDA_CERRADA','TENDERO_AUSENTE','NO_ESTABA_TENDERO'].includes(String(v.final_outcome).toUpperCase());
}
export function validCalendarDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value + 'T12:00:00Z'))
    && new Date(value + 'T12:00:00Z').toISOString().slice(0, 10) === value;
}
export function recoveryVisit(request: RecoveryRequest, visits: Record<string, unknown>[]) {
  if (request.status !== 'approved' || !request.target_date || !request.reviewed_at) return undefined;
  return visits.find(v => v.id !== request.source_visit_id && v.seller_id === request.seller_id
    && v.store_id === request.store_id && v.operator_id === request.operator_id && v.route_id === request.target_route_id
    && businessDateKey(String(v.arrival_at ?? v.created_at ?? '')) === request.target_date
    && Date.parse(String(v.arrival_at ?? v.created_at)) >= Date.parse(request.reviewed_at!) && successfulRecoveryVisit(v));
}
export function withRecoveryVisitDates<T extends Record<string, unknown>>(visits: T[], requests: RecoveryRequest[]): T[] {
  const dates = new Map<string, string>();
  for (const r of requests) {
    if (!r.prospect_id) continue;
    const v = recoveryVisit(r, visits);
    if (v) { const date=r.calendar_date ?? r.source_date; dates.set(String(v.id), [dates.get(String(v.id))??date,date].sort()[0]); }
  }
  return visits.map(v => { const { recovery_calendar_date: _previous, ...clean } = v;
    return { ...clean, ...(dates.has(String(v.id)) ? { recovery_calendar_date: dates.get(String(v.id)) } : {}) } as T; });
}
export function applyRecoveryStops(stops: RouteStoreStop[], requests: RecoveryRequest[], route: RouteSummary, seller: string, day: string) {
  const moved = new Set(requests.filter(r => r.status === 'approved' && r.seller_id === seller && r.operator_id === route.owner_operator_id
    && r.target_date === day && r.target_route_id !== route.id).map(r=>r.store_id));
  const result = stops.filter(s=>!moved.has(s.store_id));
  for (const r of requests) {
    if (r.status !== 'approved' || r.seller_id !== seller || r.operator_id !== route.owner_operator_id
      || r.target_date !== day || r.target_route_id !== route.id || !r.store || r.store.operative_status === 'inactiva'
      || r.store.owner_operator_id !== r.operator_id) continue;
    const index = result.findIndex(s => s.store_id === r.store_id);
    const metadata = { recovery_id: r.id, recovery_source_date: r.source_date };
    if (index >= 0) { result[index] = { ...result[index], ...metadata }; continue; }
    result.push({ ...metadata, id: `recovery:${r.id}`, route_id: route.id, store_id: r.store_id,
      prospect_id: r.prospect_id ?? undefined, stop_kind: r.prospect_id ? 'prospect' : 'route',
      sequence: result.length + 1, is_active: true, stores: r.store });
  }
  return (['route','prospect'] as const).flatMap(kind => result.filter(s => (s.stop_kind ?? 'route') === kind))
    .map((s, i) => ({ ...s, sequence: i + 1 }));
}
