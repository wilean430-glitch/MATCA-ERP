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

// An explicit resume is never a request to start or repeat a visit.
export function resolvePendingVisit(rows: LifecycleVisit[], input: {
  seller: string; operator: string; store: string; journey: JourneyPeriod | null;
  visitId: string; route: string; journeyId?: string;
}) {
  const {seller,operator,store,journey,visitId,route,journeyId}=input;
  if (!seller || !operator || !store || !visitId || !journey || journey.status !== 'active'
    || journey.finished_at || journey.seller_id !== seller || journey.operator_id !== operator
    || (journeyId && ![journey.id,journey.local_id,journey.remote_id].includes(journeyId))) {
    throw new Error('La jornada cambió. Vuelve a Mi día y revisa el cierre con tu cuenta.');
  }
  const matches=scopedVisits(rows,seller,operator,store).filter(v=>visitAliases(v).includes(visitId));
  const visit=matches[0];
  if (matches.length!==1 || visit.operator_id!==operator || !visitIsCurrent(visit,journey)
    || (route && route!==String(visit.route_id??''))) {
    throw new Error('No se encontró esa visita en tu jornada. Revisa Sincronización antes de volver a cobrar.');
  }
  if (visitIsFinished(visit) || visit.departure_at || ['anulado','anulada','anulado_por_admin'].includes(String(visit.status).toLowerCase())) {
    throw new Error('La visita ya tiene un cierre o una anulación. Actualiza Mi día. Si sigue pendiente, pide revisión a Administración.');
  }
  return {visit, historical:[] as LifecycleVisit[], repeatOf:visit.repeat_of_visit_id ? String(visit.repeat_of_visit_id) : null};
}

// A resume link must never turn incomplete local evidence into a new payment.
export function assertResumeEvidence(visit: LifecycleVisit, sales: LifecycleVisit[], payments: LifecycleVisit[]) {
  const aliases=visitAliases(visit);
  const linked=(row:LifecycleVisit)=>aliases.includes(String(row.visit_id)) && !row.deleted_at && !row.superseded_by
    && !['cancelado','cancelada','anulado','anulada'].includes(String(row.status).toLowerCase());
  const orders=sales.filter(linked), receipts=payments.filter(linked);
  const id=String(visit.id??visit.local_id);
  if (orders.length>1 || receipts.length>1 || (receipts.length && !orders.length)
    || [...orders,...receipts].some(row=>row.visit_id!==id || row.seller_id!==visit.seller_id
      || row.store_id!==visit.store_id || row.sync_unavailable_at
      || (row.seller_operator_id && row.seller_operator_id!==visit.operator_id))
    || (receipts.length && (!(Number(receipts[0].amount)>0) || Number(receipts[0].amount)!==Number(orders[0].total)))) {
    throw new Error('Los datos de la venta y del cobro no coinciden. No vuelvas a cobrar. Revisa Sincronización con Administración.');
  }
}
