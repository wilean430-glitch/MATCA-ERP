export type PlannedStop = { store_id: string; name: string; code: string; lat: number; lon: number; number: number };
export type PlannedLoad = { product_id: string; name: string; base: number; recommended: number };
export type AdminItinerary = { id: string; user_id: string; operator_id: string; title: string; created_at: string; active: boolean;
  payload: { stops: PlannedStop[]; origin: { lat: number; lon: number; label: string }; geometry: { type: 'LineString'; coordinates: [number, number][] }; meters: number; seconds: number; load: PlannedLoad[] } };
export type ItineraryVisit = { id: string; store_id: string; seller_id: string; operator_id?: string | null; arrival_at?: string | null; departure_at?: string | null; status: string; updated_at?: string; deleted_at?: string | null; sync_status?: string; sync_unavailable_at?: string | null };
const coordinate = (lat: number, lon: number) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
export function validItinerary(value: unknown, userId: string, operatorId: string): value is AdminItinerary {
  const p = value as AdminItinerary | null;
  return Boolean(p && p.user_id === userId && p.operator_id === operatorId && typeof p.id === 'string' && typeof p.title === 'string'
    && Number.isFinite(Date.parse(p.created_at)) && p.active === true && p.payload
    && Array.isArray(p.payload.stops) && p.payload.stops.length > 0 && p.payload.stops.length <= 100
    && new Set(p.payload.stops.map(s => s.store_id)).size === p.payload.stops.length
    && p.payload.stops.every((s, i) => typeof s.store_id === 'string' && typeof s.name === 'string' && s.number === i + 1 && coordinate(s.lat, s.lon))
    && p.payload.origin && coordinate(p.payload.origin.lat, p.payload.origin.lon)
    && p.payload.geometry?.type === 'LineString' && Array.isArray(p.payload.geometry.coordinates) && p.payload.geometry.coordinates.length >= 2
    && p.payload.geometry.coordinates.every(c => Array.isArray(c) && c.length === 2 && coordinate(c[1], c[0]))
    && Number.isFinite(p.payload.meters) && p.payload.meters >= 0 && Number.isFinite(p.payload.seconds) && p.payload.seconds >= 0
    && Array.isArray(p.payload.load) && p.payload.load.every(l => typeof l.name === 'string' && Number.isFinite(l.recommended) && l.recommended >= 0 && Number.isFinite(l.base) && l.base >= 0));
}
export function itineraryProgress(plan: AdminItinerary, remote: ItineraryVisit[], local: ItineraryVisit[]) {
  const visits = new Map(remote.map(v => [v.id, v]));
  for (const v of local) {
    const previous = visits.get(v.id);
    if (!previous || v.sync_status !== 'synced' || String(v.updated_at ?? '') >= String(previous.updated_at ?? '')) visits.set(v.id, v);
  }
  const relevant = [...visits.values()].filter(v => v.seller_id === plan.user_id && v.operator_id === plan.operator_id && !v.deleted_at && !v.sync_unavailable_at
    && v.arrival_at && Date.parse(v.arrival_at) >= Date.parse(plan.created_at));
  const closed = new Set(relevant.filter(v => ['cerrada', 'completada', 'completed'].includes(v.status)).map(v => v.store_id));
  const pending = plan.payload.stops.filter(s => !closed.has(s.store_id));
  const openVisits = relevant.filter(v => ['en_curso', 'in_progress'].includes(v.status)).sort((a, b) => String(b.arrival_at).localeCompare(String(a.arrival_at)));
  const open = openVisits.find(v => pending.some(s => s.store_id === v.store_id)) ?? null;
  return { completed: closed, pending, open, next: open ? pending.find(s => s.store_id === open.store_id)! : pending[0] ?? null };
}
export function itineraryVisitUrl(stop: PlannedStop, resumeVisit?: string) {
  const query = new URLSearchParams({ returnTo: '/mi-recorrido' });
  if (resumeVisit) query.set('resumeVisit', resumeVisit);
  return `/visit/${encodeURIComponent(stop.store_id)}?${query}`;
}
