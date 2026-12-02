export type RoadStop = { storeId: string; position: [number, number] | null };
export const MAX_ROAD_STOPS = 49;
export type RoadRoute = {
  protocol: 1; provider: 'openrouteservice'; computedAt: string;
  contextFingerprint?: string;
  routeId: string; sellerId: string; operatorId: string; workDate: string; mode: 'prospector' | 'admin';
  storeIds: string[]; positions: Record<string, [number, number] | null>;
  skippedStoreIds: string[]; missingStoreIds: string[]; meters: number; seconds: number;
  segments: Array<{ fromStoreId: string | null; toStoreId: string; kind: 'route' | 'prospect';
    positions: [number, number][]; meters: number; seconds: number }>;
};
export type RoadScope = Pick<RoadRoute, 'routeId' | 'sellerId' | 'operatorId' | 'workDate' | 'mode'>;
export function shareRoadRoute(route: RoadRoute): RoadRoute {
  // Monitoring receives store-to-store geometry, never the user's GPS origin.
  const segments = route.segments.filter(s => s.fromStoreId !== null);
  return { ...route, segments, meters: segments.reduce((n, s) => n + s.meters, 0), seconds: segments.reduce((n, s) => n + s.seconds, 0) };
}
const coordinate = (p: unknown): p is [number, number] => Array.isArray(p) && p.length === 2
  && p.every(n => typeof n === 'number' && Number.isFinite(n)) && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180;
const nonnegative = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0;
export function validRoadRoute(value: unknown, scope: RoadScope, stops: RoadStop[]): value is RoadRoute {
  const r = value as RoadRoute | null;
  const basic = Boolean(r && r.protocol === 1 && r.provider === 'openrouteservice'
    && Object.entries(scope).every(([key, value]) => r[key as keyof RoadScope] === value)
    && Number.isFinite(Date.parse(r.computedAt)) && Array.isArray(r.storeIds) && r.storeIds.length === stops.length
    && r.storeIds.every(id => typeof id === 'string') && new Set(r.storeIds).size === stops.length && stops.every(s => r.storeIds.includes(s.storeId))
    && r.positions && stops.every(s => JSON.stringify(r.positions[s.storeId]) === JSON.stringify(s.position))
    && Array.isArray(r.missingStoreIds) && r.missingStoreIds.every(id => r.storeIds.includes(id))
    && Array.isArray(r.skippedStoreIds) && r.skippedStoreIds.every(id => r.storeIds.includes(id))
    && nonnegative(r.meters) && nonnegative(r.seconds) && Array.isArray(r.segments) && r.segments.length <= stops.length
    && r.segments.every(s => s && r.storeIds.includes(s.toStoreId) && (s.fromStoreId === null || r.storeIds.includes(s.fromStoreId))
      && ['route', 'prospect'].includes(s.kind) && nonnegative(s.meters) && nonnegative(s.seconds)
      && Array.isArray(s.positions) && s.positions.length >= 1 && s.positions.length <= 30000 && s.positions.every(coordinate)));
  if (!basic || !r || new Set(r.skippedStoreIds).size !== r.skippedStoreIds.length || new Set(r.missingStoreIds).size !== r.missingStoreIds.length) return false;
  if (r.contextFingerprint !== undefined && !/^[a-f0-9]{32}$/.test(r.contextFingerprint)) return false;
  const skipped = new Set(r.skippedStoreIds), expected: Array<[string, string]> = [];
  let previous: string | null = null;
  const missing: string[] = [];
  for (const id of r.storeIds) {
    if (skipped.has(id)) continue;
    if (!coordinate(r.positions[id])) { previous = null; missing.push(id); continue; }
    if (previous) expected.push([previous, id]);
    previous = id;
  }
  const actual = r.segments.filter(s => s.fromStoreId !== null).map(s => [s.fromStoreId!, s.toStoreId]);
  return r.segments.filter(s => s.fromStoreId === null).length <= 1
    && JSON.stringify(actual) === JSON.stringify(expected)
    && JSON.stringify([...missing].sort()) === JSON.stringify([...r.missingStoreIds].sort())
    && Math.abs(r.segments.reduce((n, s) => n + s.meters, 0) - r.meters) < 0.01
    && Math.abs(r.segments.reduce((n, s) => n + s.seconds, 0) - r.seconds) < 0.01;
}

export function sameItineraryContent(a: unknown, b: unknown): boolean {
  const normalize = (v: unknown): unknown => Array.isArray(v) ? v.map(normalize) : v && typeof v === 'object'
    ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, normalize(x)])) : v;
  return JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));
}

