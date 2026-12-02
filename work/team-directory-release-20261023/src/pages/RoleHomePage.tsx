import { useEffect, useMemo, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { AlertTriangle, Brain, CheckCircle2, ClipboardCheck, Factory, Map as MapIcon, Package, Route, ShoppingCart, Store, Truck, Users } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { offlineDb } from '@/lib/offline/db';
import { canonicalCommercialRows } from '@/domain/seller-operation/journeyPeriod';
import { refreshAccessibleSellerActivity } from '@/lib/offline/sharedCommercialData';
import { PartnerDashboardPage } from '@/pages/PartnerDashboardPage';

const homeCopy = {
  Vendedor: {
    title: 'Ruta del dia',
    body: 'Resumen operativo de ruta, carga, inventario y siguiente tienda.',
  },
  Supervisor: {
    title: 'Monitoreo operativo',
    body: 'Seguimiento de vendedores, rutas activas, alertas y cierres.',
  },
  Administrador: {
    title: 'Administracion MATCA',
    body: 'Control de catalogos, rutas, carga, inventario, usuarios y configuracion.',
  },
  Prospector: {
    title: 'Prospeccion',
    body: 'Alta, seguimiento y conversion de prospectos a tiendas.',
  },
  Produccion: {
    title: 'Produccion',
    body: 'Control de recetas, insumos, ordenes y producto terminado.',
  },
  Socio: {
    title: 'Operacion comercial',
    body: 'Consulta inventario propio, entradas, ventas y liquidaciones sin usar el proceso productivo MATCA.',
  },
} as const;

const adminFlow = [
  { title: 'Monitoreo', text: 'Rutas, vendedores y alertas del dia.', to: '/monitoreo', icon: MapIcon },
  { title: 'Rutas', text: 'Planea, revisa y ordena la operacion.', to: '/rutas', icon: Route },
  { title: 'Carga', text: 'Entrega producto al vendedor.', to: '/carga', icon: Truck },
  { title: 'Liquidaciones', text: 'Recibe y cierra jornadas.', to: '/liquidaciones', icon: ClipboardCheck },
];

const adminSupport = [
  { title: 'Productos', to: '/productos', icon: Package },
  { title: 'Tiendas', to: '/tiendas', icon: Store },
  { title: 'Ventas', to: '/ventas', icon: ShoppingCart },
  { title: 'Produccion', to: '/produccion', icon: Factory },
  { title: 'Equipo', to: '/equipo', icon: Users },
];

type OperationalSignals = {
  pendingLiquidations: number;
  pendingLoads: number;
  syncIssues: number;
  inventoryRisks: number;
  salesToday: number;
  routeRecommendation: string;
  loadRecommendation: string;
  sellerRecommendation: string;
  storeRecommendation: string;
};

type InsightGroup = 'Siguiente accion' | 'Alertas' | 'Oportunidades' | 'Soporte operativo';
type InsightPriority = 'Alta' | 'Media' | 'Baja';
type OperationalInsight = {
  title: string;
  text: string;
  reason: string;
  to: string;
  tone: 'ok' | 'warning' | 'info';
  group: InsightGroup;
  priority: InsightPriority;
};

const EMPTY_SIGNALS: OperationalSignals = {
  pendingLiquidations: 0,
  pendingLoads: 0,
  syncIssues: 0,
  inventoryRisks: 0,
  salesToday: 0,
  routeRecommendation: 'Revisa Monitoreo para ver la operacion general.',
  loadRecommendation: 'Sin recomendacion de carga por ahora.',
  sellerRecommendation: 'Sin vendedor con prioridad detectada.',
  storeRecommendation: 'Sin tienda prioritaria detectada.',
};

export function RoleHomePage() {
  const { primaryRole } = useAuth();
  const [signals, setSignals] = useState<OperationalSignals>(EMPTY_SIGNALS);
  const content = primaryRole ? homeCopy[primaryRole] : null;
  const isAdmin = primaryRole === 'Administrador';
  const insights = useMemo(() => buildOperationalInsights(signals), [signals]);

  useEffect(() => {
    if (!isAdmin) return;

    let cancelled = false;

    async function loadSignals() {
      await refreshAccessibleSellerActivity().catch(err => console.warn('[RoleHomePage] using cached activity', err));
      const [closures, loads, syncQueue, inventory, sales, saleItems, visits, routeStops, stores, products, authProfiles] = await Promise.all([
        offlineDb.routeClosures.toArray(),
        offlineDb.routeLoads.toArray(),
        offlineDb.syncQueue.toArray(),
        offlineDb.inventory.toArray(),
        offlineDb.sales.toArray().then(canonicalCommercialRows),
        offlineDb.saleItems.toArray().then(canonicalCommercialRows),
        offlineDb.visits.toArray(),
        offlineDb.routeStops.toArray(),
        offlineDb.stores.toArray(),
        offlineDb.products.toArray(),
        offlineDb.authProfiles.toArray(),
      ]);

      if (cancelled) return;

      const today = new Date().toISOString().slice(0, 10);
      const pendingClosures = closures.filter((closure) => {
        const status = String(closure.status ?? '').toLowerCase();
        const receptionStatus = String(closure.reception_status ?? '').toLowerCase();
        return !['closed', 'cerrada', 'received'].includes(status) && !['closed', 'cerrada', 'received'].includes(receptionStatus);
      });
      const pendingLoads = loads.filter((load) => {
        const status = String(load.status ?? '').toLowerCase();
        return !load.inventory_applied_at && status !== 'received';
      });

      setSignals({
        pendingLiquidations: pendingClosures.length,
        pendingLoads: pendingLoads.length,
        syncIssues: syncQueue.filter((record) => String(record.status ?? '').toLowerCase() === 'failed').length,
        inventoryRisks: inventory.filter((item) => Number(item.quantity ?? 0) <= 0).length,
        salesToday: sales.filter((sale) => String(sale.created_at ?? sale.createdAt ?? '').startsWith(today)).length,
        routeRecommendation: buildRouteRecommendation(pendingClosures, visits, routeStops),
        loadRecommendation: buildLoadRecommendation(pendingLoads, inventory, products, saleItems),
        sellerRecommendation: buildSellerRecommendation(pendingClosures, sales, visits, authProfiles),
        storeRecommendation: buildStoreRecommendation(visits, routeStops, stores, sales),
      });
    }

    void loadSignals();

    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

  if (primaryRole === 'Socio') {
    return <PartnerDashboardPage />;
  }

  if (primaryRole === 'Prospector') {
    return <Navigate to="/prospectos" replace />;
  }

  if (primaryRole === 'Produccion') {
    return <Navigate to="/produccion" replace />;
  }

  return (
    <div className="page role-home-page">
      <header className="role-home-header">
        <div>
          <p className="section-kicker">Inicio</p>
          <h2>{content?.title ?? 'Rol no asignado'}</h2>
          <p className="page-description">
            {content?.body ?? 'Asigna un rol al usuario para mostrar su navegacion operativa.'}
          </p>
        </div>
      </header>

      {isAdmin ? (
        <>
          <section className="role-home-panel">
            <div className="role-home-panel-header">
              <div>
                <p className="section-kicker">Flujo operativo</p>
                <h3>Trabajo del dia</h3>
              </div>
              <span>Orden recomendado</span>
            </div>
            <div className="role-home-flow">
              {adminFlow.map((item, index) => {
                const Icon = item.icon;
                return (
                  <Link key={item.to} to={item.to} className="role-home-flow-card">
                    <div className="role-home-step">{index + 1}</div>
                    <div className="role-home-card-icon">
                      <Icon size={22} />
                    </div>
                    <strong>{item.title}</strong>
                    <p>{item.text}</p>
                  </Link>
                );
              })}
            </div>
          </section>

          <section className="role-home-panel">
            <div className="role-home-panel-header">
              <div>
                <p className="section-kicker">Inteligencia operativa</p>
                <h3>Prioridades sugeridas</h3>
              </div>
              <span>{insights.summary}</span>
            </div>
            <div className="role-home-insight-groups">
              {insights.groups.map((group) => (
                <section key={group.title} className="role-home-insight-group">
                  <div className="role-home-insight-group-header">
                    <strong>{group.title}</strong>
                    <span>{group.items.length}</span>
                  </div>
                  <div className="role-home-insights">
                    {group.items.map((item) => {
                      const Icon = item.tone === 'ok' ? CheckCircle2 : item.tone === 'warning' ? AlertTriangle : Brain;
                      return (
                        <Link key={`${group.title}-${item.title}`} to={item.to} className={`role-home-insight ${item.tone}`}>
                          <Icon size={22} />
                          <div>
                            <div className="role-home-insight-topline">
                              <strong>{item.title}</strong>
                              <span className={`role-home-priority ${item.priority.toLowerCase()}`}>{item.priority}</span>
                            </div>
                            <p>{item.text}</p>
                            <small>Porque: {item.reason}</small>
                          </div>
                        </Link>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          </section>

          <section className="role-home-panel">
            <div className="role-home-panel-header">
              <div>
                <p className="section-kicker">Gestion</p>
                <h3>Accesos de soporte</h3>
              </div>
            </div>
            <div className="role-home-support">
              {adminSupport.map((item) => {
                const Icon = item.icon;
                return (
                  <Link key={item.to} to={item.to} className="role-home-support-link">
                    <Icon size={20} />
                    <span>{item.title}</span>
                  </Link>
                );
              })}
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}

function buildOperationalInsights(signals: OperationalSignals) {
  const items: OperationalInsight[] = [];

  if (signals.pendingLiquidations > 0) {
    items.push({
      title: 'Liquidaciones pendientes',
      text: `${signals.pendingLiquidations} ruta(s) requieren cierre o revision del supervisor.`,
      reason: 'hay rutas finalizadas que aun no quedan cerradas administrativamente.',
      to: '/liquidaciones',
      tone: 'warning',
      group: 'Siguiente accion',
      priority: 'Alta',
    });
  }

  if (signals.pendingLoads > 0) {
    items.push({
      title: 'Carga por recibir',
      text: `${signals.pendingLoads} carga(s) todavia no impactan inventario del vendedor.`,
      reason: 'mientras no se reciban, el stock del vendedor puede verse incompleto.',
      to: '/carga',
      tone: 'warning',
      group: 'Siguiente accion',
      priority: 'Alta',
    });
  }

  if (signals.inventoryRisks > 0) {
    items.push({
      title: 'Inventario con riesgo',
      text: `${signals.inventoryRisks} registro(s) estan sin stock o con existencia negativa.`,
      reason: 'un producto sin stock puede impedir ventas o provocar diferencias.',
      to: '/inventario',
      tone: 'warning',
      group: 'Alertas',
      priority: 'Alta',
    });
  }

  if (signals.syncIssues > 0) {
    items.push({
      title: 'Sincronizacion tecnica',
      text: `${signals.syncIssues} error(es) tecnicos guardados. No bloquean la operacion, pero conviene revisarlos.`,
      reason: 'la informacion local esta guardada, pero falta revisar por que no subio al servidor.',
      to: '/sync',
      tone: 'info',
      group: 'Soporte operativo',
      priority: 'Baja',
    });
  }

  items.push({
    title: 'Ruta sugerida',
    text: signals.routeRecommendation,
    reason: signals.pendingLiquidations > 0 ? 'cerrar rutas libera la jornada y evita acumulacion de pendientes.' : 'ayuda a mantener visible el orden de trabajo del dia.',
    to: '/monitoreo',
    tone: signals.pendingLiquidations > 0 ? 'warning' : 'info',
    group: signals.pendingLiquidations > 0 ? 'Siguiente accion' : 'Soporte operativo',
    priority: signals.pendingLiquidations > 0 ? 'Alta' : 'Baja',
  });

  items.push({
    title: 'Carga recomendada',
    text: signals.loadRecommendation,
    reason: signals.pendingLoads > 0 || signals.inventoryRisks > 0 ? 'hay stock pendiente o productos que pueden quedarse cortos.' : 'no hay señales locales fuertes de reposicion urgente.',
    to: '/carga',
    tone: signals.inventoryRisks > 0 || signals.pendingLoads > 0 ? 'warning' : 'info',
    group: signals.inventoryRisks > 0 || signals.pendingLoads > 0 ? 'Siguiente accion' : 'Oportunidades',
    priority: signals.inventoryRisks > 0 || signals.pendingLoads > 0 ? 'Alta' : 'Media',
  });

  items.push({
    title: 'Vendedor a revisar',
    text: signals.sellerRecommendation,
    reason: signals.sellerRecommendation.includes('conviene') || signals.sellerRecommendation.includes('pendiente') ? 'sus datos locales muestran algo que puede requerir apoyo.' : 'no hay diferencia fuerte entre visitas, ventas y cierres.',
    to: '/monitoreo',
    tone: signals.pendingLiquidations > 0 ? 'warning' : 'info',
    group: 'Alertas',
    priority: signals.pendingLiquidations > 0 ? 'Media' : 'Baja',
  });

  items.push({
    title: 'Tienda prioritaria',
    text: signals.storeRecommendation,
    reason: signals.storeRecommendation.includes('vendio') ? 'tiene historial de venta y puede ser buena oportunidad.' : 'aparece como pendiente dentro de la ruta local.',
    to: '/rutas',
    tone: signals.storeRecommendation.includes('pendiente') ? 'warning' : 'info',
    group: signals.storeRecommendation.includes('vendio') ? 'Oportunidades' : 'Siguiente accion',
    priority: signals.storeRecommendation.includes('vendio') ? 'Media' : 'Alta',
  });

  if (items.length === 0) {
    items.push({
      title: 'Operacion sin bloqueos locales',
      text: signals.salesToday > 0 ? `${signals.salesToday} venta(s) registradas hoy sin alertas criticas.` : 'No hay pendientes criticos detectados en la copia local.',
      reason: 'no se detectaron pendientes fuertes en la informacion guardada en este dispositivo.',
      to: '/monitoreo',
      tone: 'ok',
      group: 'Siguiente accion',
      priority: 'Baja',
    });
  }

  const groupOrder: InsightGroup[] = ['Siguiente accion', 'Alertas', 'Oportunidades', 'Soporte operativo'];
  const priorityOrder: Record<InsightPriority, number> = { Alta: 0, Media: 1, Baja: 2 };
  const sortedItems = items.sort((left, right) => priorityOrder[left.priority] - priorityOrder[right.priority]);
  const groups = groupOrder
    .map((title) => ({ title, items: sortedItems.filter((item) => item.group === title).slice(0, 3) }))
    .filter((group) => group.items.length > 0);

  return {
    summary: items.some((item) => item.priority === 'Alta') ? 'Atencion recomendada' : 'Sin bloqueos criticos',
    groups,
  };
}

function buildRouteRecommendation(closures: Array<Record<string, unknown>>, visits: Array<Record<string, unknown>>, routeStops: Array<Record<string, unknown>>) {
  if (closures.length > 0) {
    const closure = closures[0];
    const label = readString(closure, ['route_name', 'routeName', 'route_label', 'routeLabel', 'route_code', 'routeCode']) || 'una ruta';
    return `Prioriza cerrar ${label}; tiene liquidacion pendiente.`;
  }

  const visitedStores = new Set(visits.map((visit) => readString(visit, ['store_id', 'storeId'])).filter(Boolean));
  const pendingStops = routeStops.filter((stop) => !visitedStores.has(readString(stop, ['store_id', 'storeId'])));
  if (pendingStops.length > 0) return `Hay ${pendingStops.length} tienda(s) de ruta sin visita local registrada.`;

  return 'Las rutas locales no muestran pendientes criticos.';
}

function buildLoadRecommendation(
  loads: Array<Record<string, unknown>>,
  inventory: Array<Record<string, unknown>>,
  products: Array<Record<string, unknown>>,
  saleItems: Array<Record<string, unknown>>,
) {
  if (loads.length > 0) return `Primero confirma ${loads.length} carga(s) pendiente(s) para que impacten inventario.`;

  const productNames = new Map(products.map((product) => [readString(product, ['id', 'remote_id', 'local_id']), readString(product, ['name']) || 'Producto']));
  const soldByProduct = new Map<string, number>();
  for (const item of saleItems) {
    const productId = readString(item, ['product_id', 'productId']);
    if (!productId) continue;
    soldByProduct.set(productId, Number(soldByProduct.get(productId) ?? 0) + Math.max(0, readNumber(item, ['quantity', 'qty', 'units'])));
  }

  const stockByProduct = new Map<string, number>();
  for (const item of inventory) {
    const productId = readString(item, ['product_id', 'productId']);
    if (!productId) continue;
    stockByProduct.set(productId, Number(stockByProduct.get(productId) ?? 0) + readNumber(item, ['quantity', 'stock', 'current_stock', 'available_quantity']));
  }

  const bestLoad = [...soldByProduct.entries()]
    .map(([productId, sold]) => {
      const stock = Number(stockByProduct.get(productId) ?? 0);
      const suggested = Math.max(0, Math.ceil(sold * 1.5) - stock);
      return { productId, sold, stock, suggested };
    })
    .filter((item) => item.suggested > 0)
    .sort((a, b) => b.suggested - a.suggested || b.sold - a.sold)[0];

  if (bestLoad) {
    return `Carga sugerida: ${bestLoad.suggested} pieza(s) de ${productNames.get(bestLoad.productId) ?? 'producto vendido'}; vendio ${bestLoad.sold} y quedan ${bestLoad.stock}.`;
  }

  const risk = inventory
    .map((item) => ({
      productId: readString(item, ['product_id', 'productId']),
      quantity: readNumber(item, ['quantity', 'stock', 'current_stock', 'available_quantity']),
    }))
    .filter((item) => item.quantity <= 0)
    .sort((a, b) => a.quantity - b.quantity)[0];

  if (risk) return `Revisa carga de ${productNames.get(risk.productId) ?? 'producto con bajo inventario'}; aparece sin stock local.`;

  return 'No hay cargas pendientes ni productos sin stock en la copia local.';
}

function buildSellerRecommendation(closures: Array<Record<string, unknown>>, sales: Array<Record<string, unknown>>, visits: Array<Record<string, unknown>>, authProfiles: Array<Record<string, unknown>>) {
  const sellerWithClosure = readString(closures[0] ?? {}, ['seller_id', 'sellerId']);
  if (sellerWithClosure) return `${getSellerName(sellerWithClosure, authProfiles)} tiene cierre pendiente de revision.`;

  const visitsBySeller = countBy(visits, ['seller_id', 'sellerId']);
  const salesBySeller = countBy(sales, ['seller_id', 'sellerId']);
  const sellerWithLowConversion = [...visitsBySeller.entries()]
    .map(([sellerId, visitCount]) => ({ sellerId, visitCount, salesCount: Number(salesBySeller.get(sellerId) ?? 0), conversion: Number(salesBySeller.get(sellerId) ?? 0) / Math.max(1, visitCount) }))
    .filter((seller) => seller.visitCount >= 2 && seller.conversion < 0.5)
    .sort((a, b) => a.conversion - b.conversion || b.visitCount - a.visitCount)[0];

  if (sellerWithLowConversion) {
    return `${getSellerName(sellerWithLowConversion.sellerId, authProfiles)} trae ${sellerWithLowConversion.visitCount} visitas y ${sellerWithLowConversion.salesCount} venta(s); conviene revisar apoyo o producto.`;
  }

  return 'No hay vendedor con alerta local prioritaria.';
}

function buildStoreRecommendation(visits: Array<Record<string, unknown>>, routeStops: Array<Record<string, unknown>>, stores: Array<Record<string, unknown>>, sales: Array<Record<string, unknown>>) {
  const visitedStores = new Set(visits.map((visit) => readString(visit, ['store_id', 'storeId'])).filter(Boolean));
  const storeNames = new Map(stores.map((store) => [readString(store, ['id', 'remote_id', 'local_id']), readString(store, ['name', 'commercial_name', 'code']) || 'Tienda']));
  const salesByStore = new Map<string, number>();
  for (const sale of sales) {
    const storeId = readString(sale, ['store_id', 'storeId']);
    if (!storeId) continue;
    salesByStore.set(storeId, Number(salesByStore.get(storeId) ?? 0) + readNumber(sale, ['total', 'amount', 'total_amount']));
  }

  const opportunity = [...salesByStore.entries()]
    .filter(([storeId]) => !visitedStores.has(storeId))
    .sort((a, b) => b[1] - a[1])[0];

  if (opportunity && opportunity[1] > 0) {
    return `${storeNames.get(opportunity[0]) ?? 'Una tienda con historial'} vendio ${formatMoney(opportunity[1])} antes y no tiene visita local reciente.`;
  }

  const pendingStop = routeStops
    .slice()
    .sort((a, b) => readNumber(a, ['sequence', 'order']) - readNumber(b, ['sequence', 'order']))
    .find((stop) => !visitedStores.has(readString(stop, ['store_id', 'storeId'])));

  if (!pendingStop) return 'No hay tienda pendiente detectada en ruta local.';

  const storeId = readString(pendingStop, ['store_id', 'storeId']);
  const storeName = storeNames.get(storeId) ?? '';
  return `${storeName || 'Una tienda de la ruta'} sigue pendiente de visita local.`;
}

function countBy(records: Array<Record<string, unknown>>, keys: string[]) {
  const result = new Map<string, number>();
  for (const record of records) {
    const id = readString(record, keys);
    if (!id) continue;
    result.set(id, Number(result.get(id) ?? 0) + 1);
  }
  return result;
}

function getSellerName(sellerId: string, authProfiles: Array<Record<string, unknown>>) {
  const profile = authProfiles.find((row) => readString(row, ['user_id']) === sellerId);
  const profileData = profile?.profile && typeof profile.profile === 'object' ? profile.profile as Record<string, unknown> : {};
  return readString(profileData, ['display_name', 'full_name', 'email']) || readString(profile ?? {}, ['display_name', 'full_name', 'email']) || 'El vendedor';
}

function readString(record: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = record[key];
    if (value !== undefined && value !== null && String(value).trim()) return String(value);
  }
  return '';
}

function readNumber(record: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = Number(record[key]);
    if (Number.isFinite(value)) return value;
  }
  return 0;
}

function formatMoney(value: number) {
  return new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(value);
}
