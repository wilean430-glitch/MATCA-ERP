import type { RoadRoute } from './roadRouteModel';
import type { RouteMapStop } from './routeMapModel';

// The persisted order contains all memberships. Geometry is displayed only for
// today's stops; filtering the map must not invalidate a full server response.
export function visibleRoadRoute(road: RoadRoute | null, stops: RouteMapStop[]): RoadRoute | null {
  if (!road) return null;
  const ids = stops.filter(stop => stop.dueToday !== false).map(stop => stop.storeId ?? stop.id);
  const wanted = new Set(ids);
  if (wanted.size !== ids.length || ids.some(id => !road.storeIds.includes(id))) return null;
  if (JSON.stringify(road.storeIds.filter(id => wanted.has(id))) !== JSON.stringify(ids)) return null;
  if (stops.some(stop => stop.dueToday !== false
    && JSON.stringify(road.positions[stop.storeId ?? stop.id]) !== JSON.stringify(stop.position))) return null;
  const segments = road.segments.filter(segment => wanted.has(segment.toStoreId)
    && (segment.fromStoreId === null || wanted.has(segment.fromStoreId)));
  return { ...road, storeIds: ids, positions: Object.fromEntries(ids.map(id => [id, road.positions[id]])),
    skippedStoreIds: road.skippedStoreIds.filter(id => wanted.has(id)),
    missingStoreIds: road.missingStoreIds.filter(id => wanted.has(id)), segments,
    meters: segments.reduce((total, segment) => total + segment.meters, 0),
    seconds: segments.reduce((total, segment) => total + segment.seconds, 0) };
}
