import { businessDateKey } from '@/domain/seller-operation/journeyPeriod';
import { trialDay, weekdayForDate } from '@/features/prospector/prospectTrial';
import type { RecoveryRequest, RecoverySnapshot } from './recoveryModel';

export function groupPendingRecoveries(rows: RecoveryRequest[]) {
  const groups = new Map<string, RecoveryRequest[]>();
  for (const r of rows.filter(r => r.status === 'pending' && !r.completed_visit_id && !r.continued_by_id)) {
    const date = r.proposed_date < businessDateKey() ? businessDateKey() : r.proposed_date;
    const key = `${r.operator_id}:${r.seller_id}:${date}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups].map(([key, requests]) => ({ key, requests }));
}
export function recoveryRouteChoice(snapshot: RecoverySnapshot, request: RecoveryRequest, date: string, selected = '') {
  const scoped = snapshot.routes.filter(r => r.seller_id === request.seller_id && r.owner_operator_id === request.operator_id);
  const combined = scoped.filter(r => r.work_date === date);
  const options = combined.length ? combined : scoped.filter(r => !r.work_date && trialDay(r.visit_day) === weekdayForDate(date));
  const existing = snapshot.requests.find(r => r.seller_id === request.seller_id && r.operator_id === request.operator_id
    && r.status === 'approved' && r.target_date === date)?.target_route_id;
  const chosen = existing ? options.find(r => r.id === existing)?.id ?? ''
    : options.find(r => r.id === selected)?.id ?? (options.length === 1 ? options[0].id : '');
  return { options, chosen, existing };
}
