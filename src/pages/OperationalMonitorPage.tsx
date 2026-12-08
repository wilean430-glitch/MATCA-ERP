import { RecoveryBoard } from '@/features/recovery/RecoveryBoard';
import { deferredPage as lazy } from '@/app/deferredPage';
import { JourneyControlPanel } from '@/features/journeys/JourneyControlPanel';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Activity, ArrowLeft, ArrowUpRight, CheckCircle2, Clock3, MapPin, Package, RefreshCw, Route, Search, ShoppingCart, Smartphone, Users, Wallet } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { DeviceHealthMonitor } from '@/components/feedback/DeviceHealthMonitor';
import { readOperationalMonitor } from '@/features/monitoring/monitorApi';
import { projectWorker, projectWorkers, type MonitorSnapshot, type MonitorWorker } from '@/features/monitoring/operationalMonitor';
import { describeDeviceHealth } from '@/lib/offline/deviceHealthApi';
import { describeLocation, indexLatestLocations } from '@/features/monitoring/locationTypes';
import { ListPagination, useListPage } from '@/components/navigation/ListPagination';
import { TeamLocationMap } from '@/features/monitoring/TeamLocationMap';
import '@/features/routes/RoutePreviewMap.css';
import { CommissionHistory } from '@/features/commissions/CommissionHistory';
import { useCompensation } from '@/features/commissions/useCompensation';

import '@/features/prospector/itinerary-settings.css';
const ProspectorItineraryAdmin = lazy(() => import('@/features/prospector/ProspectorItineraryAdmin').then(module => ({ default: module.ProspectorItineraryAdmin })));

const RoutePreviewMap = lazy(() => import('@/features/routes/RoutePreviewMap'));
const VisitReviewPanel = lazy(() => import('@/features/visits/VisitReviewPanel').then(m=>({default:m.VisitReviewPanel})));

const money = (value: number) => value.toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });
const date = (value: unknown) => value ? new Date(String(value)).toLocaleString('es-MX', { timeZone: 'America/Mexico_City' }) : 'Sin registro';
const initials = (name: string) => name.split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();
type View = ReturnType<typeof projectWorker>;
function Totals({ values }: { values: Array<{ label: string; value: string | number; icon: typeof Users; tone: string }> }) {
  return <dl className="monitor-stats">{values.map(({ label, value, icon: Icon, tone }) => <div className="monitor-stat" key={label}>
    <dt><span className={`monitor-stat-icon ${tone}`}><Icon size={20} /></span>{label}</dt><dd>{value}</dd></div>)}</dl>;
}
function Badge({ label, tone = 'muted' }: { label: string; tone?: string }) { return <span className={`device-health-badge ${tone}`}>{label}</span>; }

