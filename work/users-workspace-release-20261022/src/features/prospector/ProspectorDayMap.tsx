import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Check, LocateFixed, Pin, RotateCcw } from 'lucide-react';
import type { RouteStoreStop, RouteVisit } from '@/domain/routes/types';
import { routeMapStops } from '@/features/routes/routeMapModel';
import { businessDateKey } from '@/domain/seller-operation/journeyPeriod';
import { getCurrentPosition } from '@/lib/gps/location';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { confirmProspectorItinerary, readItineraryControl, readProspectorItinerary } from './itineraryRepository';
import { applyItinerary, proposeProspectorItinerary, protectedStores, type ItineraryControl, type ProspectorItinerary } from './itineraryModel';
import '@/features/routes/RoutePreviewMap.css';

const RoutePreviewMap = lazy(() => import('@/features/routes/RoutePreviewMap'));
export function ProspectorDayMap({ stops, workDate, routeId, sellerId, operatorId, visits = [], started = false, completed = false, onConfirmed }: {
  stops: RouteStoreStop[]; workDate: string; routeId?: string; sellerId?: string; operatorId?: string;
  visits?: RouteVisit[]; started?: boolean; completed?: boolean; onConfirmed?: (stops: RouteStoreStop[]) => void;
}) {
  const [control, setControl] = useState<ItineraryControl | null>(null);
  const [plan, setPlan] = useState<ProspectorItinerary | null>(null);
  const [draft, setDraft] = useState<{ stops: RouteStoreStop[]; origin: [number, number]; source: string; revision: number; createdAt: number } | null>(null);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const lock = useRef(false), generation = useRef(0);
  const signature = JSON.stringify([routeId, sellerId, operatorId, workDate, stops, visits]);
  const current = useRef(signature); current.current = signature;
  useEffect(() => {
    const token = ++generation.current; lock.current = false; setBusy(false); setDraft(null); setControl(null); setPlan(null);
    if (!routeId || !sellerId || !operatorId) return;
    const refresh = async () => {
      if (lock.current) return;
      try {
        const [next, permissions] = await Promise.all([
          readProspectorItinerary(routeId, sellerId, workDate), readItineraryControl(routeId, sellerId, operatorId),
        ]);
        if (token !== generation.current) return;
        setPlan(next); setControl(permissions);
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
    lock.current = true; setBusy(true); setMessage(''); setDraft(null);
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
      setDraft({ stops: proposeProspectorItinerary(stops, visits, permission.pinned_store_ids, origin), origin, source, revision: plan?.revision ?? 0, createdAt: Date.now() });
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
        store_ids: draft.stops.map(s => s.store_id), revision: draft.revision });
      if (token === generation.current) { setPlan(result); setDraft(null); setMessage('Recorrido confirmado.'); onConfirmed?.(applyItinerary(stops, result)); }
    } catch (error) { if (token === generation.current) { setDraft(null); setMessage(error instanceof Error ? error.message : 'El recorrido no se confirmo.'); } }
    finally { if (token === generation.current) { lock.current = false; setBusy(false); } }
  };
  const shown = draft?.source === signature ? draft.stops : stops;
  const kinds = new Map(shown.map(s => [s.id, s.stop_kind ?? 'route']));
  const points = routeMapStops(shown, []).map((stop, index) => ({ ...stop, number: index + 1, kind: kinds.get(stop.id) }));
  const locked = protectedStores(visits, control?.pinned_store_ids ?? []);
  const fixed = stops.filter(stop => stop.stop_kind !== 'prospect').length;
  return <section className="prospector-day-plan" aria-label="Recorrido del prospectista">
    <h3>Recorrido del día</h3>
    <p>{new Date(workDate + 'T12:00:00').toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' })} · {fixed} tiendas de ruta · {stops.length - fixed} prospectos</p>
    {routeId && <div className="itinerary-actions">
      {draft ? <><button type="button" disabled={busy} onClick={() => void confirm()}><Check size={18} />{busy ? 'Confirmando...' : 'Confirmar recorrido'}</button>
        <button type="button" disabled={busy} onClick={() => setDraft(null)}><RotateCcw size={18} />Cancelar</button></>
        : <button type="button" disabled={busy || completed || !control?.can_optimize || workDate !== businessDateKey() || stops.length < 2 || !points.some(p => p.position && !locked.has(shown.find(s => s.id === p.id)!.store_id))}
          onClick={() => void propose()}><LocateFixed size={18} />{busy ? 'Obteniendo GPS...' : started ? 'Recalcular pendientes' : 'Optimizar recorrido'}</button>}
      {control && !control.can_optimize && <span>Optimizacion desactivada por administracion.</span>}
      {draft && <strong>Propuesta sin confirmar · Cercania GPS</strong>}
    </div>}
    {message && <p role="status">{message}</p>}
    <Suspense fallback={<div className="route-map-empty" role="status">Cargando mapa…</div>}><RoutePreviewMap stops={points} origin={draft?.origin} /></Suspense>
    <ol aria-label="Orden de visitas del día">{points.map(point => <li key={point.id} data-kind={point.kind}>
      <span>{point.number}</span><strong>{point.name}</strong>{control?.pinned_store_ids.includes(shown.find(s => s.id === point.id)!.store_id) && <Pin size={15} aria-label="Parada fijada" />}<small>{point.kind === 'prospect' ? 'Seguimiento de prueba' : 'Ruta asignada'}{!point.position ? ' · Sin GPS' : ''}</small>
    </li>)}</ol>
  </section>;
}
