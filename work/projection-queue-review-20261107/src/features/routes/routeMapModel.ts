type Location = { id?: string; deleted_at?: string | null; latitude: number | null; longitude: number | null; is_primary: boolean | null };
type MapStore = { id: string; name: string; code: string | null; store_locations?: Location[] | null };
type Stop = { id: string; store_id: string; sequence: number | null; stores: MapStore | null };
export type RouteMapStop = { id: string; storeId?: string; number: number; name: string; code: string | null; position: [number, number] | null; dueToday?: boolean; kind?: 'route' | 'prospect' };

export function coloredRouteMapSegments(stops: RouteMapStop[]) {
  const result: Array<{ kind: 'route' | 'prospect'; positions: [number, number][] }> = [];
  let previous: RouteMapStop | null = null;
  for (const stop of stops) {
    if (previous?.position && stop.position) {
      const kind = stop.kind ?? 'route';
      const current = result.at(-1);
      if (current?.kind === kind && current.positions.at(-1) === previous.position) current.positions.push(stop.position);
      else result.push({ kind, positions: [previous.position, stop.position] });
    }
    previous = stop;
  }
  return result;
}

export function selectRouteMapLocation(locations: Location[]) {
  return locations.filter(item => !item.deleted_at && typeof item.latitude === 'number' && typeof item.longitude === 'number'
    && Number.isFinite(item.latitude) && Number.isFinite(item.longitude) && Math.abs(item.latitude) <= 90 && Math.abs(item.longitude) <= 180)
    .sort((a,b) => (a.is_primary === true ? 0 : a.is_primary === false ? 1 : 2) - (b.is_primary === true ? 0 : b.is_primary === false ? 1 : 2)
      || String(a.id ?? '').localeCompare(String(b.id ?? '')))[0];
}

export function routeMapStops(stops: Stop[], stores: MapStore[]): RouteMapStop[] {
  const catalog = new Map(stores.map(store => [store.id, store]));
  return [...stops].sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0)).map((stop, index) => {
    const store = catalog.get(stop.store_id) ?? stop.stores;
    const locations = store?.store_locations ?? [];
    const location = selectRouteMapLocation(locations);
    const latitude = location?.latitude;
    const longitude = location?.longitude;
    const valid = typeof latitude === 'number' && typeof longitude === 'number'
      && Number.isFinite(latitude) && Number.isFinite(longitude)
      && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
    return { id: stop.id, storeId: stop.store_id, number: stop.sequence ?? index + 1, name: store?.name ?? 'Tienda sin nombre',
      code: store?.code ?? null, position: valid ? [latitude, longitude] : null };
  });
}

// A missing coordinate breaks the line instead of implying a visit was skipped.
export function routeMapSegments(stops: RouteMapStop[]) {
  const segments: [number, number][][] = [];
  let current: [number, number][] = [];
  for (const stop of stops) {
    if (stop.position) current.push(stop.position);
    else { if (current.length > 1) segments.push(current); current = []; }
  }
  if (current.length > 1) segments.push(current);
  return segments;
}
