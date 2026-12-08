import { deferredPage as lazy } from '@/app/deferredPage';
import { Suspense, useEffect, useRef, useState } from 'react';
import { Check, LocateFixed, Pin, RotateCcw } from 'lucide-react';
import type { RouteStoreStop, RouteVisit } from '@/domain/routes/types';
import { routeMapStops } from '@/features/routes/routeMapModel';
import { businessDateKey } from '@/domain/seller-operation/journeyPeriod';
import { getCurrentPosition } from '@/lib/gps/location';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { confirmProspectorItinerary, readItineraryControl, readPendingItinerary, readProspectorItinerary, type PendingItinerary } from './itineraryRepository';
import { applyItinerary, protectedStores, type ItineraryControl, type ProspectorItinerary } from './itineraryModel';
import { cacheRoadRoute, readCachedRoadRoute, requestRoadRoute, type RoadRoute, type RoadScope } from '@/features/routes/roadRouteApi';
import { MAX_ROAD_STOPS, sameItineraryContent, shareRoadRoute, validRoadRoute } from '@/features/routes/roadRouteModel';
import '@/features/routes/RoutePreviewMap.css';

const RoutePreviewMap = lazy(() => import('@/features/routes/RoutePreviewMap'));
export function ProspectorDayMap({ stops, workDate, routeId, sellerId, operatorId, visits = [], started = false, completed = false, onConfirmed, onRefresh, onReviewStateChange }: {
  stops: RouteStoreStop[]; workDate: string; routeId?: string; sellerId?: string; operatorId?: string;
  visits?: RouteVisit[]; started?: boolean; completed?: boolean; onConfirmed?: (stops: RouteStoreStop[]) => void; onRefresh?: () => void;
  onReviewStateChange?: (active: boolean) => void;
}) {
  const [control, setControl] = useState<ItineraryControl | null>(null);
  const [plan, setPlan] = useState<ProspectorItinerary | null>(null);
  const [draft, setDraft] = useState<{ stops: RouteStoreStop[]; origin: [number, number]; source: string; revision: number; createdAt: number; road: RoadRoute } | null>(null);
  const [road, setRoad] = useState<RoadRoute | null>(null);
  const [pending, setPending] = useState<PendingItinerary | null>(null);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const reviewingRef = useRef(false);
  const lock = useRef(false), generation = useRef(0);
  useEffect(() => { onReviewStateChange?.(busy || reviewing || Boolean(pending)); }, [busy, reviewing, pending, onReviewStateChange]);
  useEffect(() => () => { onReviewStateChange?.(false); }, [onReviewStateChange]);
  // Sync metadata and catalog text must not cancel an in-flight road request.
  // Only changes to the route, coordinates, membership or visit locks invalidate it.
  const signature = JSON.stringify([routeId, sellerId, operatorId, workDate,
    routeMapStops(stops, []).map(point => [point.storeId, point.position,
      stops.find(stop => stop.id === point.id)?.stop_kind ?? 'route', Boolean(stops.find(stop => stop.id === point.id)?.combination_completed)]),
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
      if (lock.current || reviewingRef.current) return;
      try {
        const [next, permissions, cachedRoad] = await Promise.all([
          readProspectorItinerary(routeId, sellerId, workDate), readItineraryControl(routeId, sellerId, operatorId, workDate).catch(error => { if (token === generation.current) setMessage(error instanceof Error ? error.message : 'No se pudo consultar el permiso. Pulsa Reintentar recorrido.'); return null; }),
          readCachedRoadRoute(roadScope, roadStops).catch(() => null),
        ]);
        if (token !== generation.current || lock.current || reviewingRef.current) return;
        const unresolved = await readPendingItinerary(routeId, sellerId, workDate);
        if (token !== generation.current || lock.current || reviewingRef.current) return;
        setPending(unresolved); setPlan(next); setControl(permissions); setRoad(cachedRoad ?? (validRoadRoute(next?.road_geometry, roadScope, roadStops) ? next!.road_geometry : null));
        if (unresolved) setMessage('Una confirmación quedó sin comprobar. El recorrido anterior se conserva; pulsa Comprobar guardado.');
        else if (next?.local_cache_failed) setMessage('El recorrido está guardado en el servidor, pero falta guardar su copia en este teléfono. Mantén conexión y actualiza antes de salir sin señal.');
        if (permissions) setMessage(previous => previous.startsWith('No se pudo consultar el permiso') || previous.startsWith('Sin conexion') ? '' : previous);
        const applied = applyItinerary(stops, next);
        if (JSON.stringify(applied.map(s => s.store_id)) !== JSON.stringify(stops.map(s => s.store_id))) onConfirmed?.(applied);
      } catch (error) { if (token === generation.current) setMessage(error instanceof Error ? error.message : 'No se pudo consultar el permiso de recorrido.'); }
    };
    void refresh(); window.addEventListener('online', refresh); window.addEventListener('focus', refresh);
    return () => { generation.current++; window.removeEventListener('online', refresh); window.removeEventListener('focus', refresh); };
  }, [signature]); // A changed visit invalidates the preview before confirmation.
  const propose = async () => {
    if (lock.current || pending || !routeId || !sellerId || !operatorId) return;
    // Close the GPS gate synchronously, before any React render or async read.
    reviewingRef.current = true; setReviewing(true); onReviewStateChange?.(true);
    const source = current.current, token = generation.current, identity = getSyncIdentity();
    lock.current = true; setBusy(true); setMessage('Obteniendo tu ubicación y calculando el recorrido por calles…'); setDraft(null);
    try {
      if (identity.userId !== sellerId || workDate !== businessDateKey()) throw new Error('Solo puedes ordenar tu recorrido de hoy.');
      if (stops.length > MAX_ROAD_STOPS) throw new Error(`Este recorrido tiene ${stops.length} paradas. El cálculo admite hasta ${MAX_ROAD_STOPS}; pide a Administración ajustar la combinación. Todas las tiendas se conservan.`);
      const permission = await readItineraryControl(routeId, sellerId, operatorId, workDate); assertSyncIdentity(identity);
      if (token !== generation.current || source !== current.current) return;
      setControl(permission); if (!permission.can_optimize) throw new Error('Administracion desactivo Optimizar recorrido del dia.');
      const ordered = (rows: Array<{storeId: string; position: [number, number] | null}>) => [...rows].map(({storeId,position}) => ({storeId,position})).sort((a,b) => a.storeId.localeCompare(b.storeId));
      if (!sameItineraryContent(ordered(permission.day_stops ?? []), ordered(roadStops))) throw Object.assign(new Error('La lista o el GPS de las tiendas cambió. Pulsa Actualizar recorrido antes de calcular.'), { code: 'ROUTE_CHANGED' });
      if (!navigator.geolocation) throw new Error('El GPS no esta disponible. Se conserva el orden actual.');
      const position = await getCurrentPosition(); assertSyncIdentity(identity);
      if (position.accuracy == null || !Number.isFinite(position.accuracy) || position.accuracy > 200) throw new Error('La precision GPS es insuficiente. Intenta de nuevo al aire libre.');
      const origin: [number, number] = [position.latitude, position.longitude];
      if (token !== generation.current || source !== current.current) return;
      const road = await requestRoadRoute(roadScope, roadStops, origin); assertSyncIdentity(identity);
      if (road.contextFingerprint !== permission.contextFingerprint) throw new Error('Cambió una visita o un permiso durante el cálculo. Actualiza el recorrido y calcula de nuevo.');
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
        setPlan(result); setRoad(draft.road); setDraft(null); setMessage(result.local_cache_failed ? 'Recorrido guardado en el servidor. Falta guardar su copia en este teléfono; mantén conexión y actualiza antes de salir sin señal.' : 'Recorrido confirmado.');
        await cacheRoadRoute(roadScope, draft.road).catch(() => setMessage('Recorrido confirmado. No se guardo el mapa local; el orden sigue confirmado.'));
        if (token === generation.current) {
          onConfirmed?.(applyItinerary(stops, result));
          reviewingRef.current = false; setReviewing(false);
        }
      }
    } catch (error) { if (token === generation.current) { setDraft(null); setMessage(error instanceof Error ? error.message : 'El recorrido no se confirmo.');
      setPending(await readPendingItinerary(routeId, sellerId, workDate).catch(() => null)); } }
    finally { if (token === generation.current) { lock.current = false; setBusy(false); } }
  };
  const recover = async () => {
    if (lock.current || !pending || !routeId || !sellerId) return;
    const token = generation.current; lock.current = true; setBusy(true);
    try {
      const result = await confirmProspectorItinerary(pending);
      if (token !== generation.current) return;
      setPlan(result); setPending(null); setDraft(null);
      setRoad(validRoadRoute(result.road_geometry, roadScope, roadStops) ? result.road_geometry : null);
      setMessage(result.local_cache_failed ? 'Guardado comprobado en el servidor. Falta guardar su copia en este teléfono; mantén conexión y actualiza.' : 'Guardado comprobado. Puedes continuar con el recorrido confirmado.');
      onConfirmed?.(applyItinerary(stops, result));
      reviewingRef.current = false; setReviewing(false);
    } catch (error) { if (token === generation.current) {
      setMessage(error instanceof Error ? error.message : 'No se pudo comprobar el guardado.');
      setPending(await readPendingItinerary(routeId, sellerId, workDate).catch(() => null));
    } } finally { if (token === generation.current) { lock.current = false; setBusy(false); } }
  };
  const shown = draft?.source === signature ? draft.stops : stops;
  const kinds = new Map(shown.map(s => [s.id, s.stop_kind ?? 'route']));
  const points = routeMapStops(shown, []).map((stop, index) => ({ ...stop, number: index + 1, kind: kinds.get(stop.id) }));
  const candidateRoad = draft?.source === signature ? draft.road : road;
  const shownRoad = candidateRoad && JSON.stringify(candidateRoad.storeIds) === JSON.stringify(shown.map(s => s.store_id)) ? candidateRoad : null;
  const locked = protectedStores(visits, control?.pinned_store_ids ?? []);
  for (const s of control?.day_stops ?? []) if (s.locked) locked.add(s.storeId);
  for (const s of stops) if (s.combination_completed) locked.add(s.store_id);
  const fixed = stops.filter(stop => stop.stop_kind !== 'prospect').length;
  return <section className="prospector-day-plan" aria-label="Recorrido del prospectista">
    <h3>Recorrido del día</h3>
    <p>Tiendas y prospectos se ordenan juntos por calles para evitar vueltas innecesarias.</p>
    <p>{new Date(workDate + 'T12:00:00').toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' })} · {fixed} tiendas de ruta · {stops.length - fixed} prospectos</p>
    {routeId && <div className="itinerary-actions">
      {pending ? <button type="button" disabled={busy} onClick={() => void recover()}><Check size={18}/>{busy ? 'Comprobando...' : 'Comprobar guardado'}</button> : draft ? <><button type="button" disabled={busy} onClick={() => void confirm()}><Check size={18} />{busy ? 'Confirmando...' : 'Confirmar recorrido'}</button>
        <button type="button" disabled={busy} onClick={() => { setDraft(null); reviewingRef.current = false; setReviewing(false); setMessage('Propuesta cancelada. Se conserva el recorrido confirmado y su avance.'); }}><RotateCcw size={18} />Cancelar</button></>
        : <button type="button" disabled={busy || completed || stops.length > MAX_ROAD_STOPS || control?.can_optimize === false || workDate !== businessDateKey() || stops.length < 2 || !points.some(p => p.position && !locked.has(shown.find(s => s.id === p.id)!.store_id))}
          onClick={() => void propose()}><LocateFixed size={18} />{busy ? 'Calculando por calles...' : !control ? 'Reintentar recorrido' : started ? 'Recalcular pendientes' : 'Optimizar recorrido'}</button>}
      {control && !control.can_optimize && <span>Optimizacion desactivada por administracion.</span>}
      {draft && <strong>Propuesta por calles sin confirmar</strong>}
      {reviewing && !draft && !pending && !busy && <button type="button" onClick={() => { reviewingRef.current = false; setReviewing(false); setMessage('Se conserva el recorrido confirmado y su avance.'); }}>Volver al recorrido actual</button>}
      {onRefresh && <button type="button" disabled={busy} onClick={() => { setDraft(null); onRefresh(); }}><RotateCcw size={18}/>Actualizar recorrido</button>}
    </div>}
    {message && <p role="status">{message}</p>}
    {(reviewing || pending) && <p className="itinerary-review-notice">El GPS sigue disponible en el mapa. No se abrirán visitas automáticamente hasta terminar de revisar este recorrido.</p>}
    {stops.length > MAX_ROAD_STOPS && <p role="status">Este recorrido tiene {stops.length} paradas. El cálculo por calles admite hasta {MAX_ROAD_STOPS}. Administración debe ajustar la combinación; no se quitaron tiendas ni se reinició el avance.</p>}
    <Suspense fallback={<div className="route-map-empty" role="status">Cargando mapa…</div>}><RoutePreviewMap stops={points} origin={draft?.origin} roadMode roadRoute={shownRoad} /></Suspense>
    <ol aria-label="Orden de visitas del día">{points.map(point => <li key={point.id} data-kind={point.kind}>
      <span>{point.number}</span><strong>{point.name}</strong>{control?.pinned_store_ids.includes(shown.find(s => s.id === point.id)!.store_id) && <Pin size={15} aria-label="Parada fijada" />}<small>{point.kind === 'prospect' ? 'Seguimiento de prueba' : 'Ruta asignada'}{!point.position ? ' · Sin GPS' : ''}</small>
    </li>)}</ol>
  </section>;
}
