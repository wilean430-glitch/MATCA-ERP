import { AdminOverview } from './AdminOverview';
import { useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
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
    title: 'Tu operación, en orden',
    body: 'Revisa los pendientes y continúa con el trabajo de hoy.',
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
  const [signalsReady, setSignalsReady] = useState(false);
  const [signalsError, setSignalsError] = useState(false);
  const [signals, setSignals] = useState<OperationalSignals>(EMPTY_SIGNALS);
  const content = primaryRole ? homeCopy[primaryRole] : null;
  const isAdmin = primaryRole === 'Administrador';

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
        syncIssues: syncQueue.filter((record) => ['error', 'failed'].includes(String(record.status ?? '').toLowerCase())).length,
        inventoryRisks: inventory.filter((item) => Number(item.quantity ?? 0) <= 0).length,
        salesToday: sales.filter((sale) => String(sale.created_at ?? sale.createdAt ?? '').startsWith(today)).length,
        routeRecommendation: buildRouteRecommendation(pendingClosures, visits, routeStops),
        loadRecommendation: buildLoadRecommendation(pendingLoads, inventory, products, saleItems),
        sellerRecommendation: buildSellerRecommendation(pendingClosures, sales, visits, authProfiles),
        storeRecommendation: buildStoreRecommendation(visits, routeStops, stores, sales),
      });
    }

    void loadSignals().then(() => { if (!cancelled) setSignalsReady(true); }).catch(() => { if (!cancelled) setSignalsError(true); });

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

      {isAdmin && <AdminOverview signals={signals} signalsReady={signalsReady} signalsError={signalsError} />}
    </div>
  );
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