export function OperationalMonitorPage() {
  const { user } = useAuth();
  const { workerId } = useParams();
  const [snapshot, setSnapshot] = useState<{ data: MonitorSnapshot; at: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => performance.now());
  const [query, setQuery] = useState('');
  const [role, setRole] = useState('Todos');
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const reload = useRef<() => void>(() => {});
  useEffect(() => {
    let disposed = false, running = false;
    setSnapshot(null); setError(null);
    const load = async () => {
      if (disposed || running) return;
      running = true; setBusy(true);
      try {
        const data = await readOperationalMonitor();
        if (!disposed) { const at = performance.now(); setSnapshot({ data, at }); setNow(at); setError(null); }
      } catch (failure) {
        if (!disposed) {
          const source = failure as { code?: string; message?: string };
          setError(source?.message?.slice(0, 300) || 'No se pudo consultar monitoreo.');
          if (source?.code === '42501' || source?.code?.startsWith('PGRST30')) setSnapshot(null);
        }
      } finally { running = false; if (!disposed) setBusy(false); }
    };
    const refresh = () => { if (document.visibilityState !== 'hidden') void load(); };
    reload.current = refresh; void load();
    const poll = window.setInterval(refresh, 15000);
    const age = window.setInterval(() => setNow(performance.now()), 5000);
    window.addEventListener('online', refresh); window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      disposed = true; window.clearInterval(poll); window.clearInterval(age);
      window.removeEventListener('online', refresh); window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [user?.id]);
  const current = snapshot?.data.userId === user?.id ? snapshot : null;
  const data = current?.data, elapsed = current ? Math.max(0, now - current.at) : 0;
  const worker = data?.workers.find(row => row.id === workerId);
  const views = useMemo(() => data
    ? projectWorkers(data, workerId ? data.workers.filter(person => person.id === workerId).map(person => person.id) : undefined)
    : new Map<string, View>(), [data, workerId]);
  const rows = useMemo(() => data?.workers.filter(row => row.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()) && (role === 'Todos' || row.roles.includes(role))) ?? [], [data?.workers, query, role]);
  const teamPage = useListPage(rows, JSON.stringify([user?.id, query, role]));
  const latestLocations = useMemo(() => indexLatestLocations(data?.locations ?? []), [data?.locations]);
  const stale = Boolean(error || data?.recoveryError || elapsed > 45000);
  const located = data?.workers.filter(person => describeLocation(latestLocations.get(person.id), data.snapshotAt, elapsed).fresh).length ?? 0;
  return <section className="op-monitor">
    <header className="op-monitor-heading"><div>
      {workerId ? <Link to="/monitoreo" className="op-monitor-back"><ArrowLeft size={16} /> Equipo</Link> : <span className="monitor-eyebrow">MATCA / OPERACION</span>}
      <h1>{workerId ? worker?.name ?? 'Perfil operativo' : 'Monitoreo de campo'}</h1><p>{worker ? worker.roles.join(' · ') : 'Equipo, rutas y actividad del dia'}</p></div>
      <button type="button" className="monitor-icon-button" aria-label="Actualizar monitoreo" title="Actualizar monitoreo" disabled={busy} onClick={() => reload.current()}><RefreshCw size={21} className={busy ? 'monitor-spin' : ''} /></button>
    </header>
    <div className={`op-monitor-freshness ${stale ? 'stale' : ''}`} role="status">{data ? <>
      <span className="monitor-sync-label"><span className={`monitor-dot ${stale ? 'amber' : 'green'}`} /><strong>{stale ? 'Consulta sin actualizar' : 'Datos confirmados en servidor'}</strong></span>
      <span><Clock3 size={14} /> {date(data.snapshotAt)} · hace {Math.floor(elapsed / 1000)} s</span>
    </> : busy ? 'Consultando servidor…' : 'Sin consulta confirmada'}</div>
    {error ? <p role="alert" className="op-monitor-warning">{error}{data ? ' Se conserva la consulta anterior con su fecha.' : ''}</p> : null}
    {data?.recoveryError && <p role="alert" className="op-monitor-warning">{data.recoveryError}</p>}
    {workerId ? data && (worker ? <WorkerDetail key={worker.id} worker={worker} data={data} elapsed={elapsed} view={views.get(worker.id)!} /> : <p className="monitor-empty">Este usuario no esta disponible en tu equipo autorizado.</p>) : <>
      <Totals values={[
        { label: 'Personas en equipo', value: data?.workers.length ?? '—', icon: Users, tone: 'blue' },
        { label: 'GPS reciente', value: data ? `${located} / ${data.workers.length}` : '—', icon: MapPin, tone: 'green' },
        { label: 'Ventas hoy', value: data ? money([...views.values()].reduce((sum, view) => sum + view.salesAmount, 0)) : '—', icon: ShoppingCart, tone: 'violet' },
        { label: 'Cobros hoy', value: data ? money([...views.values()].reduce((sum, view) => sum + view.collectedAmount, 0)) : '—', icon: Wallet, tone: 'amber' },
      ]} />
      <section className="op-monitor-section monitor-map-section"><div className="monitor-section-title"><h2><MapPin size={20} /> Ubicaciones del equipo</h2><Badge label={`${located} ${located === 1 ? 'reciente' : 'recientes'}`} tone={located ? 'ready' : 'muted'} /></div>
        {data ? <TeamLocationMap workers={rows} locations={data.locations ?? []} serverNow={data.snapshotAt} elapsed={elapsed} /> : <div className="monitor-map-loading">Esperando ubicaciones confirmadas…</div>}
      </section>
      <section className="op-monitor-section"><div className="monitor-section-title"><h2><Users size={20} /> Equipo</h2><span>{rows.length} {rows.length === 1 ? 'persona' : 'personas'}</span></div>
        <div className="op-monitor-filters"><label className="monitor-search"><Search size={18} /><input aria-label="Buscar persona" placeholder="Buscar persona" type="search" value={query} onChange={event => setQuery(event.target.value)} /></label>
          <select aria-label="Perfil" value={role} onChange={event => setRole(event.target.value)}><option>Todos</option><option>Vendedor</option><option>Prospector</option></select></div>
        {data && !rows.length ? <p className="monitor-empty">Sin personas disponibles para esta consulta.</p> : null}
        <ul className="op-monitor-team">{teamPage.visible.map(person => {
          const view = views.get(person.id)!, latest = [...view.devices].sort((a, b) => b.received_at.localeCompare(a.received_at))[0];
          const health = latest ? describeDeviceHealth(latest, data!.snapshotAt, elapsed) : { label: 'Sin reporte de celular', tone: 'muted' };
          const gps = describeLocation(latestLocations.get(person.id), data!.snapshotAt, elapsed);
          const completed = view.routes.reduce((n, route) => n + route.completed, 0), total = view.routes.reduce((n, route) => n + route.stops.length, 0);
          return <li key={person.id}><div className="monitor-person"><span className="monitor-avatar">{initials(person.name)}</span><div><h3><Link to={`/monitoreo/${person.id}`}>{person.name}<ArrowUpRight size={17} /></Link></h3><span>{person.roles.join(' · ')}</span></div><Badge {...health} /></div>
            <dl className="monitor-person-numbers"><div><dt>Ventas hoy</dt><dd>{money(view.salesAmount)}</dd></div><div><dt>Cobros hoy</dt><dd>{money(view.collectedAmount)}</dd></div><div><dt>Inventario</dt><dd>{view.inventory.reduce((sum, row) => sum + row.quantity, 0)} <small>piezas</small></dd></div></dl>
            <div className="monitor-person-route"><span><Route size={16} /> {completed} / {total} tiendas</span><span className={gps.fresh ? 'monitor-text-green' : ''}><MapPin size={15} />{gps.label}</span></div><progress value={completed} max={Math.max(1, total)} aria-label={`Avance de ${person.name}`} />
            {view.previousJourney ? <p className="op-monitor-warning">Jornada anterior sin terminar</p> : null}{view.incompleteSales ? <p className="op-monitor-warning">{view.incompleteSales} venta(s) con detalle por revisar</p> : null}
          </li>;
        })}</ul><ListPagination pagination={teamPage} label="Paginación del equipo" />
      </section><details className="monitor-diagnostics" open={diagnosticsOpen} onToggle={event => setDiagnosticsOpen(event.currentTarget.open)}><summary><Smartphone size={18} /> Diagnostico de sincronizacion</summary>{diagnosticsOpen && <DeviceHealthMonitor />}</details>
    </>}
  </section>;
}

