import type { RouteAssignment, RouteStoreStop, RouteVisit } from '@/domain/routes/types';
import { businessDateKey } from '@/domain/seller-operation/journeyPeriod';

export type CombinationSource = { route_id: string; source_date: string; name?: string };
export type CombinationStop = RouteStoreStop & {
  combination_id?: string;
  combination_completed?: boolean;
  combination_sources: Array<CombinationSource & { kind: 'route' | 'prospect' }>;
};
export type RouteCombination = {
  id: string; seller_id: string; operator_id: string; work_date: string; primary_route_id: string;
  name: string; sources: CombinationSource[]; stops: CombinationStop[]; status: 'confirmed' | 'cancelled';
  revision: number; reason: string; created_at: string; started_at: string | null;
  journey_id: string | null; execution_id: string | null;
};
export type CombinationPreview = {
  actor_id: string; seller_id: string; operator_id: string; work_date: string;
  sources: CombinationSource[]; stops: CombinationStop[]; fingerprint: string;
  duplicate_count: number; attended_count: number;
};
export type CombinationAdminData = {
  actor_id: string; operator_id: string; today: string;
  staff: { id: string; name: string }[];
  routes: { id: string; name: string; visit_day: string }[];
  plans: RouteCombination[];
};
export const terminalVisit = (v: { status: string; departure_at?: string | null }) =>
  ['cerrada', 'completada', 'completed', 'closed', 'FINALIZADA'].includes(v.status) && Boolean(v.departure_at);
export function combinationAssignment(plan: RouteCombination): RouteAssignment {
  return {
    id: 'combination:' + plan.id, route_id: plan.primary_route_id, user_id: plan.seller_id,
    assigned_date: plan.work_date, is_active: true,
    combination_id: plan.id,
    routes: { id: plan.primary_route_id, code: 'RECORRIDO DEL DÍA', name: plan.name,
      owner_operator_id: plan.operator_id, combination_id: plan.id },
  };
}
export function isCombinationFor(plan: RouteCombination | null, seller: string, date: string, operators: string[] = []) {
  return Boolean(plan && plan.seller_id === seller && plan.work_date === date && plan.status === 'confirmed'
    && (!operators.length || operators.includes(plan.operator_id)));
}
export function combinationProgressStops(plan: RouteCombination, visits: RouteVisit[] = []): CombinationStop[] {
  const done = new Set(visits.filter(v => !v.deleted_at && v.seller_id === plan.seller_id && v.route_id === plan.primary_route_id
    && businessDateKey(v.arrival_at ?? v.created_at) === plan.work_date && terminalVisit(v)).map(v => v.store_id));
  return plan.stops.filter(s => s.is_active !== false && s.stores && s.stores.operative_status !== 'inactiva'
    && s.stores.owner_operator_id === plan.operator_id).map((s, i) => ({ ...s, route_id: plan.primary_route_id, sequence: i + 1,
    combination_id: plan.id, combination_completed: s.combination_completed || done.has(s.store_id) }));
}
export function dateOfCombinedTrial(visit: Record<string, unknown>, plans: RouteCombination[]) {
  const date = businessDateKey(String(visit.arrival_at ?? visit.created_at ?? ''));
  const plan = plans.find(p => p.seller_id === visit.seller_id && p.primary_route_id === visit.route_id && p.work_date === date && p.status === 'confirmed');
  const source = plan?.stops.find(s => s.store_id === visit.store_id)?.combination_sources.find(s => s.kind === 'prospect');
  return source?.source_date;
}
