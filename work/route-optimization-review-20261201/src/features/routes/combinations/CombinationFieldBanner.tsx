import type { RouteAssignment, RouteStoreStop, RouteVisit } from '@/domain/routes/types';
import { calculateSellerRouteProgress, effectiveRouteVisits } from '@/features/seller/operation/sellerRouteProgress';
import './route-combinations.css';

export function CombinationFieldBanner({ assignment, stops, visits, active, onChoose }: {
  assignment: RouteAssignment; stops: RouteStoreStop[]; visits: RouteVisit[]; active: boolean;
  onChoose: (stop: RouteStoreStop) => void;
}) {
  if (!assignment.combination_id && !stops.some(s => s.combination_id)) return null;
  const progress = calculateSellerRouteProgress(stops, visits);
  const closed = new Set(effectiveRouteVisits(visits).filter(v => ['cerrada', 'completada', 'FINALIZADA'].includes(v.status)).map(v => v.store_id));
  const pending = stops.filter(s => !closed.has(s.store_id) && !s.combination_completed);
  return <section className="rc-combination-banner" aria-label="Combinación especial del día">
    <span className="rc-badge">Combinación especial · Solo esta fecha</span>
    <h3>{assignment.routes?.name}</h3>
    <p>{progress.completedStores} de {progress.totalStores} visitas terminadas · {assignment.assigned_date}</p>
    <p>Incluye tiendas y prospectos de las rutas combinadas. Las rutas habituales no cambian.</p>
    {active && pending.length > 0 && <details><summary>Elegir otra tienda</summary>{pending.map(s => <div className="rc-choose-stop" key={s.id}><span>{s.stores?.name ?? 'Tienda'}<small>{s.combination_sources?.map(o => (o.name ?? 'Ruta') + ' · ' + o.source_date).join(' / ')}</small></span><button type="button" className="button-secondary" onClick={() => onChoose(s)}>Visitar</button></div>)}</details>}
  </section>;
}
