import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { AlertTriangle, Boxes, Factory, Route, Store, TrendingDown, TrendingUp } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import {
  loadPlanningDashboardData,
  type PlanningDashboardData,
  type PlanningAlert,
  type ProductPlanningRow,
  type RouteLoadSuggestionRow,
} from '@/features/planning/planningService';
import {
  createSmartProductionOrderFromPlanning,
  finishSmartProductionOrder,
  generateOfficialRouteLoadsFromProposals,
  listSmartProductionOrders,
  prepareRouteLoadProposals,
  startSmartProductionOrder,
  updateRouteLoadProposalPriority,
  updateSmartProductionItemQuantity,
  type LoadPreparationResult,
  type OfficialLoadGenerationResult,
  type RoutePriority,
  type SmartProductionOrder,
  type SmartProductionOrderItem,
} from '@/features/planning/productionPlanningService';

const cardStyle = {
  background: '#ffffff',
  border: '1px solid #e2e8f0',
  borderRadius: '14px',
  padding: '18px',
} satisfies CSSProperties;

const gridStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
  gap: '14px',
} satisfies CSSProperties;

const tableWrapStyle = {
  overflowX: 'auto',
} satisfies CSSProperties;

const tableStyle = {
  width: '100%',
  borderCollapse: 'collapse',
  minWidth: '980px',
} satisfies CSSProperties;

const thStyle = {
  padding: '10px',
  color: '#475569',
  fontSize: '12px',
  textAlign: 'left',
  textTransform: 'uppercase',
  borderBottom: '1px solid #e2e8f0',
} satisfies CSSProperties;

const tdStyle = {
  padding: '11px 10px',
  borderBottom: '1px solid #edf2f7',
  verticalAlign: 'top',
} satisfies CSSProperties;

