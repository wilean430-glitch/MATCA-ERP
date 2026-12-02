import { deferredPage as lazy } from '@/app/deferredPage';
import { Suspense, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Navigation, MapPin, Route, RefreshCw, CheckCircle2 } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { getCurrentOperationOperatorId } from '@/domain/operators/operationScope';
import { useAdminItinerary } from '@/features/admin-itinerary/useAdminItinerary';
import { itineraryProgress, itineraryVisitUrl } from '@/features/admin-itinerary/model';
import '@/features/admin-itinerary/admin-itinerary.css';
const AdminItineraryMap = lazy(() => import('@/features/admin-itinerary/AdminItineraryMap'));
export function AdminItineraryPage() {
  const auth = useAuth(), operatorId = getCurrentOperationOperatorId(auth);
  const canView = auth.roles.includes('Administrador');
  const { plan, remote, local, loaded, error, cached, refresh } = useAdminItinerary(auth.user?.id, operatorId, canView);
  const progress = useMemo(() => plan ? itineraryProgress(plan, remote, local) : null, [plan, remote, local]);
  const next = progress?.next;
  const canStart = loaded && (!error || error.startsWith('Sin conexion:'));
  return <div className="page admin-trip"><Link to="/tiendas">← Tiendas</Link><p className="section-kicker">MI OPERACIÓN</p><h1>Mi recorrido pendiente</h1>
    {!loaded && <p role="status">Cargando tu recorrido…</p>}
    {error && <div className="admin-trip-notice" role="status">{error}</div>}
    {loaded && !plan && !error && <p>No tienes un recorrido pendiente preparado para este operador.</p>}
    {plan && progress && <>
      <div className="admin-trip-heading"><div><h2>{plan.title}</h2><p>{plan.payload.stops.length} tiendas · {(plan.payload.meters / 1000).toFixed(1)} km con regreso · {Math.round(plan.payload.seconds / 60)} min de manejo</p><p className="admin-trip-muted">Orden aprobado. La salida corresponde al tramo entre calles, no al número exacto de la casa.</p></div><button type="button" className="admin-trip-button" onClick={() => void refresh()}><RefreshCw size={17} /> Actualizar avance</button></div>
      <div className="admin-trip-progress" role="status">{canStart ? `${plan.payload.stops.length - progress.pending.length} visitadas · ${progress.pending.length} pendientes` : 'Avance pendiente de confirmar'}{cached ? ' · Información guardada en este dispositivo' : ''}</div>
      {next ? <section className="admin-trip-next"><span className="admin-trip-muted">{progress.open ? 'VISITA EN CURSO' : 'SIGUIENTE TIENDA'} · PARADA {next.number}</span><h2>{next.name}</h2><p>{next.code}</p><div className="admin-trip-actions">{canStart ? <Link className="admin-trip-button admin-trip-primary" to={itineraryVisitUrl(next, progress.open?.id)}><MapPin size={18} /> {progress.open ? 'Continuar visita' : 'Visitar tienda'}</Link> : <button type="button" className="admin-trip-button" disabled>Confirma el avance antes de visitar</button>}<a className="admin-trip-button" href={`https://www.google.com/maps/dir/?api=1&destination=${next.lat},${next.lon}&travelmode=driving`} target="_blank" rel="noreferrer"><Navigation size={18} /> Cómo llegar</a></div></section>
        : canStart ? <section className="admin-trip-next"><h2><CheckCircle2 size={22} /> Recorrido completado</h2><p>Las visitas quedaron registradas. Puedes consultar las ventas en Reportes.</p></section> : null}
      <Suspense fallback={<p>Cargando mapa…</p>}><AdminItineraryMap plan={plan} completed={progress.completed} /></Suspense>
      <section><h2><Route size={21} /> Paradas en orden</h2><ol className="admin-trip-stops">{plan.payload.stops.map(s => <li key={s.store_id}><span className="admin-trip-number">{s.number}</span><span><strong>{s.name}</strong><small>{s.code} · {progress.completed.has(s.store_id) ? 'Visitada' : 'Pendiente'}</small></span>{s.store_id === next?.store_id && <span className="admin-trip-badge">Siguiente</span>}</li>)}</ol></section>
      <details className="admin-trip-load"><summary>Mercancía estimada para este recorrido · {plan.payload.load.reduce((n, p) => n + p.recommended, 0)} piezas con margen</summary><div className="admin-trip-table"><table><thead><tr><th>Producto</th><th>Base</th><th>Con margen</th></tr></thead><tbody>{plan.payload.load.map(p => <tr key={p.product_id}><td>{p.name}</td><td>{p.base}</td><td>{p.recommended}</td></tr>)}</tbody></table></div><p className="admin-trip-muted">Estimación aprobada, no una carga ni un ajuste de inventario. No incluye piezas para cambios.</p></details>
    </>}
  </div>;
}