const tabs = [{ name: 'Resumen', icon: Activity }, { name: 'Ruta', icon: Route }, { name: 'Inventario', icon: Package }, { name: 'Ventas', icon: ShoppingCart }, { name: 'Dispositivos', icon: Smartphone }] as const;
function WorkerDetail({ worker, data, elapsed, view }: { worker: MonitorWorker; data: MonitorSnapshot; elapsed: number; view: View }) {
  const [tab, setTab] = useState<string>('Resumen');
  const [routeSettingsOpen, setRouteSettingsOpen] = useState(false);
  const { roles, primaryRole } = useAuth();
  const canManageRoute = (roles ?? [primaryRole]).some(role => role === 'Administrador' || role === 'Supervisor');
  const latestLocations = useMemo(() => indexLatestLocations(data.locations ?? []), [data.locations]);
  const productNames = useMemo(() => {
    const names = new Map<unknown, string>();
    for (const entry of data.rows) if (entry.table === 'products' && !names.has(entry.id)) names.set(entry.id, String(entry.row.name ?? 'Producto sin nombre'));
    return names;
  }, [data.rows]);
  const compensation = useCompensation(worker.id, tab === 'Resumen' && worker.roles.includes('Prospector'));
  const location = latestLocations.get(worker.id), gps = describeLocation(location, data.snapshotAt, elapsed);
  const stock = view.inventory.reduce((sum, row) => sum + row.quantity, 0);
  return <>
    <Totals values={[{ label: 'Ventas hoy', value: money(view.salesAmount), icon: ShoppingCart, tone: 'blue' }, { label: 'Cobros hoy', value: money(view.collectedAmount), icon: Wallet, tone: 'green' },
      { label: 'Visitas hoy', value: view.visits.length, icon: Route, tone: 'violet' }, { label: 'Inventario', value: `${stock} piezas`, icon: Package, tone: 'amber' }]} />
    <div className="monitor-tabs" role="tablist" aria-label="Actividad del colaborador">{tabs.map(({ name, icon: Icon }, index) => <button key={name} id={`monitor-tab-${name}`} role="tab" tabIndex={tab === name ? 0 : -1} aria-selected={tab === name} aria-controls="monitor-panel" onClick={() => setTab(name)} onKeyDown={event => {
      if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
      setTab(tabs[next].name); document.getElementById(`monitor-tab-${tabs[next].name}`)?.focus();
    }}><Icon size={17} />{name}</button>)}</div>
    <div role="tabpanel" id="monitor-panel" aria-labelledby={`monitor-tab-${tab}`}>
      {tab === 'Resumen' ? <section className="op-monitor-section"><div className="monitor-section-title"><h2><MapPin size={20} /> Ultima ubicacion</h2><Badge {...gps} /></div>
        <TeamLocationMap workers={[worker]} locations={data.locations ?? []} serverNow={data.snapshotAt} elapsed={elapsed} />
        <div className="monitor-location-meta"><span><Clock3 size={16} /> {date(location?.located_at ?? location?.received_at)}</span><span>{location?.accuracy_m !== null && location?.accuracy_m !== undefined ? `Precision: ±${Math.round(location.accuracy_m)} m` : 'Sin precision reportada'}</span></div><Journey view={view} />
      </section> : null}
      {tab === 'Resumen' && worker.roles.includes('Prospector') && <JourneyControlPanel key={'journey-'+worker.id} sellerId={worker.id}/>}
      {tab === 'Resumen' && <Suspense fallback={<p role="status">Preparando revisión de visitas…</p>}><VisitReviewPanel key={'visit-review-'+worker.id} sellerId={worker.id}/></Suspense>}
      {tab === 'Resumen' && worker.roles.includes('Prospector') && <section className="op-monitor-section">
        {compensation.error && <p role="alert" className="op-monitor-warning">{compensation.error} {compensation.data ? 'Se conserva el ultimo historial confirmado.' : ''}</p>}
        {compensation.account && compensation.data ? <CommissionHistory key={worker.id} account={compensation.account} at={compensation.data.snapshotAt}/>
          : <p className="monitor-empty">{compensation.busy?'Consultando comisiones...':compensation.error?'Saldo sin confirmar.':'Sin regla de comision configurada.'}</p>}
      </section>}
      {tab === 'Ruta' ? <section className="op-monitor-section"><h2><Route size={20} /> Jornada y ruta</h2><Journey view={view} />
        {worker.roles.includes('Prospector') && canManageRoute && <details className="itinerary-settings" open={routeSettingsOpen}
          onToggle={event => setRouteSettingsOpen(event.currentTarget.open)}>
          <summary><span className="itinerary-settings-icon"><Route size={20}/></span><span><strong>Configurar recorrido</strong><small>Permisos y paradas que deben conservar su lugar</small></span><span className="itinerary-settings-action">{routeSettingsOpen ? 'Cerrar' : 'Configurar'}</span></summary>
          {routeSettingsOpen && <Suspense fallback={<p role="status" className="itinerary-state">Consultando las rutas…</p>}><ProspectorItineraryAdmin key={worker.id} sellerId={worker.id}/></Suspense>}
        </details>}
        {worker.roles.includes('Prospector') && <RecoveryBoard compact sellerId={worker.id}/>}
        {!view.routes.length ? <p className="monitor-empty">Sin ruta asignada para la fecha de la consulta.</p> : null}
        {view.routes.map(route => <div className="op-monitor-route" key={route.id}><div className="monitor-section-title"><h3>{route.name}</h3><Badge label={`${route.completed} / ${route.stops.length}`} tone="pending" /></div><p>{route.completed} de {route.stops.length} tiendas finalizadas hoy</p><progress value={route.completed} max={Math.max(1, route.stops.length)} aria-label={`Avance de ${route.name}`} />
          <p>{route.confirmedAt ? `Recorrido confirmado · ${date(route.confirmedAt)}` : 'Orden asignado · Sin recorrido confirmado'}</p>
          <Suspense fallback={<p role="status">Cargando mapa...</p>}><RoutePreviewMap stops={route.mapStops} roadMode roadRoute={route.road} /></Suspense>
          <ol>{route.stops.map((stop, index) => <li key={stop.storeId}><span className={`monitor-stop-index ${stop.state === 'Finalizada' ? 'done' : ''}`}>{stop.state === 'Finalizada' ? <CheckCircle2 size={18} /> : index + 1}</span><div><strong>{stop.name}</strong><small>{stop.kind === 'prospect' ? 'Prospecto de hoy' : 'Ruta asignada'}</small><span>{stop.outcome ? stop.outcome.split('_').join(' ') : stop.state}</span>{stop.at ? <small>{date(stop.at)}</small> : null}</div><Badge label={stop.state} tone={stop.state === 'Finalizada' ? 'ready' : 'muted'} /></li>)}</ol>
        </div>)}
      </section> : null}
      {tab === 'Inventario' ? <section className="op-monitor-section"><div className="monitor-section-title"><h2><Package size={20} /> Inventario confirmado</h2><Badge label={`${stock} piezas`} tone="pending" /></div>
        <ul className="op-monitor-inventory">{view.inventory.map(row => <li key={row.product_id}><span className="monitor-product-icon"><Package size={20} /></span><div><strong>{row.name}</strong><small>{row.sku}</small></div><span className="monitor-stock">{row.quantity} <small>piezas</small></span></li>)}</ul>
        {!view.inventory.length ? <p className="monitor-empty">Sin existencias registradas en servidor.</p> : null}{view.inventory.some(row => row.quantity < 0) ? <p className="op-monitor-warning">Hay existencias negativas que requieren revision.</p> : null}
      </section> : null}
      {tab === 'Ventas' ? <section className="op-monitor-section"><div className="monitor-section-title"><h2><ShoppingCart size={20} /> Ventas de hoy</h2><Badge label={`${view.sales.length} operaciones`} tone="pending" /></div>
        {view.incompleteSales ? <p className="op-monitor-warning">Hay ventas cuyo detalle no coincide. No se incluyen en el importe confirmado.</p> : null}
        <ul className="op-monitor-sales">{view.sales.map(sale => <li key={sale.id}><div className="monitor-section-title"><strong>{sale.storeName}</strong><strong>{money(Number(sale.total ?? 0))}</strong></div><div className="monitor-sale-meta"><Badge label={sale.complete ? String(sale.status) : 'Detalle por revisar'} tone={sale.complete ? 'ready' : 'warning'} /><small>{date(sale.sold_at)}</small></div>
          <details><summary>Productos</summary><ul>{sale.detail.map(item => <li key={item.id}>{productNames.get(item.product_id) ?? 'Producto sin nombre'} · {Number(item.quantity)} piezas</li>)}</ul></details>
        </li>)}</ul>{!view.sales.length ? <p className="monitor-empty">Sin ventas registradas hoy en servidor.</p> : null}
      </section> : null}
      {tab === 'Dispositivos' ? <section className="op-monitor-section"><h2><Smartphone size={20} /> Estado del celular</h2>
        {!view.devices.length ? <p className="monitor-empty">Sin reportes de dispositivo. No se puede confirmar lo que sigue guardado en el celular.</p> : null}
        {view.devices.map(row => <div className="op-monitor-device" key={row.device_id}><Badge {...describeDeviceHealth(row, data.snapshotAt, elapsed)} /><span>{row.status.platform} · {row.device_id.slice(0, 8)}</span>
          <dl className="monitor-person-numbers"><div><dt>Pendientes reportados</dt><dd>{row.status.pending + row.status.waiting + row.status.syncing}</dd></div><div><dt>Errores</dt><dd>{row.status.errors}</dd></div></dl><small>Ultimo reporte recibido: {date(row.received_at)}</small></div>)}
      </section> : null}
    </div>
  </>;
}
function Journey({ view }: { view: View }) {
  return <div className="monitor-journey"><span className="monitor-stat-icon blue"><Route size={21} /></span><div><strong>{view.journey ? view.journey.status === 'active' ? 'Jornada abierta' : 'Jornada terminada' : 'Sin jornada registrada'}</strong><small>Inicio: {date(view.journey?.started_at)}</small>
    {view.previousJourney ? <p className="op-monitor-warning">La jornada abierta es de otro dia. No se mezcla su avance con las visitas de hoy.</p> : null}</div></div>;
}
