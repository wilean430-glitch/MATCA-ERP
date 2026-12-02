export class RouteError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const coordinate = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)
  && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180;
const lonLat = p => [p[1], p[0]];
const MAX_STOPS = 49;
export function validateRequest(value) {
  const uuid = s => typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
  if (!value || !['prospector', 'admin'].includes(value.mode) || !uuid(value.routeId) || !uuid(value.sellerId)
    || !uuid(value.operatorId) || !/^\d{4}-\d{2}-\d{2}$/.test(value.workDate ?? '') || !coordinate(value.origin)
    || !Array.isArray(value.storeIds) || !value.storeIds.length || value.storeIds.length > MAX_STOPS
    || !value.storeIds.every(uuid) || new Set(value.storeIds).size !== value.storeIds.length) {
    throw new RouteError(400, 'El recorrido no es valido. Sincroniza las tiendas antes de calcular.');
  }
  return value;
}

// The routing engine receives only coordinates and temporary integer job IDs.
export async function calculateRoadRoute(context, origin, post, now = () => Date.now()) {
  if (!coordinate(origin) || !Array.isArray(context.stops) || !context.stops.length || context.stops.length > MAX_STOPS) {
    throw new RouteError(409, 'No se confirmaron las paradas de hoy.');
  }
  const stops = context.stops;
  const movable = s => s.due !== false && !['completed', 'current'].includes(s.locked);
  for (const s of stops) {
    if (s.position !== null && !coordinate(s.position)) throw new RouteError(502, 'Ubicacion de tienda no valida.');
    if (s.position && (Math.abs(s.position[0] - origin[0]) > 1 || Math.abs(s.position[1] - origin[1]) > 1)) {
      throw new RouteError(422, 'La salida esta demasiado lejos de esta ruta. Revisa el GPS.');
    }
  }
  let current = origin, calls = 0;
  const ordered = [], deadline = now() + 35000;
  const optimize = async (segment, end) => {
    if (segment.length < 2) return segment;
    if (++calls > 6 || now() > deadline) throw new RouteError(422, 'Hay demasiadas secciones fijadas para un solo calculo. El recorrido no cambio.');
    const result = await post('https://api.heigit.org/vroom/v0', {
      jobs: segment.map((s, i) => ({ id: i + 1, location: lonLat(s.position) })),
      vehicles: [{ id: 1, profile: 'driving-car', start: lonLat(current), ...(end ? { end: lonLat(end) } : {}) }],
    });
    const ids = result.routes?.[0]?.steps?.filter(s => s.type === 'job').map(s => s.id);
    if (result.code !== 0 || (result.unassigned?.length ?? 0) || result.routes?.length !== 1 || !Array.isArray(ids)
      || ids.length !== segment.length || new Set(ids).size !== segment.length
      || !ids.every(id => Number.isInteger(id) && id >= 1 && id <= segment.length)) {
      throw new RouteError(422, 'No se encontro un recorrido completo por calles. Revisa las ubicaciones.');
    }
    return ids.map(id => segment[id - 1]);
  };
  // One driving problem for every eligible stop, irrespective of its category.
  {
    let segment = [], withoutGps = [];
    const flush = async end => {
      const result = await optimize(segment, end);
      ordered.push(...result);
      if (result.length) current = result.at(-1).position;
      segment = [];
      // Unknown coordinates cannot split the geographic optimization into
      // unrelated groups. Keep those stops visible after the known stops.
      ordered.push(...withoutGps);
      withoutGps = [];
    };
    for (const stop of stops.filter(s => s.due !== false)) {
      if (stop.locked) {
        await flush(stop.locked === 'pinned' && stop.position ? stop.position : null);
        ordered.push(stop);
        if (stop.locked === 'pinned' && stop.position) current = stop.position;
      } else if (!stop.position) withoutGps.push(stop);
      else segment.push(stop);
    }
    await flush(null);
  }
  ordered.push(...stops.filter(s => s.due === false));
  if (ordered.length !== stops.length || new Set(ordered.map(s => s.storeId)).size !== stops.length) {
    throw new RouteError(502, 'La propuesta no contiene todas las tiendas.');
  }
  const segments = [], chunks = [];
  let chunk = [{ storeId: null, position: origin }];
  for (const stop of ordered) {
    if (!movable(stop)) continue;
    if (!stop.position) { if (chunk.length > 1) chunks.push(chunk); chunk = []; }
    else chunk.push(stop);
  }
  if (chunk.length > 1) chunks.push(chunk);
  if (chunks.length > 4) throw new RouteError(422, 'Faltan demasiadas ubicaciones GPS. Corrigelas antes de ordenar.');
  for (const points of chunks) {
    if (now() > deadline) throw new RouteError(504, 'El servicio de calles tardo demasiado. El recorrido no cambio.');
    const response = await post('https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson', {
      // ORS omits per-leg segments when instructions are disabled.
      coordinates: points.map(p => lonLat(p.position)), preference: 'fastest', instructions: true,
      radiuses: points.map(() => 150),
    });
    const feature = response.features?.[0], geometry = feature?.geometry?.coordinates;
    const legs = feature?.properties?.segments, waypoints = feature?.properties?.way_points;
    if (feature?.geometry?.type !== 'LineString' || !Array.isArray(geometry) || geometry.length > 30000
      || !geometry.every(p => coordinate([p[1], p[0]])) || !Array.isArray(legs) || legs.length !== points.length - 1
      || !Array.isArray(waypoints) || waypoints.length !== points.length
      || !waypoints.every((p, i) => Number.isInteger(p) && p >= 0 && p < geometry.length && (!i || p >= waypoints[i - 1]))) {
      throw new RouteError(502, 'El servicio no devolvio el trazado completo por calles.');
    }
    legs.forEach((leg, i) => {
      if (![leg.distance, leg.duration].every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0)) {
        throw new RouteError(502, 'Distancia por calles no valida.');
      }
      const to = points[i + 1];
      segments.push({ fromStoreId: points[i].storeId, toStoreId: to.storeId, kind: to.kind ?? 'route',
        meters: leg.distance, seconds: leg.duration,
        positions: geometry.slice(waypoints[i], waypoints[i + 1] + 1).map(p => [p[1], p[0]]) });
    });
  }
  return { protocol: 1, provider: 'openrouteservice', computedAt: new Date(now()).toISOString(),
    ...(context.contextFingerprint ? { contextFingerprint: context.contextFingerprint } : {}),
    storeIds: ordered.map(s => s.storeId), positions: Object.fromEntries(stops.map(s => [s.storeId, s.position])),
    skippedStoreIds: ordered.filter(s => !movable(s)).map(s => s.storeId),
    missingStoreIds: ordered.filter(s => movable(s) && !s.position).map(s => s.storeId),
    meters: segments.reduce((n, s) => n + s.meters, 0), seconds: segments.reduce((n, s) => n + s.seconds, 0), segments,
  };
}
