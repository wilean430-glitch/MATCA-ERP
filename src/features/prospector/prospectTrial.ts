import { businessDateKey, canonicalCommercialRows } from '@/domain/seller-operation/journeyPeriod';

type Row = Record<string, unknown>;
const days = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
export const TRIAL_FOLLOWUP_DAYS = 14;
export const TRIAL_DURATION_DAYS = 28;
export const trialDay = (value: unknown) => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
export function calendarDate(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return Number.isFinite(Date.parse(value)) ? value : null;
  return Number.isFinite(Date.parse(value)) ? businessDateKey(value) : null;
}
export function addCalendarDays(date: string, count: number) {
  const value = new Date(date + 'T12:00:00Z');
  value.setUTCDate(value.getUTCDate() + count);
  return value.toISOString().slice(0, 10);
}
export function weekdayForDate(date: string) { return days[new Date(date + 'T12:00:00Z').getUTCDay()]; }
export function alignToTrialDay(date: string, visitDay: unknown) {
  const expected = days.indexOf(trialDay(visitDay));
  if (expected < 0) return null;
  return addCalendarDays(date, (expected - new Date(date + 'T12:00:00Z').getUTCDay() + 7) % 7);
}
export function trialSchedule(prospect: Row, visits: Row[] = [], workDate = businessDateKey()) {
  const visitDate = (visit: Row) => calendarDate(visit.recovery_calendar_date) ?? calendarDate(visit.combination_calendar_date) ?? calendarDate(visit.arrival_at ?? visit.created_at);
  const start = calendarDate(prospect.first_sale_at ?? prospect.trial_started_at);
  const visitDay = trialDay(prospect.visit_day);
  const history: Row[] = Array.isArray(prospect.route_trial_calendar) ? prospect.route_trial_calendar : [];
  const dayAt = (date:string) => trialDay(history.find(item=>date<String(item.until))?.day ?? visitDay);
  const firstDue = start ? alignToTrialDay(addCalendarDays(start, 14), history[0]?.day ?? visitDay) : null;
  const end = firstDue ? addCalendarDays(firstDue, 14) : null;
  const closed = canonicalCommercialRows(visits).filter(visit =>
    visit.seller_id === prospect.prospectist_user_id && visit.store_id === prospect.store_id
    && !visit.sync_unavailable_at && Boolean(visit.departure_at) && ['cerrada', 'completada', 'completed', 'closed', 'FINALIZADA'].includes(String(visit.status))
    && !['TIENDA_CERRADA', 'TENDERO_AUSENTE', 'NO_ESTABA_TENDERO'].includes(String(visit.final_outcome ?? '').toUpperCase())
    // A logical calendar slot cannot give credit before the actual visit happened.
    && calendarDate(visit.arrival_at ?? visit.created_at)
    && calendarDate(visit.arrival_at ?? visit.created_at)! <= workDate
    && Date.parse(String(visit.arrival_at ?? visit.created_at)) <= Date.now()
    && visitDate(visit)
    && weekdayForDate(visitDate(visit)!) === dayAt(visitDate(visit)!))
    .map(visit => ({ visit, date: visitDate(visit)! }))
    .filter(item => item.date <= workDate)
    .sort((a, b) => a.date.localeCompare(b.date));
  const first = firstDue ? closed.find(item => item.date >= firstDue) : undefined;
  const secondDue = end && first ? [end, addCalendarDays(first.date, 14)].sort().at(-1)! : end;
  const second = secondDue && first ? closed.find(item => item.date >= secondDue && item.date > first.date) : undefined;
  const minimum = !first ? firstDue : !second ? secondDue : null;
  const nextDue = minimum && history.length ? alignToTrialDay(minimum, visitDay) : minimum;
  const active = !prospect.deleted_at && !prospect.sync_unavailable_at && !prospect.trial_decision && prospect.status === 'EN_PRUEBA';
  const extraToday = visits.some(visit => !visit.deleted_at && !visit.sync_unavailable_at
    && visit.seller_id === prospect.prospectist_user_id && visit.store_id === prospect.store_id
    && visit.route_id === prospect.suggested_route_id
    && String(visit.idempotency_key ?? '').startsWith('admin-extra-visit:')
    && ['pendiente', 'en_curso', 'reenviada_al_final'].includes(String(visit.status))
    && calendarDate(visit.created_at) === workDate);
  return {
    start, firstDue, secondDue, end, firstVisit: first?.visit ?? null, secondVisit: second?.visit ?? null,
    nextDue, followupsCompleted: Number(Boolean(first)) + Number(Boolean(second)),
    ready: active && Boolean(first && second),
    dueToday: active && weekdayForDate(workDate) === visitDay && Boolean(extraToday || nextDue && nextDue <= workDate),
    onTodaysPlan: active && weekdayForDate(workDate) === visitDay
      && Boolean(extraToday || nextDue && nextDue <= workDate || first?.date === workDate || second?.date === workDate),
  };
}

export function trialPurchaseMetrics(prospect: Row, sales: Row[], items: Row[], visits: Row[]) {
  const start = calendarDate(prospect.first_sale_at ?? prospect.trial_started_at);
  const eligible = canonicalCommercialRows(sales).filter(sale => sale.seller_id === prospect.prospectist_user_id
    && sale.store_id === prospect.store_id && !sale.sync_unavailable_at && start
    && String(calendarDate(sale.sold_at ?? sale.created_at) ?? '') >= start
    && String(calendarDate(sale.sold_at ?? sale.created_at) ?? '') <= businessDateKey()
    && sale.sync_status === 'synced' && Number(sale.total) > 0);
  const groups = new Map<string, number>();
  for (const sale of eligible) {
    const aliases = new Set([sale.id, sale.local_id, sale.remote_id].filter(Boolean).map(String));
    const units = canonicalCommercialRows(items).filter(item => aliases.has(String(item.sale_id)) && !item.sync_unavailable_at && item.sync_status === 'synced')
      .reduce((sum, item) => sum + Math.max(0, Number(item.quantity) || 0), 0);
    const key = String(sale.visit_id ?? sale.remote_id ?? sale.id);
    if (units > 0) groups.set(key, (groups.get(key) ?? 0) + units);
  }
  const chronological = eligible.sort((a, b) => String(a.sold_at ?? a.created_at).localeCompare(String(b.sold_at ?? b.created_at)));
  const purchases = [...new Set(chronological.map(sale => String(sale.visit_id ?? sale.remote_id ?? sale.id)))].map(id => groups.get(id) ?? 0).filter(units => units > 0);
  const averageUnits = purchases.length ? Math.round(purchases.reduce((sum, value) => sum + value, 0) / purchases.length * 10) / 10 : null;
  const growthPercent = purchases.length >= 3 && purchases[0] > 0 ? Math.round((purchases.at(-1)! - purchases[0]) / purchases[0] * 100) : null;
  return { averageUnits, purchaseCount: purchases.length, growthPercent, followupsCompleted: trialSchedule(prospect, visits).followupsCompleted };
}
