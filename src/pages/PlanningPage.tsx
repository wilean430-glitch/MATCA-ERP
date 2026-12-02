import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertCircle, AlertTriangle, ArrowRight, BarChart3, Boxes, Check, CheckCircle2, ChevronDown, ClipboardList, Factory, Loader2, Play, Plus, RefreshCw, Route, Search, Truck, X } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { loadPlanningDashboardData, type PlanningDashboardData, type ProductPlanningRow } from '@/features/planning/planningService';
import { createSmartProductionOrderFromPlanning, finishSmartProductionOrder, generateOfficialRouteLoadsFromProposals,
  listSmartProductionOrders, prepareRouteLoadProposals, startSmartProductionOrder, updateRouteLoadProposalPriority,
  updateSmartProductionItemQuantity, type LoadPreparationResult, type OfficialLoadGenerationResult,
  type SmartProductionOrder, type SmartProductionOrderItem } from '@/features/planning/productionPlanningService';
import './PlanningPage.css';

type View = 'production' | 'orders' | 'routes' | 'analysis';
type Confirmation = { title: string; content: ReactNode; label: string; action: () => Promise<void> };
const views = [
  { id: 'production', label: 'Plan de producción', icon: Factory },
  { id: 'orders', label: 'Órdenes', icon: ClipboardList },
  { id: 'routes', label: 'Cargas por ruta', icon: Truck },
  { id: 'analysis', label: 'Análisis', icon: BarChart3 },
] as const;
const number = (value: number) => value.toLocaleString('es-MX', { maximumFractionDigits: 2 });
const statusLabel = (status: string) => ({ pending: 'Pendiente', in_progress: 'En producción', completed: 'Terminada', cancelled: 'Cancelada' }[status] || status);
const normalized = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function PlanningPage() {
  const { profile, user } = useAuth();
  const actor = profile?.display_name || profile?.full_name || user?.email || 'Sistema';
  const [data, setData] = useState<PlanningDashboardData | null>(null);
  const [orders, setOrders] = useState<SmartProductionOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [ordersLoading, setOrdersLoading] = useState(true);
  const [dataError, setDataError] = useState('');
  const [ordersError, setOrdersError] = useState('');
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const mounted = useRef(true);
  const [view, setView] = useState<View>('production');
  const [query, setQuery] = useState('');
  const [onlyNeeded, setOnlyNeeded] = useState(false);
  const [orderFilter, setOrderFilter] = useState('active');
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [unsavedItems, setUnsavedItems] = useState<string[]>([]);
  const [routeId, setRouteId] = useState('all');
  const [preparation, setPreparation] = useState<LoadPreparationResult | null>(null);
  const [official, setOfficial] = useState<OfficialLoadGenerationResult | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);

  async function refreshData() {
    setLoading(true); setDataError('');
    try { const result = await loadPlanningDashboardData(); if (mounted.current) setData(result); }
    catch (error) { if (mounted.current) setDataError(message(error, 'No se pudo calcular el plan.')); }
    finally { if (mounted.current) setLoading(false); }
  }
  async function refreshOrders() {
    setOrdersLoading(true); setOrdersError('');
    try { const result = await listSmartProductionOrders(); if (mounted.current) setOrders(result); }
    catch (error) { if (mounted.current) setOrdersError(message(error, 'No se pudieron consultar las órdenes.')); }
    finally { if (mounted.current) setOrdersLoading(false); }
  }
  useEffect(() => {
    mounted.current = true;
    void refreshData(); void refreshOrders();
    return () => { mounted.current = false; };
  }, []);

  async function runAction(action: () => Promise<void>, success?: string) {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setNotice(null);
    try { await action(); if (mounted.current && success) setNotice({ text: success }); }
    catch (error) { if (mounted.current) setNotice({ text: message(error, 'No se pudo completar la operación. Intenta nuevamente.'), error: true }); }
    finally { busyRef.current = false; if (mounted.current) setBusy(false); }
  }
  function changeView(next: View) { setView(next); setQuery(''); }
  function requestCreateOrder() {
    if (!data) return;
    const planning = data;
    setConfirmation({ title: 'Crear orden de producción', label: 'Crear orden',
      content: <><p>{planning.productionSuggestions.filter(item => item.requiredProduction > 0).length} productos · <strong>{number(planning.totals.requiredProductionUnits)} piezas necesarias</strong></p><p>Responsable: {actor}. La orden quedará pendiente; todavía no se agregará producto al inventario.</p></>,
      action: async () => {
        await createSmartProductionOrderFromPlanning({ planning, actor, responsible: actor, observations: 'Orden generada desde Planeación.' });
        setPreparation(null); setOfficial(null); await refreshOrders();
        setSelectedOrderId(null); setOrderFilter('pending'); changeView('orders');
        setNotice({ text: 'Orden creada. Revisa las cantidades antes de iniciar la producción.' });
      } });
  }
  const products = (data?.productionSuggestions ?? []).filter(item => (!onlyNeeded || item.requiredProduction > 0) && normalized(item.productName).includes(normalized(query)));
  const filteredOrders = orders.filter(order => (orderFilter === 'all' || orderFilter === 'active' && ['pending', 'in_progress'].includes(order.status) || order.status === orderFilter)
    && normalized(`${order.orderNumber} ${order.responsible} ${order.items.map(item => item.productName).join(' ')}`).includes(normalized(query)));
  const selected = filteredOrders.find(order => order.id === selectedOrderId) ?? filteredOrders[0];
  useEffect(() => { setPreparation(null); setOfficial(null); setUnsavedItems([]); }, [selected?.id]);
  const routes = [...new Map((data?.routeLoadSuggestions ?? []).map(item => [item.routeId, item.routeName])).entries()];
  const activeOrders = orders.filter(order => ['pending', 'in_progress'].includes(order.status));

  return <div className="page planning-workspace" aria-busy={busy}>
    <header className="planning-header">
      <div><div className="planning-eyebrow"><Factory size={15} /> OPERACIÓN</div><h1>Planeación</h1>
        <p className="planning-subtitle">Producción y abastecimiento de rutas</p></div>
      <div className="planning-header-tools">
        {data && <span className="planning-updated">Actualizado {time(data.generatedAt)}<small>{data.source === 'indexeddb' ? 'Datos guardados en este equipo' : data.source === 'mixed' ? 'Datos en línea y locales' : 'Datos en línea'}</small></span>}
        <button type="button" className="planning-icon-button" aria-label="Actualizar planeación" title="Actualizar planeación" disabled={busy || loading || ordersLoading}
          onClick={() => { void refreshData(); void refreshOrders(); }}><RefreshCw size={18} className={loading ? 'planning-spin' : ''} /></button>
      </div>
    </header>

    <div className="planning-metrics">
      <Metric icon={<Boxes size={18} />} label="Piezas por producir" value={data ? number(data.totals.requiredProductionUnits) : '—'} tone="green" />
      <Metric icon={<ClipboardList size={18} />} label="Órdenes activas" value={ordersLoading || ordersError ? '—' : number(activeOrders.length)} tone="blue" />
      <Metric icon={<Route size={18} />} label="Rutas con sugerencia" value={data ? number(routes.length) : '—'} tone="neutral" />
      <Metric icon={<AlertTriangle size={18} />} label="Alertas críticas" value={data ? number(data.totals.criticalAlerts) : '—'} tone="amber" />
    </div>

    <div className="planning-tabs" role="tablist" aria-label="Vistas de planeación">
      {views.map(({ id, label, icon: Icon }) => <button type="button" key={id} role="tab" id={`planning-tab-${id}`} aria-selected={view === id} aria-controls={`planning-panel-${id}`}
        tabIndex={view === id ? 0 : -1} onClick={() => changeView(id)} onKeyDown={event => {
          const index = views.findIndex(tab => tab.id === id);
          const next = event.key === 'ArrowRight' ? (index + 1) % views.length : event.key === 'ArrowLeft' ? (index + views.length - 1) % views.length : event.key === 'Home' ? 0 : event.key === 'End' ? views.length - 1 : null;
          if (next !== null) { event.preventDefault(); changeView(views[next].id); document.getElementById(`planning-tab-${views[next].id}`)?.focus(); }
        }}><Icon size={17} /><span>{label}</span>{id === 'orders' && activeOrders.length > 0 && <span className="planning-count">{activeOrders.length}</span>}</button>)}
    </div>

    {notice && <div className={`planning-notice ${notice.error ? 'is-error' : ''}`} role={notice.error ? 'alert' : 'status'}>
      {notice.error ? <AlertCircle size={19} /> : <CheckCircle2 size={19} />}<span>{notice.text}</span>
      <button type="button" className="planning-icon-button" aria-label="Cerrar aviso" title="Cerrar aviso" onClick={() => setNotice(null)}><X size={16} /></button></div>}
    {busy && <div className="planning-working" role="status"><Loader2 size={16} className="planning-spin" /> Guardando cambios…</div>}
    {dataError && <ErrorState text={dataError} onRetry={() => void refreshData()} disabled={loading} />}
    {ordersError && <ErrorState text={ordersError} onRetry={() => void refreshOrders()} disabled={ordersLoading} />}

    <main id={`planning-panel-${view}`} role="tabpanel" aria-labelledby={`planning-tab-${view}`} className="planning-panel">
      {view === 'production' && <>
        <div className="planning-section-heading"><div><h2>Qué producir</h2><p>{data ? `${data.totals.productsWithDemand} productos con demanda · Historial de ${data.historyDays} días` : 'Consultando demanda e inventario'}</p></div>
          <button type="button" className="planning-button primary" disabled={!data || loading || busy || !!dataError || !data.totals.requiredProductionUnits} onClick={requestCreateOrder}><Plus size={17} />Crear orden</button></div>
        {activeOrders.length > 0 && <button type="button" className="planning-context-link" onClick={() => changeView('orders')}><ClipboardList size={17} /><span>{activeOrders.length} {activeOrders.length === 1 ? 'orden en curso o pendiente' : 'órdenes en curso o pendientes'}</span><ArrowRight size={17} /></button>}
        <div className="planning-toolbar"><SearchField value={query} onChange={setQuery} label="Buscar producto" /><label className="planning-checkbox"><input type="checkbox" checked={onlyNeeded} onChange={event => setOnlyNeeded(event.target.checked)} />Solo faltantes</label></div>
        {loading && !data ? <EmptyState loading text="Calculando el plan de producción…" /> : data && <>
          <Table headings={['Producto', 'En almacén', 'Demanda prevista', 'Por producir', 'Detalle']}>
            {products.map(item => <tr key={item.productId}><Cell label="Producto"><strong>{item.productName}</strong><span className="planning-cell-note">{trend(item)}</span></Cell>
              <Cell label="En almacén">{number(item.currentStock)}</Cell><Cell label="Demanda prevista">{number(item.suggestedProduction)}</Cell>
              <Cell label="Por producir"><span className={`planning-quantity ${item.requiredProduction > 0 ? 'needs-stock' : ''}`}>{number(item.requiredProduction)}</span><span className="planning-cell-note">{item.requiredProduction > 0 ? 'piezas' : 'Cubierto'}</span></Cell>
              <Cell label="Detalle"><details className="planning-detail"><summary>Ver cálculo<ChevronDown size={14} /></summary><p>{item.explanation}</p><dl><dt>Promedio ponderado</dt><dd>{number(item.weightedAverage)}</dd><dt>Promedio histórico</dt><dd>{number(item.historicalAverage)}</dd><dt>Excedente previsto</dt><dd>{number(item.projectedSurplus)}</dd><dt>Confianza</dt><dd>{item.confidence} · {item.confidenceWeeks} semanas</dd></dl></details></Cell></tr>)}
          </Table>{products.length === 0 && <EmptyState text={query || onlyNeeded ? 'No hay productos que coincidan con estos filtros.' : 'Sin demanda suficiente para calcular producción.'} />}
          <div className="planning-table-footer"><span>{products.length} productos</span><span>Cantidades en piezas</span></div>
        </>}
      </>}

      {view === 'orders' && <>
        <div className="planning-section-heading"><div><h2>Órdenes de producción</h2><p>{orders.length} órdenes registradas</p></div><button type="button" className="planning-button" onClick={() => changeView('production')}><Plus size={17} />Nueva orden</button></div>
        <div className="planning-toolbar"><SearchField value={query} onChange={setQuery} label="Buscar orden o responsable" /><label className="planning-select-label">Estado<select value={orderFilter} onChange={event => setOrderFilter(event.target.value)}><option value="active">Activas</option><option value="pending">Pendientes</option><option value="in_progress">En producción</option><option value="completed">Terminadas</option><option value="cancelled">Canceladas</option><option value="all">Todas</option></select></label></div>
        {ordersLoading ? <EmptyState loading text="Consultando órdenes…" /> : !filteredOrders.length ? <EmptyState text={ordersError ? 'Las órdenes aún no están disponibles.' : 'No hay órdenes en esta vista.'} /> : <div className="planning-order-layout">
          <nav className="planning-order-list" aria-label="Órdenes de producción">{filteredOrders.map(order => <button type="button" key={order.id} aria-current={selected?.id === order.id ? 'true' : undefined} onClick={() => { setSelectedOrderId(order.id); setPreparation(null); setOfficial(null); }}><span className="planning-order-number">{order.orderNumber}<Badge status={order.status} /></span><span>{order.responsible}</span><span className="planning-order-meta">{date(order.createdAt)} · {order.items.length} productos</span></button>)}</nav>
          {selected && <section className="planning-order-detail" aria-label={`Detalle ${selected.orderNumber}`}>
            <div className="planning-section-heading"><div><h3>{selected.orderNumber}</h3><p>{selected.responsible} · {date(selected.createdAt)}</p></div><Badge status={selected.status} /></div>
            <ol className="planning-progress" aria-label="Estado de producción">{['Pendiente', 'En producción', 'Terminada'].map((label, index) => <li key={label} className={index <= (selected.status === 'completed' ? 2 : selected.status === 'in_progress' ? 1 : selected.status === 'cancelled' ? -1 : 0) ? 'is-current' : ''}><span>{index + 1}</span>{label}</li>)}</ol>
            <div className="planning-order-actions">
              {selected.status === 'pending' && <button type="button" className="planning-button primary" disabled={busy || unsavedItems.length > 0} onClick={() => void runAction(async () => { await startSmartProductionOrder(selected.id, actor); await refreshOrders(); }, 'Producción iniciada.')}><Play size={16} />Iniciar producción</button>}
              {selected.status === 'in_progress' && <button type="button" className="planning-button primary" disabled={busy} onClick={() => setConfirmation({ title: 'Finalizar producción', label: 'Finalizar y agregar al inventario', content: <p>Se agregarán <strong>{number(selected.items.reduce((sum, item) => sum + item.producedQuantity, 0))} piezas</strong> de la orden {selected.orderNumber} al inventario de almacén.</p>, action: async () => { await finishSmartProductionOrder(selected.id, actor); await refreshOrders(); await refreshData(); setNotice({ text: 'Producción terminada. Inventario actualizado.' }); } })}><Check size={17} />Finalizar producción</button>}
              {selected.status === 'completed' && <button type="button" className="planning-button" disabled={busy || !data || loading || !!dataError} onClick={() => void runAction(async () => { const result = await prepareRouteLoadProposals({ orderId: selected.id, planning: data! }); setPreparation(result); setOfficial(null); setNotice({ text: result.message, error: !result.allowed }); await refreshOrders(); })}><Truck size={17} />{selected.loadProposals.length ? 'Revisar cargas' : 'Preparar cargas'}</button>}
              {selected.status === 'completed' && selected.loadProposals.some(proposal => !proposal.officialLoadId) && <button type="button" className="planning-button primary" disabled={busy || !data || loading || !!dataError} onClick={() => setConfirmation({ title: 'Generar cargas oficiales', label: 'Confirmar cargas', content: <p>Se crearán cargas para las rutas de esta orden, con la prioridad y el inventario disponible. Las propuestas con faltantes pueden quedar parciales.</p>, action: async () => { const result = await generateOfficialRouteLoadsFromProposals({ orderId: selected.id, planning: data!, actor }); setOfficial(result); await refreshOrders(); setNotice({ text: 'Cargas procesadas. Revisa la distribución y los faltantes.' }); } })}><CheckCircle2 size={17} />Generar cargas oficiales</button>}
            </div>
            {selected.status === 'pending' && unsavedItems.length > 0 && <p className="planning-cell-note" role="status">Hay cantidades sin guardar.</p>}
            <Table headings={['Producto', 'Sugerido', 'Cantidad a producir', 'Inventario']}>
              {selected.items.map(item => <tr key={item.id}><Cell label="Producto"><strong>{item.productName}</strong><span className="planning-cell-note">{item.productSku}</span></Cell><Cell label="Sugerido">{number(item.suggestedQuantity)}</Cell><Cell label="Cantidad a producir">{selected.status === 'pending' ? <QuantityInput key={`${selected.id}:${item.id}:${item.producedQuantity}`} item={item} disabled={busy}
                onDirty={dirty => setUnsavedItems(current => dirty ? [...new Set([...current, item.id])] : current.filter(id => id !== item.id))}
                onSave={value => runAction(async () => { await updateSmartProductionItemQuantity({ orderId: selected.id, itemId: item.id, producedQuantity: value }); setUnsavedItems(current => current.filter(id => id !== item.id)); await refreshOrders(); }, 'Cantidad guardada.')} /> : number(item.producedQuantity)}</Cell><Cell label="Inventario">{item.inventoryAppliedAt ? <span className="planning-applied"><Check size={14} />Aplicado</span> : 'Sin aplicar'}</Cell></tr>)}
            </Table>
            {selected.observations && <details className="planning-notes"><summary>Observaciones</summary><p>{selected.observations}</p><p>Inicio: {time(selected.startedAt)} · Finalización: {time(selected.finishedAt)}</p></details>}
            {!!preparation?.missingItems.length && <section className="planning-shortages"><h4>Producto faltante para las cargas</h4>{preparation.missingItems.map(item => <div key={item.productId}><span>{item.productName}</span><strong>Faltan {number(item.missingQuantity)} pzas</strong><small>Disponible: {number(item.availableQuantity)} · Solicitado: {number(item.requiredQuantity)}</small></div>)}</section>}
            {!!selected.loadProposals.length && <section className="planning-proposals"><h4>Distribución por ruta</h4>{selected.loadProposals.map(proposal => <details key={proposal.id} className="planning-proposal"><summary><Route size={17} /><strong>{proposal.routeName}</strong><span>{proposal.officialLoadId ? 'Carga generada' : proposal.status === 'blocked' ? 'Con faltantes' : 'Propuesta'}</span><ChevronDown size={16} /></summary><label className="planning-select-label">Prioridad<select aria-label={`Prioridad de ${proposal.routeName}`} disabled={busy || !!proposal.officialLoadId} value={proposal.priority} onChange={event => { const priority = event.target.value as typeof proposal.priority; void runAction(async () => { await updateRouteLoadProposalPriority({ proposalId: proposal.id, priority }); await refreshOrders(); }, 'Prioridad guardada.'); }}><option value="HIGH">Alta</option><option value="MEDIUM">Media</option><option value="LOW">Baja</option></select></label><Table headings={['Producto', 'Solicitado', 'Asignado', 'Faltante']}>{proposal.items.map(item => <tr key={item.id}><Cell label="Producto">{item.productName}</Cell><Cell label="Solicitado">{number(item.suggestedQuantity)}</Cell><Cell label="Asignado">{number(item.assignedQuantity)}</Cell><Cell label="Faltante">{number(item.pendingQuantity)}</Cell></tr>)}</Table></details>)}</section>}
            {official && <LoadSummary result={official} />}
          </section>}
        </div>}
      </>}

      {view === 'routes' && <>
        <div className="planning-section-heading"><div><h2>Carga recomendada</h2><p>{routes.length} rutas · Cantidades por producto</p></div></div>
        <div className="planning-toolbar"><SearchField value={query} onChange={setQuery} label="Buscar producto o ruta" /><label className="planning-select-label">Ruta<select value={routeId} onChange={event => setRouteId(event.target.value)}><option value="all">Todas las rutas</option>{routes.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label></div>
        {loading && !data ? <EmptyState loading text="Consultando rutas…" /> : <>{routes.filter(([id, name]) => (routeId === 'all' || routeId === id) && (normalized(name).includes(normalized(query)) || data?.routeLoadSuggestions.some(item => item.routeId === id && normalized(item.productName).includes(normalized(query))))).map(([id, name]) => <section className="planning-route-band" key={id}><h3><Route size={18} />{name}</h3><Table headings={['Producto', 'Carga sugerida', 'Devolución promedio', 'Detalle']}>
          {data?.routeLoadSuggestions.filter(item => item.routeId === id && normalized(`${name} ${item.productName}`).includes(normalized(query))).map(item => <tr key={item.productId}><Cell label="Producto"><strong>{item.productName}</strong><span className="planning-cell-note">{trend(item)}</span></Cell><Cell label="Carga sugerida"><strong className="planning-quantity">{number(item.suggestedLoad)}</strong></Cell><Cell label="Devolución promedio">{number(item.averageReturned)}</Cell><Cell label="Detalle"><details className="planning-detail"><summary>Ver recomendación<ChevronDown size={14} /></summary><p><strong>{item.recommendation}</strong></p><p>{item.explanation}</p><dl><dt>Promedio ponderado</dt><dd>{number(item.weightedAverage)}</dd><dt>Riesgos de faltante</dt><dd>{item.stockoutRiskCount}</dd><dt>Ajuste por tiendas</dt><dd>{number(item.storeGrowthAdjustment)}</dd><dt>Confianza</dt><dd>{item.confidence}</dd></dl></details></Cell></tr>)}</Table></section>)}
          {!data?.routeLoadSuggestions.some(item => (routeId === 'all' || routeId === item.routeId) && normalized(`${item.routeName} ${item.productName}`).includes(normalized(query))) && <EmptyState text="No hay sugerencias de carga para esta selección." />}</>}
      </>}

      {view === 'analysis' && <>
        <div className="planning-section-heading"><div><h2>Demanda y alertas</h2><p>{data ? `${date(data.historyStartDate)} al ${date(data.historyEndDate)}` : 'Historial de operación'}</p></div></div>
        {!data ? <EmptyState loading={loading} text={loading ? 'Consultando análisis…' : 'Análisis no disponible.'} /> : <>
          <section className="planning-analysis-band"><h3>Alertas <span className="planning-count">{data.alerts.length}</span></h3>{data.alerts.map((alert, index) => <article key={index} className={`planning-alert ${alert.severity}`}><AlertTriangle size={18} /><div><strong>{alert.title}</strong><p>{alert.message}</p></div></article>)}{!data.alerts.length && <EmptyState text="No se detectaron alertas con el historial disponible." />}</section>
          <section className="planning-analysis-band"><h3>Consumo por ruta</h3>{data.routeConsumption.map(route => <details key={route.routeId} className="planning-proposal"><summary><Route size={17} /><strong>{route.routeName}</strong><span>{route.products.length} productos</span><ChevronDown size={16} /></summary><Table headings={['Producto', 'Promedio semanal', 'Consumo total']}>{route.products.map(product => <tr key={product.productId}><Cell label="Producto">{product.productName}</Cell><Cell label="Promedio semanal">{number(product.averageWeeklyConsumption)}</Cell><Cell label="Consumo total">{number(product.totalConsumption)}</Cell></tr>)}</Table></details>)}{!data.routeConsumption.length && <EmptyState text="Sin consumo por ruta en este periodo." />}</section>
          <section className="planning-analysis-band"><h3>Consumo por tienda</h3><SearchField value={query} onChange={setQuery} label="Buscar tienda o ruta" /><Table headings={['Tienda', 'Ruta', 'Consumo total', 'Tendencia', 'Productos principales']}>{data.storeConsumption.filter(store => normalized(`${store.storeName} ${store.routeName}`).includes(normalized(query))).map(store => <tr key={store.storeId}><Cell label="Tienda"><strong>{store.storeName}</strong><span className="planning-cell-note">Confianza {store.confidence.toLowerCase()}</span></Cell><Cell label="Ruta">{store.routeName}</Cell><Cell label="Consumo total">{number(store.totalConsumption)}</Cell><Cell label="Tendencia">{store.isNewStore ? 'Tienda nueva' : trend(store)}</Cell><Cell label="Productos principales">{store.products.slice(0, 4).map(product => `${product.productName}: ${number(product.totalConsumption)}`).join(' · ')}</Cell></tr>)}</Table>{!data.storeConsumption.filter(store => normalized(`${store.storeName} ${store.routeName}`).includes(normalized(query))).length && <EmptyState text="No hay tiendas que coincidan con la selección." />}</section>
          <details className="planning-notes"><summary>Datos y limitaciones del cálculo</summary><p>Historial: {data.historyDays} días. Producción sugerida: {number(data.totals.suggestedProductionUnits)} piezas. Productos con excedente: {data.totals.surplusAlerts}.</p><ul>{data.limitations.map(item => <li key={item}>{item}</li>)}</ul></details>
        </>}
      </>}
    </main>
    {confirmation && <ConfirmDialog confirmation={confirmation} onClose={() => setConfirmation(null)} onConfirm={() => { const action = confirmation.action; setConfirmation(null); void runAction(action); }} />}
  </div>;
}