export function PlanningPage() {
  const { profile, user } = useAuth();
  const [data, setData] = useState<PlanningDashboardData | null>(null);
  const [orders, setOrders] = useState<SmartProductionOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [ordersLoading, setOrdersLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionMessage, setActionMessage] = useState('');
  const [loadPreparationResult, setLoadPreparationResult] = useState<LoadPreparationResult | null>(null);
  const [officialLoadResult, setOfficialLoadResult] = useState<OfficialLoadGenerationResult | null>(null);
  const actor = profile?.display_name || profile?.full_name || user?.email || 'Sistema';

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      setError('');
      try {
        const result = await loadPlanningDashboardData();
        if (!cancelled) setData(result);
      } catch (currentError) {
        if (!cancelled) {
          setError(currentError instanceof Error ? currentError.message : 'No fue posible calcular la planeacion.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void load();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    void refreshOrders();
  }, []);

  const topProduction = useMemo(() => data?.productionSuggestions.slice(0, 12) ?? [], [data]);
  const criticalProducts = useMemo(
    () => data?.productionSuggestions.filter((item) => item.requiredProduction > 0).slice(0, 8) ?? [],
    [data],
  );
  const surplusProducts = useMemo(
    () => data?.productionSuggestions.filter((item) => item.projectedSurplus > 0).sort((left, right) => right.projectedSurplus - left.projectedSurplus).slice(0, 8) ?? [],
    [data],
  );
  const pendingOrders = useMemo(() => orders.filter((order) => order.status === 'pending'), [orders]);
  const inProgressOrders = useMemo(() => orders.filter((order) => order.status === 'in_progress'), [orders]);
  const completedOrders = useMemo(() => orders.filter((order) => order.status === 'completed'), [orders]);

  async function refreshOrders() {
    setOrdersLoading(true);
    try {
      setOrders(await listSmartProductionOrders());
    } finally {
      setOrdersLoading(false);
    }
  }

  async function handleGenerateProductionOrder() {
    if (!data) return;
    setActionMessage('');
    setLoadPreparationResult(null);
    setOfficialLoadResult(null);
    try {
      await createSmartProductionOrderFromPlanning({
        planning: data,
        actor,
        responsible: actor,
        observations: 'Orden generada automaticamente desde Planeacion.',
      });
      setActionMessage('Orden de produccion generada correctamente.');
      await refreshOrders();
    } catch (currentError) {
      setActionMessage(currentError instanceof Error ? currentError.message : 'No fue posible generar la orden.');
    }
  }

  async function handleUpdateQuantity(orderId: string, item: SmartProductionOrderItem, value: string) {
    const quantity = Number(value);
    if (!Number.isFinite(quantity)) return;
    await updateSmartProductionItemQuantity({
      orderId,
      itemId: item.id,
      producedQuantity: quantity,
    });
    await refreshOrders();
  }

  async function handleStartOrder(orderId: string) {
    setActionMessage('');
    await startSmartProductionOrder(orderId, actor);
    setActionMessage('Orden marcada como En Produccion.');
    await refreshOrders();
  }

  async function handleFinishOrder(orderId: string) {
    setActionMessage('');
    await finishSmartProductionOrder(orderId, actor);
    setActionMessage('Orden terminada. Inventario maestro actualizado con movimientos de produccion.');
    await refreshOrders();
  }

  async function handlePrepareLoad(orderId: string) {
    if (!data) return;
    setActionMessage('');
    const result = await prepareRouteLoadProposals({ orderId, planning: data });
    setLoadPreparationResult(result);
    setOfficialLoadResult(null);
    setActionMessage(result.message);
    await refreshOrders();
  }

  async function handlePriorityChange(proposalId: string, priority: RoutePriority) {
    await updateRouteLoadProposalPriority({ proposalId, priority });
    await refreshOrders();
  }

  async function handleGenerateOfficialLoads(orderId: string) {
    if (!data) return;
    setActionMessage('');
    const result = await generateOfficialRouteLoadsFromProposals({
      orderId,
      planning: data,
      actor,
    });
    setOfficialLoadResult(result);
    const complete = result.routeSummary.filter((route) => route.status === 'complete').length;
    const partial = result.routeSummary.filter((route) => route.status === 'partial').length;
    const withoutSeller = result.routeSummary.filter((route) => route.status === 'without_seller').length;
    setActionMessage(`Cargas oficiales generadas. Rutas completas: ${complete}. Parciales: ${partial}. Sin vendedor asignado: ${withoutSeller}.`);
    await refreshOrders();
  }

  return (
    <div className="page" style={{ maxWidth: '1280px' }}>
      <header className="products-page-hero">
        <div>
          <p className="section-kicker">Inteligencia operativa</p>
          <h1 style={{ margin: 0 }}>Planeacion</h1>
          <p className="page-description">
            Recomendaciones calculadas con ventas, cambios, cargas, visitas, rutas, tiendas e inventario existentes.
          </p>
        </div>
        {data ? (
          <div style={{ color: '#64748b', fontSize: '13px', textAlign: 'right' }}>
            <strong>Fuente:</strong> {formatSource(data.source)}
            <br />
            <strong>Historial:</strong> {data.historyDays} dias
          </div>
        ) : null}
      </header>

      {loading ? <section style={cardStyle}>Calculando recomendaciones...</section> : null}
      {error ? <section style={{ ...cardStyle, borderColor: '#fecaca', color: '#991b1b' }}>{error}</section> : null}

      {data ? (
        <main style={{ display: 'grid', gap: '18px', marginTop: '18px' }}>
          <section style={gridStyle}>
            <MetricCard icon={<Factory size={20} />} label="Produccion sugerida" value={`${data.totals.suggestedProductionUnits} pzas`} />
            <MetricCard icon={<Boxes size={20} />} label="Produccion necesaria" value={`${data.totals.requiredProductionUnits} pzas`} />
            <MetricCard icon={<AlertTriangle size={20} />} label="Alertas criticas" value={String(data.totals.criticalAlerts)} />
            <MetricCard icon={<TrendingDown size={20} />} label="Excedentes detectados" value={String(data.totals.surplusAlerts)} />
          </section>

          <section style={cardStyle}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
              <SectionTitle icon={<Factory size={18} />} title="Orden de Produccion y Carga Automatica" />
              <button type="button" className="button-primary" onClick={handleGenerateProductionOrder}>
                Generar Orden de Produccion
              </button>
            </div>
            <p style={{ marginTop: 0, color: '#64748b' }}>
              Convierte la recomendacion vigente en una orden editable. Al terminar, prepara cargas sugeridas por ruta sin asignarlas al vendedor.
            </p>
            {actionMessage ? <div style={{ padding: '10px 12px', borderRadius: '10px', background: '#eff6ff', color: '#1d4ed8', marginBottom: '12px' }}>{actionMessage}</div> : null}
            {loadPreparationResult?.missingItems.length ? (
              <div style={{ padding: '12px', borderRadius: '12px', background: '#fef2f2', color: '#991b1b', marginBottom: '12px' }}>
                <strong>Inventario insuficiente para preparar carga</strong>
                {loadPreparationResult.missingItems.map((item) => (
                  <p key={item.productId} style={{ margin: '6px 0 0' }}>
                    {item.productName}: requerido {item.requiredQuantity}, disponible {item.availableQuantity}, falta producir {item.missingQuantity}.
                  </p>
                ))}
              </div>
            ) : null}
            {officialLoadResult ? <OfficialLoadSummary result={officialLoadResult} /> : null}
            {ordersLoading ? <EmptyState text="Cargando ordenes..." /> : null}
            {!ordersLoading && orders.length === 0 ? <EmptyState text="Todavia no hay ordenes generadas desde Planeacion." /> : null}
            <ProductionOrderGroup
              title="Pendientes"
              orders={pendingOrders}
              onQuantityChange={handleUpdateQuantity}
              onStart={handleStartOrder}
              onFinish={handleFinishOrder}
              onPrepareLoad={handlePrepareLoad}
              onPriorityChange={handlePriorityChange}
              onGenerateOfficialLoads={handleGenerateOfficialLoads}
            />
            <ProductionOrderGroup
              title="En produccion"
              orders={inProgressOrders}
              onQuantityChange={handleUpdateQuantity}
              onStart={handleStartOrder}
              onFinish={handleFinishOrder}
              onPrepareLoad={handlePrepareLoad}
              onPriorityChange={handlePriorityChange}
              onGenerateOfficialLoads={handleGenerateOfficialLoads}
            />
            <ProductionOrderGroup
              title="Terminadas"
              orders={completedOrders}
              onQuantityChange={handleUpdateQuantity}
              onStart={handleStartOrder}
              onFinish={handleFinishOrder}
              onPrepareLoad={handlePrepareLoad}
              onPriorityChange={handlePriorityChange}
              onGenerateOfficialLoads={handleGenerateOfficialLoads}
            />
          </section>

          <section style={cardStyle}>
            <SectionTitle icon={<Factory size={18} />} title="Produccion sugerida para manana" />
            <ResponsiveTable>
              <thead>
                <tr>
                  <th style={thStyle}>Producto</th>
                  <th style={thStyle}>Existencia</th>
                  <th style={thStyle}>Prom. ponderado</th>
                  <th style={thStyle}>Produccion sugerida</th>
                  <th style={thStyle}>Necesario</th>
                  <th style={thStyle}>Tendencia</th>
                  <th style={thStyle}>Confianza</th>
                  <th style={thStyle}>Sobrante</th>
                  <th style={thStyle}>Motivo</th>
                </tr>
              </thead>
              <tbody>
                {topProduction.map((item) => (
                  <ProductionRow key={item.productId} item={item} />
                ))}
              </tbody>
            </ResponsiveTable>
            {topProduction.length === 0 ? <EmptyState text="No hay historial suficiente para sugerir produccion." /> : null}
          </section>

          <section style={cardStyle}>
            <SectionTitle icon={<Route size={18} />} title="Carga sugerida por ruta" />
            <ResponsiveTable>
              <thead>
                <tr>
                  <th style={thStyle}>Ruta</th>
                  <th style={thStyle}>Producto</th>
                  <th style={thStyle}>Prom. ponderado</th>
                  <th style={thStyle}>Carga sugerida</th>
                  <th style={thStyle}>Tendencia</th>
                  <th style={thStyle}>Confianza</th>
                  <th style={thStyle}>Riesgo</th>
                  <th style={thStyle}>Ajuste tiendas</th>
                  <th style={thStyle}>Excedente prom.</th>
                  <th style={thStyle}>Recomendacion</th>
                </tr>
              </thead>
              <tbody>
                {data.routeLoadSuggestions.slice(0, 40).map((item) => (
                  <RouteLoadRow key={`${item.routeId}:${item.productId}`} item={item} />
                ))}
              </tbody>
            </ResponsiveTable>
            {data.routeLoadSuggestions.length === 0 ? <EmptyState text="No hay ventas por ruta suficientes para calcular cargas." /> : null}
          </section>

          <section style={gridStyle}>
            <ListPanel title="Productos criticos" icon={<TrendingUp size={18} />} items={criticalProducts.map((item) => item.explanation)} />
            <ListPanel title="Productos sobrantes" icon={<TrendingDown size={18} />} items={surplusProducts.map((item) => `${item.productName}: sobrante proyectado ${item.projectedSurplus} pzas. Tendencia ${formatTrend(item.trend, item.trendPercent)}. Confianza ${item.confidence}.`)} />
          </section>

          <section style={cardStyle}>
            <SectionTitle icon={<AlertTriangle size={18} />} title="Alertas" />
            <div style={{ display: 'grid', gap: '10px' }}>
              {data.alerts.slice(0, 12).map((alert, index) => (
                <AlertCard key={`${alert.title}:${index}`} alert={alert} />
              ))}
              {data.alerts.length === 0 ? <EmptyState text="No se detectaron alertas con el historial disponible." /> : null}
            </div>
          </section>

          <section style={cardStyle}>
            <SectionTitle icon={<Route size={18} />} title="Consumo por ruta" />
            <div style={gridStyle}>
              {data.routeConsumption.slice(0, 8).map((route) => (
                <article key={route.routeId} style={{ border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px' }}>
                  <h3 style={{ margin: '0 0 10px' }}>{route.routeName}</h3>
                  {route.products.slice(0, 6).map((product) => (
                    <CompactLine key={product.productId} label={product.productName} value={`${product.averageWeeklyConsumption} pzas/sem`} />
                  ))}
                </article>
              ))}
            </div>
          </section>

          <section style={cardStyle}>
            <SectionTitle icon={<Store size={18} />} title="Consumo promedio por tienda" />
            <ResponsiveTable>
              <thead>
                <tr>
                  <th style={thStyle}>Tienda</th>
                  <th style={thStyle}>Ruta</th>
                  <th style={thStyle}>Consumo total</th>
                  <th style={thStyle}>Tendencia</th>
                  <th style={thStyle}>Confianza</th>
                  <th style={thStyle}>Productos principales</th>
                </tr>
              </thead>
              <tbody>
                {data.storeConsumption.slice(0, 30).map((store) => (
                  <tr key={store.storeId}>
                    <td style={tdStyle}><strong>{store.storeName}</strong></td>
                    <td style={tdStyle}>{store.routeName}</td>
                    <td style={tdStyle}>{store.totalConsumption} pzas</td>
                    <td style={tdStyle}>{store.isNewStore ? 'Nueva' : formatTrend(store.trend, store.trendPercent)}</td>
                    <td style={tdStyle}>{store.confidence}</td>
                    <td style={tdStyle}>{store.products.slice(0, 4).map((product) => `${product.productName} ${product.totalConsumption}`).join(' | ')}</td>
                  </tr>
                ))}
              </tbody>
            </ResponsiveTable>
          </section>

          <section style={cardStyle}>
            <SectionTitle icon={<AlertTriangle size={18} />} title="Limitaciones del calculo" />
            <ul style={{ margin: 0, paddingLeft: '20px', color: '#475569', lineHeight: 1.6 }}>
              {data.limitations.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </section>
        </main>
      ) : null}
    </div>
  );
}

function MetricCard({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <article style={cardStyle}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
        <div style={{ display: 'grid', placeItems: 'center', width: '42px', height: '42px', borderRadius: '12px', background: '#eff6ff', color: '#1d4ed8' }}>
          {icon}
        </div>
        <div>
          <p style={{ margin: 0, color: '#64748b', fontSize: '12px', textTransform: 'uppercase', fontWeight: 800 }}>{label}</p>
          <p style={{ margin: '4px 0 0', color: '#0f172a', fontSize: '24px', fontWeight: 900 }}>{value}</p>
        </div>
      </div>
    </article>
  );
}

function ProductionOrderGroup({
  title,
  orders,
  onQuantityChange,
  onStart,
  onFinish,
  onPrepareLoad,
  onPriorityChange,
  onGenerateOfficialLoads,
}: {
  title: string;
  orders: SmartProductionOrder[];
  onQuantityChange: (orderId: string, item: SmartProductionOrderItem, value: string) => Promise<void>;
  onStart: (orderId: string) => Promise<void>;
  onFinish: (orderId: string) => Promise<void>;
  onPrepareLoad: (orderId: string) => Promise<void>;
  onPriorityChange: (proposalId: string, priority: RoutePriority) => Promise<void>;
  onGenerateOfficialLoads: (orderId: string) => Promise<void>;
}) {
  if (orders.length === 0) return null;

  return (
    <div style={{ display: 'grid', gap: '12px', marginTop: '14px' }}>
      <h3 style={{ margin: 0 }}>{title}</h3>
      {orders.map((order) => (
        <article key={order.id} style={{ border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
            <div>
              <strong>{order.orderNumber}</strong>
              <p style={{ margin: '4px 0 0', color: '#64748b' }}>
                {formatDateTime(order.createdAt)} | Responsable: {order.responsible} | Estado: {formatProductionStatus(order.status)}
              </p>
              <p style={{ margin: '4px 0 0', color: '#64748b' }}>
                Inicio: {formatDateTime(order.startedAt)} | Finalizacion: {formatDateTime(order.finishedAt)}
              </p>
            </div>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              {order.status === 'pending' ? (
                <button type="button" className="button-secondary" onClick={() => void onStart(order.id)}>
                  Iniciar
                </button>
              ) : null}
              {order.status === 'in_progress' ? (
                <button type="button" className="button-primary" onClick={() => void onFinish(order.id)}>
                  Finalizar
                </button>
              ) : null}
              {order.status === 'completed' ? (
                <button type="button" className="button-primary" onClick={() => void onPrepareLoad(order.id)}>
                  Preparar Carga
                </button>
              ) : null}
              {order.status === 'completed' && order.loadProposals.length > 0 ? (
                <button type="button" className="button-primary" onClick={() => void onGenerateOfficialLoads(order.id)}>
                  Generar Cargas Oficiales
                </button>
              ) : null}
            </div>
          </div>

          <ResponsiveTable>
            <thead>
              <tr>
                <th style={thStyle}>Producto</th>
                <th style={thStyle}>Sugerido</th>
                <th style={thStyle}>Cantidad producida</th>
                <th style={thStyle}>Inventario</th>
              </tr>
            </thead>
            <tbody>
              {order.items.map((item) => (
                <tr key={item.id}>
                  <td style={tdStyle}><strong>{item.productName}</strong></td>
                  <td style={tdStyle}>{item.suggestedQuantity}</td>
                  <td style={tdStyle}>
                    {order.status === 'pending' ? (
                      <input
                        type="number"
                        min="0"
                        step="1"
                        defaultValue={item.producedQuantity}
                        onBlur={(event) => void onQuantityChange(order.id, item, event.currentTarget.value)}
                        style={{ width: '110px', padding: '8px', border: '1px solid #cbd5e1', borderRadius: '8px' }}
                      />
                    ) : (
                      item.producedQuantity
                    )}
                  </td>
                  <td style={tdStyle}>{item.inventoryAppliedAt ? `Aplicado ${formatDateTime(item.inventoryAppliedAt)}` : 'Pendiente'}</td>
                </tr>
              ))}
            </tbody>
          </ResponsiveTable>

          {order.loadProposals.length > 0 ? (
            <div style={{ marginTop: '12px', display: 'grid', gap: '10px' }}>
              <strong>Propuestas de carga preparadas</strong>
              <div style={gridStyle}>
                {order.loadProposals.map((proposal) => (
                  <article key={proposal.id} style={{ background: '#f8fafc', borderRadius: '10px', padding: '12px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', alignItems: 'center' }}>
                      <strong>{proposal.routeName}</strong>
                      <select
                        value={proposal.priority}
                        onChange={(event) => void onPriorityChange(proposal.id, event.currentTarget.value as RoutePriority)}
                        style={{ padding: '7px', border: '1px solid #cbd5e1', borderRadius: '8px', background: '#fff' }}
                      >
                        <option value="HIGH">Alta</option>
                        <option value="MEDIUM">Media</option>
                        <option value="LOW">Baja</option>
                      </select>
                    </div>
                    {proposal.officialLoadId ? (
                      <p style={{ margin: '6px 0', color: '#15803d', fontWeight: 700 }}>Carga oficial: {proposal.officialLoadId}</p>
                    ) : null}
                    {proposal.items.map((item) => (
                      <CompactLine
                        key={item.id}
                        label={item.productName}
                        value={`sol. ${item.suggestedQuantity} | asig. ${item.assignedQuantity} | pend. ${item.pendingQuantity}`}
                      />
                    ))}
                  </article>
                ))}
              </div>
            </div>
          ) : null}
        </article>
      ))}
    </div>
  );
}

function SectionTitle({ icon, title }: { icon: ReactNode; title: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '14px' }}>
      {icon}
      <h2 style={{ margin: 0, fontSize: '20px' }}>{title}</h2>
    </div>
  );
}

function ResponsiveTable({ children }: { children: ReactNode }) {
  return (
    <div style={tableWrapStyle}>
      <table style={tableStyle}>{children}</table>
    </div>
  );
}

function ProductionRow({ item }: { item: ProductPlanningRow }) {
  return (
    <tr>
      <td style={tdStyle}><strong>{item.productName}</strong></td>
      <td style={tdStyle}>{item.currentStock}</td>
      <td style={tdStyle}>{item.weightedAverage}</td>
      <td style={tdStyle}>{item.suggestedProduction}</td>
      <td style={{ ...tdStyle, color: item.requiredProduction > 0 ? '#b91c1c' : '#15803d', fontWeight: 800 }}>{item.requiredProduction}</td>
      <td style={tdStyle}>{formatTrend(item.trend, item.trendPercent)}</td>
      <td style={tdStyle}>{item.confidence}</td>
      <td style={tdStyle}>{item.projectedSurplus}</td>
      <td style={{ ...tdStyle, minWidth: '260px', color: '#475569' }}>{item.explanation}</td>
    </tr>
  );
}

function RouteLoadRow({ item }: { item: RouteLoadSuggestionRow }) {
  return (
    <tr>
      <td style={tdStyle}><strong>{item.routeName}</strong></td>
      <td style={tdStyle}>{item.productName}</td>
      <td style={tdStyle}>{item.weightedAverage}</td>
      <td style={{ ...tdStyle, fontWeight: 800 }}>{item.suggestedLoad}</td>
      <td style={tdStyle}>{formatTrend(item.trend, item.trendPercent)}</td>
      <td style={tdStyle}>{item.confidence}</td>
      <td style={tdStyle}>{item.stockoutRiskCount}</td>
      <td style={tdStyle}>{item.storeGrowthAdjustment}</td>
      <td style={tdStyle}>{item.averageReturned}</td>
      <td style={{ ...tdStyle, minWidth: '240px' }}>
        <strong>{item.recommendation}</strong>
        <p style={{ margin: '4px 0 0', color: '#64748b' }}>{item.explanation}</p>
      </td>
    </tr>
  );
}

function ListPanel({ title, icon, items }: { title: string; icon: ReactNode; items: string[] }) {
  return (
    <section style={cardStyle}>
      <SectionTitle icon={icon} title={title} />
      {items.length > 0 ? (
        <div style={{ display: 'grid', gap: '8px' }}>
          {items.map((item) => (
            <div key={item} style={{ padding: '10px 12px', borderRadius: '10px', background: '#f8fafc', color: '#334155' }}>{item}</div>
          ))}
        </div>
      ) : (
        <EmptyState text="Sin datos relevantes." />
      )}
    </section>
  );
}

function OfficialLoadSummary({ result }: { result: OfficialLoadGenerationResult }) {
  const completeRoutes = result.routeSummary.filter((route) => route.status === 'complete').length;
  const partialRoutes = result.routeSummary.filter((route) => route.status === 'partial').length;
  const withoutSellerRoutes = result.routeSummary.filter((route) => route.status === 'without_seller').length;

  return (
    <section style={{ border: '1px solid #bfdbfe', background: '#eff6ff', borderRadius: '12px', padding: '14px', marginBottom: '12px' }}>
      <strong>Resumen de cargas oficiales</strong>
      <div style={{ ...gridStyle, marginTop: '10px' }}>
        <MetricMini label="Rutas completas" value={String(completeRoutes)} />
        <MetricMini label="Rutas parciales" value={String(partialRoutes)} />
        <MetricMini label="Sin vendedor" value={String(withoutSellerRoutes)} />
        <MetricMini label="Generado por" value={result.generatedBy} />
      </div>

      <div style={{ marginTop: '12px' }}>
        <ResponsiveTable>
          <thead>
            <tr>
              <th style={thStyle}>Producto</th>
              <th style={thStyle}>Inventario</th>
              <th style={thStyle}>Reservado previo</th>
              <th style={thStyle}>Solicitado</th>
              <th style={thStyle}>Asignado</th>
              <th style={thStyle}>Pendiente</th>
              <th style={thStyle}>Restante</th>
            </tr>
          </thead>
          <tbody>
            {result.inventorySummary.map((item) => (
              <tr key={item.productId}>
                <td style={tdStyle}><strong>{item.productName}</strong></td>
                <td style={tdStyle}>{item.available}</td>
                <td style={tdStyle}>{item.reservedBefore}</td>
                <td style={tdStyle}>{item.requested}</td>
                <td style={tdStyle}>{item.assigned}</td>
                <td style={{ ...tdStyle, color: item.pending > 0 ? '#b91c1c' : '#15803d', fontWeight: 800 }}>{item.pending}</td>
                <td style={tdStyle}>{item.remaining}</td>
              </tr>
            ))}
          </tbody>
        </ResponsiveTable>
      </div>

      <div style={{ marginTop: '12px', display: 'grid', gap: '8px' }}>
        {result.routeSummary.map((route) => (
          <div key={route.routeId} style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', padding: '9px 10px', borderRadius: '10px', background: '#fff' }}>
            <span><strong>{route.routeName}</strong> | Prioridad {formatRoutePriority(route.priority)} | {formatRouteLoadStatus(route.status)}</span>
            <span>sol. {route.requested} | asig. {route.assigned} | pend. {route.pending}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function MetricMini({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ background: '#fff', borderRadius: '10px', padding: '10px' }}>
      <p style={{ margin: 0, color: '#64748b', fontSize: '12px', fontWeight: 800, textTransform: 'uppercase' }}>{label}</p>
      <p style={{ margin: '4px 0 0', color: '#0f172a', fontWeight: 900 }}>{value}</p>
    </div>
  );
}

function AlertCard({ alert }: { alert: PlanningAlert }) {
  const color = alert.severity === 'critical' ? '#b91c1c' : alert.severity === 'warning' ? '#b45309' : '#0369a1';
  const background = alert.severity === 'critical' ? '#fef2f2' : alert.severity === 'warning' ? '#fffbeb' : '#eff6ff';
  return (
    <article style={{ padding: '12px', borderRadius: '12px', background, color }}>
      <strong>{alert.title}</strong>
      <p style={{ margin: '4px 0 0', color: '#334155' }}>{alert.message}</p>
    </article>
  );
}

function CompactLine({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', padding: '7px 0', borderBottom: '1px solid #f1f5f9' }}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function EmptyState({ text }: { text: string }) {
  return <div style={{ color: '#64748b', padding: '12px 0' }}>{text}</div>;
}

function formatSource(source: PlanningDashboardData['source']) {
  if (source === 'supabase') return 'Supabase';
  if (source === 'indexeddb') return 'IndexedDB';
  return 'Supabase + IndexedDB';
}

function formatTrend(trend: ProductPlanningRow['trend'], percent: number) {
  if (trend === 'GROWING') return `↑ Creciendo (${formatPercent(percent)})`;
  if (trend === 'DECLINING') return `↓ Disminuyendo (${formatPercent(percent)})`;
  return `→ Estable (${formatPercent(percent)})`;
}

function formatPercent(value: number) {
  return value > 0 ? `+${value}%` : `${value}%`;
}

function formatProductionStatus(status: SmartProductionOrder['status']) {
  if (status === 'in_progress') return 'En Produccion';
  if (status === 'completed') return 'Terminada';
  if (status === 'cancelled') return 'Cancelada';
  return 'Pendiente';
}

function formatRoutePriority(priority: RoutePriority) {
  if (priority === 'HIGH') return 'Alta';
  if (priority === 'LOW') return 'Baja';
  return 'Media';
}

function formatRouteLoadStatus(status: OfficialLoadGenerationResult['routeSummary'][number]['status']) {
  if (status === 'complete') return 'Completa';
  if (status === 'partial') return 'Parcial';
  return 'Sin vendedor asignado';
}

function formatDateTime(value?: string | null) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleString('es-MX', {
    dateStyle: 'short',
    timeStyle: 'short',
  });
}
