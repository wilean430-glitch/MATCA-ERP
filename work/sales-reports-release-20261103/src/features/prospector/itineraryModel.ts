import type { RouteStoreStop, RouteVisit } from '@/domain/routes/types';
import { effectiveRouteVisits } from '@/features/seller/operation/sellerRouteProgress';
import { proposeNearbyOrder } from '@/features/routes/dailyRouteOrderModel';
import { routeMapStops } from '@/features/routes/routeMapModel';

export type ProspectorItinerary = {
  route_id: string; seller_id: string; operator_id: string; work_date: string;
  store_ids: string[]; revision: number; updated_by: string; updated_at: string;
  road_geometry?: unknown;
};
export type ItineraryControl = {
  route_id: string; seller_id: string; operator_id: string;
  can_optimize: boolean; pinned_store_ids: string[];
};

export function applyItinerary(stops: RouteStoreStop[], plan: ProspectorItinerary | null) {
  if (!plan || new Set(plan.store_ids).size !== plan.store_ids.length) return stops;
  const rank = new Map(plan.store_ids.map((id, i) => [id, i]));
  // Calendar membership always wins. New due stops are appended within their
  // group, and stale IDs can never create a stop or hide one.
  return (['route', 'prospect'] as const).flatMap(kind => stops.filter(s => (s.stop_kind ?? 'route') === kind)
    .sort((a, b) => (rank.get(a.store_id) ?? Infinity) - (rank.get(b.store_id) ?? Infinity)))
    .map((s, i) => ({ ...s, sequence: i + 1 }));
}

export function protectedStores(visits: RouteVisit[], pinned: string[]) {
  return new Set([...pinned, ...effectiveRouteVisits(visits)
    .filter(v => ['cerrada', 'completada', 'FINALIZADA', 'en_curso'].includes(v.status)).map(v => v.store_id)]);
}

export function proposeProspectorItinerary(stops: RouteStoreStop[], visits: RouteVisit[], pinned: string[], origin: [number, number]) {
  const locked = protectedStores(visits, pinned);
  const points = new Map(routeMapStops(stops, []).map(s => [s.id, s]));
  const result: RouteStoreStop[] = [];
  let current = origin;
  for (const kind of ['route', 'prospect'] as const) {
    const group = stops.filter(s => (s.stop_kind ?? 'route') === kind);
    let segment: RouteStoreStop[] = [];
    const flush = () => {
      const byId = new Map(segment.map(s => [s.id, s]));
      const ordered = proposeNearbyOrder(segment.map(s => points.get(s.id)!), current);
      for (const point of ordered) { result.push(byId.get(point.id)!); if (point.position) current = point.position; }
      segment = [];
    };
    for (const stop of group) {
      // Missing GPS and locked stops remain in their slots, rather than being
      // silently moved behind the last reachable stop.
      if (locked.has(stop.store_id) || !points.get(stop.id)?.position) {
        flush(); result.push(stop);
        const point = points.get(stop.id)?.position; if (point) current = point;
      } else segment.push(stop);
    }
    flush();
  }
  return result.map((s, i) => ({ ...s, sequence: i + 1 }));
}
