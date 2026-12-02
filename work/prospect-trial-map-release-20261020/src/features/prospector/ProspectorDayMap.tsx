import { lazy, Suspense } from 'react';
import type { RouteStoreStop } from '@/domain/routes/types';
import { routeMapStops } from '@/features/routes/routeMapModel';
import '@/features/routes/RoutePreviewMap.css';

const RoutePreviewMap = lazy(() => import('@/features/routes/RoutePreviewMap'));
export function ProspectorDayMap({ stops, workDate }: { stops: RouteStoreStop[]; workDate: string }) {
  const points = routeMapStops(stops, []).map((stop, index) => ({ ...stop, number: index + 1, kind: stops[index]?.stop_kind ?? 'route' as const }));
  const fixed = stops.filter(stop => stop.stop_kind !== 'prospect').length;
  return <section className="prospector-day-plan" aria-label="Recorrido del prospectista">
    <h3>Recorrido del día</h3>
    <p>{new Date(workDate + 'T12:00:00').toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' })} · {fixed} tiendas de ruta · {stops.length - fixed} prospectos</p>
    <Suspense fallback={<div className="route-map-empty" role="status">Cargando mapa…</div>}><RoutePreviewMap stops={points} /></Suspense>
    <ol aria-label="Orden de visitas del día">{points.map(point => <li key={point.id} data-kind={point.kind}>
      <span>{point.number}</span><strong>{point.name}</strong><small>{point.kind === 'prospect' ? 'Seguimiento de prueba' : 'Ruta asignada'}{!point.position ? ' · Sin GPS' : ''}</small>
    </li>)}</ol>
  </section>;
}
