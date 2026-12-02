import { deferredPage as lazy } from '@/app/deferredPage';
import { Suspense, useEffect, useRef, useState } from 'react';
import { Check, LocateFixed, Pin, RotateCcw } from 'lucide-react';
import type { RouteStoreStop, RouteVisit } from '@/domain/routes/types';
import { routeMapStops } from '@/features/routes/routeMapModel';
import { businessDateKey } from '@/domain/seller-operation/journeyPeriod';
import { getCurrentPosition } from '@/lib/gps/location';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { confirmProspectorItinerary, readItineraryControl, readProspectorItinerary } from './itineraryRepository';
import { applyItinerary, protectedStores, type ItineraryControl, type ProspectorItinerary } from './itineraryModel';
import { cacheRoadRoute, readCachedRoadRoute, requestRoadRoute, type RoadRoute, type RoadScope } from '@/features/routes/roadRouteApi';
import { shareRoadRoute, validRoadRoute } from '@/features/routes/roadRouteModel';
import '@/features/routes/RoutePreviewMap.css';

const RoutePreviewMap = lazy(() => import('@/features/routes/RoutePreviewMap'));
export function ProspectorDayMap({ stops, workDate, routeId, sellerId, operatorId, visits = [], started = false, completed = false, onConfirmed }: {
  stops: RouteStoreStop[]; workDate: string; routeId?: string; sellerId?: string; operatorId?: string;
  visits?: RouteVisit[]; started?: boolean; completed?: boolean; onConfirmed?: (stops: RouteStoreStop[]) => void;
}) {
  const [control, setControl] = useState<ItineraryControl | null>(null);
  const [plan, setPlan] = useState<ProspectorItinerary | null>(null);
  const [draft, setDraft] = useState<{ stops: RouteStoreStop[]; origin: [number, number]; source: string; revision: number; createdAt: number; road: RoadRoute } | null>(null);
  const [road, setRoad] = useState<RoadRoute | null>(null);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const lock = useRef(false), generation = useRef(0);
  // Sync metadata and catalog text must not cancel an in-flight road request.
  // Only changes to the route, coordinates, membership or visit locks invalidate it.
  const signature = JSON.stringify([routeId, sellerId, operatorId, workDate,
    routeMapStops(stops, []).map(point => [point.storeId, point.position,
      stops.find(stop => stop.id === point.id)?.stop_kind ?? 'route']),
    [...visits].map(visit => [visit.id, visit.store_id, visit.status, visit.deleted_at ?? null,
      visit.created_at, visit.departure_at ?? null,
      (visit as RouteVisit & { idempotency_key?: string }).idempotency_key ?? null])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  ]);
  const current = useRef(signature); current.current = signature;
  const roadScope: RoadScope = { mode: 'prospector', routeId: routeId ?? '', sellerId: sellerId ?? '', operatorId: operatorId ?? '', workDate };
  const roadStops = routeMapStops(stops, []).map(s => ({ storeId: s.storeId!, position: s.position }));
  useEffect(() => {
    if (lock.current || draft) setMessage('Las paradas o visitas cambiaron. Recalcula el recorrido actualizado.');
    const token = ++generation.current; lock.current = false; setBusy(false); setDraft(null); setControl(null); setPlan(null); setRoad(null);
    if (!routeId || !sellerId || !operatorId) return;
    const refresh = async () => {
      if (lock.current) return;
      try {
        const [next, permissions, cachedRoad] = await Promise.all([
          readProspectorItinerary(routeId, sellerId, workDate), readItineraryControl(routeId, sellerId, operatorId).catch(error => { if (token === generation.current) setMessage(error instanceof Error ? error.message : 'No se pudo consultar el permiso. Pulsa Reintentar recorrido.'); return null; }),
          readCachedRoadRoute(roadScope, roadStops).catch(() => null),
        ]);
        if (token !== generation.current) return;
        setPlan(next); setControl(permissions); setRoad(cachedRoad ?? (validRoadRoute(next?.road_geometry, roadScope, roadStops) ? next!.road_geometry : null));
        if (permissions) setMessage(previous => previous.startsWith('No se pudo consultar el permiso') || previous.startsWith('Sin conexion') ? '' : previous);
        const applied = applyItinerary(stops, next);
        if (JSON.stringify(applied.map(s => s.store_id)) !== JSON.stringify(stops.map(s => s.store_id))) onConfirmed?.(applied);
      } catch (error) { if (token === generation.current) setMessage(error instanceof Error ? error.message : 'No se pudo consultar el permiso de recorrido.'); }
    };
    void refresh(); window.addEventListener('online', refresh); window.addEventListener('focus', refresh);
    return () => { generation.current++; window.removeEventListener('online', refresh); window.removeEventListener('focus', refresh); };
  }, [signature]); // A changed visit invalidates the preview before confirmation.
  const propose = async () => {
    if (lock.current || !routeId || !sellerId || !operatorId) return;
    const source = current.current, token = generation.current, identity = getSyncIdentity();
    lock.current = true; setBusy(true); setMessage('Obteniendo tu ubicación y calculando el recorrido por calles…'); setDraft(null);
    try {
      if (identity.userId !== sellerId || workDate !== businessDateKey()) throw new Error('Solo puedes ordenar tu recorrido de hoy.');
      const permission = await readItineraryControl(routeId, sellerId, operatorId); assertSyncIdentity(identity);
      if (token !== generation.current || source !== current.current) return;
      setControl(permission); if (!permission.can_optimize) throw new Error('Administracion desactivo Optimizar recorrido del dia.');
      if (!navigator.geolocation) throw new Error('El GPS no esta disponible. Se conserva el orden actual.');
      const position = await getCurrentPosition(); assertSyncIdentity(identity);
      if (position.accuracy == null || !Number.isFinite(position.accuracy) || position.accuracy > 200) throw new Error('La precision GPS es insuficiente. Intenta de nuevo al aire libre.');
      const origin: [number, number] = [position.latitude, position.longitude];
      if (token !== generation.current || source !== current.current) return;
      const road = await requestRoadRoute(roadScope, roadStops, origin); assertSyncIdentity(identity);
      if (token !== generation.current || source !== current.current) return;
      const byStore = new Map(stops.map(s => [s.store_id, s]));
      setMessage('Revisa el trazado y pulsa Confirmar recorrido para aplicarlo.');
      setDraft({ stops: road.storeIds.map((id, i) => ({ ...byStore.get(id)!, sequence: i + 1 })),
        origin, source, revision: plan?.revision ?? 0, createdAt: Date.now(), road });
    } catch (error) {
      if (token === generation.current) setMessage((error as {code?: number}).code === 1 ? 'Permiso de ubicacion denegado. El recorrido no cambio.' : error instanceof Error ? error.message : 'No se obtuvo el GPS. El recorrido no cambio.');
    } finally { if (token === generation.current) { lock.current = false; setBusy(false); } }
  };
  const confirm = async () => {
    if (lock.current || !draft || draft.source !== current.current || !routeId || !sellerId || !operatorId) return;
    const token = generation.current; lock.current = true; setBusy(true); setMessage('');
    try {
      if (workDate !== businessDateKey()) throw new Error('Cambio el dia. Actualiza el recorrido.');
      if (Date.now() - draft.createdAt > 120000) throw new Error('La ubicacion de salida vencio. Calcula una propuesta nueva.');
      const result = await confirmProspectorItinerary({ route_id: routeId, seller_id: sellerId, operator_id: operatorId, work_date: workDate,
        store_ids: draft.stops.map(s => s.store_id), revision: draft.revision, road_geometry: shareRoadRoute(draft.road) });
      if (token === generation.current) {
        setPlan(result); setRoad(draft.road); setDraft(null); setMessage('Recorrido confirmado.');
        await cacheRoadRoute(roadScope, draft.road).catch(() => setMessage('Recorrido confirmado. No se guardo el mapa local; el orden sigue confirmado.'));
        if (token === generation.current) onConfirmed?.(applyItinerary(stops, result));
      }
    } catch (error) { if (token === generation.current) { setDraft(null); setMessage(error instanceof Error ? error.message : 'El recorrido no se confirmo.'); } }
    finally { if (token === generation.current) { lock.current = false; setBusy(false); } }
  };
  const shown = draft?.source === signature ? draft.stops : stops;
  const kinds = new Map(shown.map(s => [s.id, s.stop_kind ?? 'route']));
  const points = routeMapStops(shown, []).map((stop, index) => ({ ...stop, number: index + 1, kind: kinds.get(stop.id) }));
  const candidateRoad = draft?.source === signature ? draft.road : road;
  const shownRoad = candidateRoad && JSON.stringify(candidateRoad.storeIds) === JSON.stringify(shown.map(s => s.store_id)) ? candidateRoad : null;
  const locked = protectedStores(visits, control?.pinned_store_ids ?? []);
  const fixed = stops.filter(stop => stop.stop_kind !== 'prospect').length;
  return <section className="prospector-day-plan" aria-label="Recorrido del prospectista">
    <h3>Recorrido del día</h3>
    <p>Tiendas y prospectos se ordenan juntos por calles para evitar vueltas innecesarias.</p>
    <p>{new Date(workDate + 'T12:00:00').toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' })} · {fixed} tiendas de ruta · {stops.length - fixed} prospectos</p>
    {routeId && <div className="itinerary-actions">
      {draft ? <><button type="button" disabled={busy} onClick={() => void confirm()}><Check size={18} />{busy ? 'Confirmando...' : 'Confirmar recorrido'}</button>
        <button type="button" disabled={busy} onClick={() => setDraft(null)}><RotateCcw size={18} />Cancelar</button></>
        : <button type="button" disabled={busy || completed || control?.can_optimize === false || workDate !== businessDateKey() || stops.length < 2 || !points.some(p => p.position && !locked.has(shown.find(s => s.id === p.id)!.store_id))}
          onClick={() => void propose()}><LocateFixed size={18} />{busy ? 'Calculando por calles...' : !control ? 'Reintentar recorrido' : started ? 'Recalcular pendientes' : 'Optimizar recorrido'}</button>}
      {control && !control.can_optimize && <span>Optimizacion desactivada por administracion.</span>}
      {draft && <strong>Propuesta por calles sin confirmar</strong>}
    </div>}
    {message && <p role="status">{message}</p>}
    <Suspense fallback={<div className="route-map-empty" role="status">Cargando mapa…</div>}><RoutePreviewMap stops={points} origin={draft?.origin} roadMode roadRoute={shownRoad} /></Suspense>
    <ol aria-label="Orden de visitas del día">{points.map(point => <li key={point.id} data-kind={point.kind}>
      <span>{point.number}</span><strong>{point.name}</strong>{control?.pinned_store_ids.includes(shown.find(s => s.id === point.id)!.store_id) && <Pin size={15} aria-label="Parada fijada" />}<small>{point.kind === 'prospect' ? 'Seguimiento de prueba' : 'Ruta asignada'}{shown.find(s => s.id === point.id)?.recovery_id ? ` · Reprogramada del ${shown.find(s => s.id === point.id)!.recovery_source_date}` : ''}{!point.position ? ' · Sin GPS' : ''}</small>
    </li>)}</ol>
  </section>;
}
