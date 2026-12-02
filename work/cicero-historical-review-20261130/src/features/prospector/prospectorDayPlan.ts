import { selectRouteMapLocation } from '@/features/routes/routeMapModel';
import type { RouteStoreStop, RouteSummary } from '@/domain/routes/types';
import { businessDateKey } from '@/domain/seller-operation/journeyPeriod';
import { isRouteStoreDueForWeek } from '@/domain/routes/fixedRoutePlanning';
import { trialDay, trialSchedule, weekdayForDate } from '@/features/prospector/prospectTrial';

type Row = Record<string, unknown>;
export function buildProspectorDayStops(input: {
  userId: string; route: RouteSummary; stops: RouteStoreStop[]; prospects: Row[]; stores: Row[]; visits: Row[]; workDate?: string;
}): RouteStoreStop[] {
  const workDate = input.workDate ?? businessDateKey();
  if (trialDay(input.route.visit_day) !== weekdayForDate(workDate)) return [];
  const own = input.prospects.filter(row => row.prospectist_user_id === input.userId && !row.deleted_at && !row.sync_unavailable_at);
  const trials = own.filter(row => row.status === 'EN_PRUEBA' && !row.trial_decision);
  const trialStores = new Set(trials.map(row => String(row.store_id)));
  const catalog = new Map(input.stores.filter(row => !row.deleted_at && !row.sync_unavailable_at).map(row => [String(row.id ?? row.remote_id ?? row.local_id), row]));
  const calendar = new Date(workDate + 'T12:00:00');
  const result: RouteStoreStop[] = input.stops.filter(stop => stop.route_id === input.route.id && stop.is_active !== false && !trialStores.has(stop.store_id))
    .filter(stop => !stop.stores || stop.stores.operative_status !== 'inactiva' && isRouteStoreDueForWeek(stop, calendar))
    .map(stop => ({ ...stop, stop_kind: 'route' as const }));
  const seen = new Set(result.map(stop => stop.store_id));
  for (const prospect of trials.filter(row => row.suggested_route_id === input.route.id
    && trialDay(row.visit_day) === weekdayForDate(workDate) && trialSchedule(row, input.visits, workDate).onTodaysPlan)
    .sort((a, b) => String(trialSchedule(a, input.visits, workDate).nextDue ?? '').localeCompare(String(trialSchedule(b, input.visits, workDate).nextDue ?? ''))
      || String(a.commercial_name ?? a.name).localeCompare(String(b.commercial_name ?? b.name)))) {
    const storeId = String(prospect.store_id ?? '');
    if (!storeId || seen.has(storeId)) continue;
    const store = catalog.get(storeId);
    if (!store || store.operative_status === 'inactiva'
      || input.route.owner_operator_id && store.owner_operator_id !== input.route.owner_operator_id) continue;
    const locations = Array.isArray(store.store_locations) ? store.store_locations : [];
    const fallbackGps = typeof prospect.latitude === 'number' && typeof prospect.longitude === 'number'
      ? [{ id: 'prospect-gps', latitude: prospect.latitude, longitude: prospect.longitude, address: prospect.address ?? null, reference: prospect.reference ?? null, is_primary: true }] : [];
    result.push({ id: `trial:${String(prospect.id ?? prospect.local_id)}`, prospect_id: String(prospect.id ?? prospect.local_id),
      stop_kind: 'prospect', route_id: input.route.id, store_id: storeId, sequence: result.length + 1, is_active: true,
      stores: { id: storeId, name: String(store.name ?? prospect.commercial_name ?? 'Prospecto'), code: String(store.code ?? '') || null,
        owner_operator_id: String(store.owner_operator_id ?? '') || null,
        store_locations: (selectRouteMapLocation(locations) ? locations : fallbackGps) as NonNullable<RouteStoreStop['stores']>['store_locations'] } });
    seen.add(storeId);
  }
  return result.map((stop, index) => ({ ...stop, sequence: index + 1 }));
}