function Metric({ icon, label, value, tone }: { icon: ReactNode; label: string; value: string; tone: string }) {
  return <div className={`planning-metric ${tone}`}><div>{icon}<span>{label}</span></div><strong>{value}</strong></div>;
}
function SearchField({ value, onChange, label }: { value: string; onChange: (value: string) => void; label: string }) {
  return <label className="planning-search"><Search size={17} /><input type="search" aria-label={label} placeholder={label} value={value} onChange={event => onChange(event.target.value)} /></label>;
}
function Table({ headings, children }: { headings: string[]; children: ReactNode }) {
  return <div className="planning-table-wrap"><table className="planning-table"><thead><tr>{headings.map(heading => <th key={heading} scope="col">{heading}</th>)}</tr></thead><tbody>{children}</tbody></table></div>;
}
function Cell({ label, children }: { label: string; children: ReactNode }) { return <td data-label={label}>{children}</td>; }
function Badge({ status }: { status: string }) { return <span className={`planning-badge ${status}`}>{statusLabel(status)}</span>; }
function EmptyState({ text, loading }: { text: string; loading?: boolean }) {
  return <div className="planning-empty" role="status">{loading ? <Loader2 size={22} className="planning-spin" /> : <ClipboardList size={24} />}<p>{text}</p></div>;
}
function ErrorState({ text, onRetry, disabled }: { text: string; onRetry: () => void; disabled: boolean }) {
  return <div role="alert" className="planning-notice is-error"><AlertCircle size={18} /><span>{text}</span><button type="button" className="planning-button" disabled={disabled} onClick={onRetry}><RefreshCw size={15} />Reintentar</button></div>;
}
function QuantityInput({ item, disabled, onSave, onDirty }: { item: SmartProductionOrderItem; disabled: boolean; onSave: (value: number) => Promise<void>; onDirty: (dirty: boolean) => void }) {
  const [value, setValue] = useState(String(item.producedQuantity));
  const valid = value.trim() !== '' && Number.isSafeInteger(Number(value)) && Number(value) >= 0;
  return <div className="planning-quantity-input"><input type="number" aria-label={`Cantidad de ${item.productName}`} min="0" step="1" value={value} disabled={disabled} aria-invalid={!valid} onChange={event => { setValue(event.target.value); onDirty(event.target.value.trim() === '' || Number(event.target.value) !== item.producedQuantity); }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} onBlur={() => { if (valid && Number(value) !== item.producedQuantity) void onSave(Number(value)); }} />{!valid && <small>Ingresa piezas enteras, desde 0.</small>}</div>;
}
function ConfirmDialog({ confirmation, onClose, onConfirm }: { confirmation: Confirmation; onClose: () => void; onConfirm: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { const node = dialog.current; node?.showModal(); return () => node?.close(); }, []);
  return <dialog ref={dialog} className="planning-confirm" aria-labelledby="planning-confirm-title" onCancel={onClose}>
    <div className="planning-section-heading"><h2 id="planning-confirm-title">{confirmation.title}</h2><button type="button" className="planning-icon-button" aria-label="Cerrar confirmación" title="Cerrar confirmación" onClick={onClose}><X size={18} /></button></div>
    <div className="planning-confirm-content">{confirmation.content}</div><footer><button type="button" className="planning-button" autoFocus onClick={onClose}>Cancelar</button><button type="button" className="planning-button primary" onClick={onConfirm}><Check size={16} />{confirmation.label}</button></footer>
  </dialog>;
}
function LoadSummary({ result }: { result: OfficialLoadGenerationResult }) {
  return <section className="planning-load-summary"><h4>Resultado de la distribución</h4>{result.routeSummary.map(route => <div className="planning-distribution" key={route.routeId}><strong>{route.routeName}</strong><Badge status={route.status === 'complete' ? 'completed' : 'pending'} /><span>{route.status === 'without_seller' ? 'Sin vendedor asignado' : route.status === 'partial' ? 'Carga parcial' : 'Carga completa'} · Asignado: {number(route.assigned)} · Faltante: {number(route.pending)}</span></div>)}<details className="planning-notes"><summary>Balance de inventario por producto</summary><Table headings={['Producto', 'Disponible', 'Reservado', 'Solicitado', 'Asignado', 'Faltante', 'Restante']}>{result.inventorySummary.map(item => <tr key={item.productId}><Cell label="Producto">{item.productName}</Cell><Cell label="Disponible">{number(item.available)}</Cell><Cell label="Reservado">{number(item.reservedBefore)}</Cell><Cell label="Solicitado">{number(item.requested)}</Cell><Cell label="Asignado">{number(item.assigned)}</Cell><Cell label="Faltante">{number(item.pending)}</Cell><Cell label="Restante">{number(item.remaining)}</Cell></tr>)}</Table><p>Generado por {result.generatedBy} · {time(result.generatedAt)}</p></details></section>;
}
function message(error: unknown, fallback: string) { return error instanceof Error ? error.message : fallback; }
function trend(item: Pick<ProductPlanningRow, 'trend' | 'trendPercent'>) { return `${item.trend === 'GROWING' ? 'En aumento' : item.trend === 'DECLINING' ? 'A la baja' : 'Estable'} · ${item.trendPercent > 0 ? '+' : ''}${number(item.trendPercent)}%`; }
function date(value?: string | null) { return value && Number.isFinite(new Date(value).getTime()) ? new Date(value).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Sin fecha'; }
function time(value?: string | null) { return value && Number.isFinite(new Date(value).getTime()) ? new Date(value).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'Sin registrar'; }
