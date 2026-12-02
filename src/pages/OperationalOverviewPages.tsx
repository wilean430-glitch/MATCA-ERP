import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Banknote,
  BarChart3,
  CheckCircle2,
  ClipboardList,
  Package,
  RefreshCw,
  Route,
  ShoppingCart,
  Store,
  User,
  Users,
  WifiOff,
} from 'lucide-react';
import { getDailyClosureCandidatesForSupervisor, type DailyClosureCandidate } from '@/domain/routes/routeClosure';
import { canonicalCommercialRows } from '@/domain/seller-operation/journeyPeriod';
import { refreshAccessibleSellerActivity } from '@/lib/offline/sharedCommercialData';
import { offlineDb } from '@/lib/offline/db';
import type { SyncQueueRecord } from '@/lib/offline/offlineTypes';
import { getSyncRecordTitle } from '@/lib/offline/syncHealth';
import { DeviceHealthMonitor } from '@/components/feedback/DeviceHealthMonitor';

type LocalRecord = Record<string, unknown>;
type PageKind = 'monitoring' | 'sellers' | 'alerts' | 'sales' | 'changes';

type OverviewData = {
  closures: DailyClosureCandidate[];
  sales: LocalRecord[];
  saleItems: LocalRecord[];
  payments: LocalRecord[];
  visits: LocalRecord[];
  changes: LocalRecord[];
  changeItems: LocalRecord[];
  inventory: LocalRecord[];
  products: LocalRecord[];
  authProfiles: LocalRecord[];
  syncQueue: SyncQueueRecord[];
  generatedAt: string;
};

type SellerSummary = {
  id: string;
  name: string;
  visits: number;
  sales: number;
  salesAmount: number;
  collectedAmount: number;
  openClosures: number;
};

const pageConfig: Record<PageKind, { kicker: string; title: string; subtitle: string; icon: React.ReactNode }> = {
  monitoring: {
    kicker: 'MONITOREO',
    title: 'Operacion en vivo',
    subtitle: 'Vista rapida de rutas, visitas, liquidaciones y sincronizacion local.',
    icon: <BarChart3 size={26} />,
  },
  sellers: {
    kicker: 'VENDEDORES',
    title: 'Desempeno de vendedores',
    subtitle: 'Actividad, venta, cobro y cierres por vendedor.',
    icon: <Users size={26} />,
  },
  alerts: {
    kicker: 'ALERTAS',
    title: 'Alertas operativas',
    subtitle: 'Diferencias reales, inventario y sincronizacion que conviene atender.',
    icon: <AlertTriangle size={26} />,
  },
  sales: {
    kicker: 'VENTAS',
    title: 'Ventas registradas',
    subtitle: 'Ventas locales, piezas vendidas, cobros y tiendas atendidas.',
    icon: <ShoppingCart size={26} />,
  },
  changes: {
    kicker: 'CAMBIOS',
    title: 'Cambios de producto',
    subtitle: 'Devoluciones, entregas y piezas cambiadas durante la jornada.',
    icon: <ClipboardList size={26} />,
  },
};

const EMPTY_DATA: OverviewData = {
  closures: [],
  sales: [],
  saleItems: [],
  payments: [],
  visits: [],
  changes: [],
  changeItems: [],
  inventory: [],
  products: [],
  authProfiles: [],
  syncQueue: [],
  generatedAt: new Date().toISOString(),
};

export function MonitoringPage() {
  return <OperationalOverviewPage kind="monitoring" />;
}

export function SellersPage() {
  return <OperationalOverviewPage kind="sellers" />;
}

export function AlertsPage() {
  return <OperationalOverviewPage kind="alerts" />;
}

export function SalesPage() {
  return <OperationalOverviewPage kind="sales" />;
}

export function ChangesPage() {
  return <OperationalOverviewPage kind="changes" />;
}

function OperationalOverviewPage({ kind }: { kind: PageKind }) {
  const [data, setData] = useState<OverviewData>(EMPTY_DATA);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [monitoringSection, setMonitoringSection] = useState<PageKind>('monitoring');
  const activeKind = kind === 'monitoring' ? monitoringSection : kind;
  const config = pageConfig[activeKind];

  async function loadData() {
    setLoading(true);
    setError(null);
    try {
      await refreshAccessibleSellerActivity().catch(err => console.warn('[OperationalOverviewPage] using cached activity', err));
      const [closures, sales, saleItems, payments, visits, changes, changeItems, inventory, products, authProfiles, syncQueue] = await Promise.all([
        getDailyClosureCandidatesForSupervisor(),
        offlineDb.sales.toArray() as Promise<LocalRecord[]>,
        offlineDb.saleItems.toArray() as Promise<LocalRecord[]>,
        offlineDb.payments.toArray() as Promise<LocalRecord[]>,
        offlineDb.visits.toArray() as Promise<LocalRecord[]>,
        offlineDb.changes.toArray() as Promise<LocalRecord[]>,
        offlineDb.changeItems.toArray() as Promise<LocalRecord[]>,
        offlineDb.inventory.toArray() as Promise<LocalRecord[]>,
        offlineDb.products.toArray() as Promise<LocalRecord[]>,
        offlineDb.authProfiles.toArray() as Promise<LocalRecord[]>,
        offlineDb.syncQueue.toArray() as Promise<SyncQueueRecord[]>,
      ]);

      setData({ closures, sales: canonicalCommercialRows(sales), saleItems: canonicalCommercialRows(saleItems), payments, visits, changes, changeItems, inventory, products, authProfiles, syncQueue, generatedAt: new Date().toISOString() });
    } catch (err) {
      console.error('[OperationalOverviewPage] load failed', err);
      setError('No se pudo cargar la informacion local.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
  }, []);

  const report = useMemo(() => buildOverview(data), [data]);

  return (
    <main className="responsive-operation-page" style={styles.page}>
      <header className="responsive-header" style={styles.header}>
        <div>
          <p style={styles.kicker}>{config.kicker}</p>
          <h1 style={styles.title}>{config.title}</h1>
          <p style={styles.subtitle}>{config.subtitle}</p>
        </div>
        <button type="button" onClick={() => void loadData()} style={styles.secondaryButton}>
          <RefreshCw size={22} />
          {loading ? 'Actualizando' : 'Actualizar'}
        </button>
      </header>

      {error ? (
        <section style={styles.errorBox}>
          <AlertTriangle size={22} />
          {error}
        </section>
      ) : null}

      {kind === 'monitoring' ? (
        <section style={styles.segmentedControl} aria-label="Secciones de monitoreo">
          <button type="button" onClick={() => setMonitoringSection('monitoring')} style={monitoringSection === 'monitoring' ? styles.segmentActive : styles.segmentButton}>
            Operacion
          </button>
          <button type="button" onClick={() => setMonitoringSection('sellers')} style={monitoringSection === 'sellers' ? styles.segmentActive : styles.segmentButton}>
            Vendedores
          </button>
          <button type="button" onClick={() => setMonitoringSection('alerts')} style={monitoringSection === 'alerts' ? styles.segmentActive : styles.segmentButton}>
            Alertas
          </button>
        </section>
      ) : null}

      <section style={styles.hero}>
        <div style={styles.heroIcon}>{config.icon}</div>
        <div>
          <p style={styles.kicker}>JORNADA</p>
          <h2 style={styles.heroTitle}>{getHeroValue(activeKind, report)}</h2>
          <p style={styles.heroText}>{getHeroText(activeKind, report)}</p>
        </div>
      </section>

      {activeKind === 'monitoring' ? <MonitoringContent report={report} /> : null}
      {kind === 'monitoring' && activeKind === 'monitoring' ? <DeviceHealthMonitor /> : null}
      {activeKind === 'sellers' ? <SellersContent report={report} /> : null}
      {activeKind === 'alerts' ? <AlertsContent report={report} /> : null}
      {activeKind === 'sales' ? <SalesContent report={report} /> : null}
      {activeKind === 'changes' ? <ChangesContent report={report} /> : null}

      <p style={styles.footerNote}>Ultima actualizacion: {formatDateTime(data.generatedAt)}</p>
    </main>
  );
}

function MonitoringContent({ report }: { report: ReturnType<typeof buildOverview> }) {
  return (
    <>
      <section className="responsive-summary-grid" style={styles.metricGrid}>
        <Metric icon={<Route size={21} />} label="Rutas cerradas" value={report.closedClosures} tone="green" />
        <Metric icon={<Route size={21} />} label="Pendientes" value={report.pendingClosures} />
        <Metric icon={<Banknote size={21} />} label="Cobrado" value={formatMoney(report.totalCollected)} tone="green" />
        <Metric icon={<WifiOff size={21} />} label="Sync pendiente" value={report.pendingSync} tone={report.pendingSync > 0 ? 'amber' : 'green'} />
      </section>
      <section className="responsive-content-grid" style={styles.contentGrid}>
        <Panel title="Liquidaciones recientes">
          <ClosureList closures={report.closures} />
        </Panel>
        <Panel title="Alertas principales">
          <AlertList alerts={report.alerts.slice(0, 6)} />
        </Panel>
      </section>
    </>
  );
}

function SellersContent({ report }: { report: ReturnType<typeof buildOverview> }) {
  return (
    <>
      <section className="responsive-summary-grid" style={styles.metricGrid}>
        <Metric icon={<Users size={21} />} label="Vendedores activos" value={report.sellers.length} />
        <Metric icon={<Store size={21} />} label="Visitas" value={report.completedVisits} />
        <Metric icon={<ShoppingCart size={21} />} label="Ventas" value={report.sales.length} />
        <Metric icon={<Banknote size={21} />} label="Cobrado" value={formatMoney(report.totalCollected)} tone="green" />
      </section>
      <Panel title="Ranking operativo">
        {report.sellers.length === 0 ? <EmptyState text="Todavia no hay actividad de vendedores." /> : (
          <div style={styles.list}>
            {report.sellers.map((seller, index) => (
              <article key={seller.id} style={styles.sellerRow}>
                <span style={styles.rank}>{index + 1}</span>
                <div style={styles.grow}>
                  <h3 style={styles.rowTitle}>{seller.name}</h3>
                  <p style={styles.rowMeta}>{seller.visits} visitas · {seller.sales} ventas · {seller.openClosures} cierres pendientes</p>
                </div>
                <div style={styles.amountBlock}>
                  <strong>{formatMoney(seller.salesAmount)}</strong>
                  <span>{formatMoney(seller.collectedAmount)} cobrado</span>
                </div>
              </article>
            ))}
          </div>
        )}
      </Panel>
    </>
  );
}

function AlertsContent({ report }: { report: ReturnType<typeof buildOverview> }) {
  return (
    <>
      <section className="responsive-summary-grid" style={styles.metricGrid}>
        <Metric icon={<AlertTriangle size={21} />} label="Alertas reales" value={report.blockingAlerts} tone={report.blockingAlerts > 0 ? 'red' : 'green'} />
        <Metric icon={<WifiOff size={21} />} label="Sync tecnico" value={report.pendingSync} tone={report.pendingSync > 0 ? 'amber' : 'green'} />
        <Metric icon={<Package size={21} />} label="Inventario" value={report.inventoryAlerts.length} tone={report.inventoryAlerts.length > 0 ? 'amber' : 'green'} />
        <Metric icon={<Route size={21} />} label="Liquidaciones" value={report.differenceClosures} tone={report.differenceClosures > 0 ? 'red' : 'green'} />
      </section>
      <Panel title="Lista de alertas">
        <AlertList alerts={report.alerts} />
      </Panel>
    </>
  );
}

function SalesContent({ report }: { report: ReturnType<typeof buildOverview> }) {
  return (
    <>
      <section className="responsive-summary-grid" style={styles.metricGrid}>
        <Metric icon={<ShoppingCart size={21} />} label="Ventas" value={report.sales.length} />
        <Metric icon={<Banknote size={21} />} label="Vendido" value={formatMoney(report.totalSales)} />
        <Metric icon={<Banknote size={21} />} label="Cobrado" value={formatMoney(report.totalCollected)} tone="green" />
        <Metric icon={<Package size={21} />} label="Piezas" value={report.piecesSold} />
      </section>
      <Panel title="Ventas recientes">
        {report.sales.length === 0 ? <EmptyState text="Todavia no hay ventas registradas." /> : (
          <div style={styles.list}>
            {report.sales.slice(0, 14).map((sale) => (
              <article key={getIdentity(sale)} style={styles.row}>
                <div>
                  <h3 style={styles.rowTitle}>{getStoreName(sale, report.storeNames)}</h3>
                  <p style={styles.rowMeta}>{getSellerName(readString(sale, ['seller_id', 'seller_operator_id']), report.authProfiles)} · {formatDateTime(readFirstDate(sale, ['sold_at', 'created_at', 'updated_at']) ?? '')}</p>
                </div>
                <strong>{formatMoney(readNumber(sale, ['total', 'amount', 'total_amount']))}</strong>
              </article>
            ))}
          </div>
        )}
      </Panel>
    </>
  );
}

function ChangesContent({ report }: { report: ReturnType<typeof buildOverview> }) {
  return (
    <>
      <section className="responsive-summary-grid" style={styles.metricGrid}>
        <Metric icon={<ClipboardList size={21} />} label="Cambios" value={report.changes.length} />
        <Metric icon={<Package size={21} />} label="Piezas movidas" value={report.changedPieces} />
        <Metric icon={<User size={21} />} label="Vendedores" value={report.changeSellerCount} />
        <Metric icon={<Store size={21} />} label="Tiendas" value={report.changeStoreCount} />
      </section>
      <Panel title="Cambios recientes">
        {report.changes.length === 0 ? <EmptyState text="Todavia no hay cambios registrados." /> : (
          <div style={styles.list}>
            {report.changes.slice(0, 14).map((change) => (
              <article key={getIdentity(change)} style={styles.row}>
                <div>
                  <h3 style={styles.rowTitle}>{getStoreName(change, report.storeNames)}</h3>
                  <p style={styles.rowMeta}>{getSellerName(readString(change, ['seller_id']), report.authProfiles)} · {formatDateTime(readFirstDate(change, ['created_at', 'updated_at']) ?? '')}</p>
                </div>
                <span style={styles.statusPill}>Cambio</span>
              </article>
            ))}
          </div>
        )}
      </Panel>
    </>
  );
}

function ClosureList({ closures }: { closures: DailyClosureCandidate[] }) {
  if (closures.length === 0) return <EmptyState text="No hay liquidaciones para mostrar." />;
  return (
    <div style={styles.list}>
      {closures.slice(0, 8).map((closure) => (
        <Link key={closure.closureId} to={`/liquidaciones/${closure.closureId}`} style={styles.rowLink}>
          <div>
            <h3 style={styles.rowTitle}>{closure.routeLabel}</h3>
            <p style={styles.rowMeta}>{closure.sellerName} · {closure.visits.visited}/{closure.visits.assigned} tiendas</p>
          </div>
          <span style={closure.status === 'closed' ? styles.greenPill : closure.status === 'with_differences' ? styles.redPill : styles.statusPill}>
            {closure.status === 'closed' ? 'Cerrada' : closure.status === 'with_differences' ? 'Revisar' : 'Pendiente'}
          </span>
        </Link>
      ))}
    </div>
  );
}

function AlertList({ alerts }: { alerts: Array<{ key: string; title: string; description: string; tone: 'red' | 'amber' }> }) {
  if (alerts.length === 0) {
    return (
      <div style={styles.readyState}>
        <CheckCircle2 size={22} />
        <span>Sin alertas pendientes.</span>
      </div>
    );
  }
  return (
    <div style={styles.list}>
      {alerts.map((alert) => (
        <article key={alert.key} style={alert.tone === 'red' ? styles.alertRed : styles.alertAmber}>
          <AlertTriangle size={21} />
          <div>
            <h3 style={styles.alertTitle}>{alert.title}</h3>
            <p style={styles.alertDescription}>{alert.description}</p>
          </div>
        </article>
      ))}
    </div>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section style={styles.panel}>
      <h2 style={styles.panelTitle}>{title}</h2>
      {children}
    </section>
  );
}

function Metric({ icon, label, value, tone = 'blue' }: { icon: React.ReactNode; label: string; value: string | number; tone?: 'blue' | 'green' | 'amber' | 'red' }) {
  return (
    <article style={styles.metricCard}>
      <div style={{ ...styles.metricIcon, ...metricTone[tone] }}>{icon}</div>
      <div>
        <p style={styles.metricLabel}>{label}</p>
        <strong style={styles.metricValue}>{value}</strong>
      </div>
    </article>
  );
}

function EmptyState({ text }: { text: string }) {
  return <div style={styles.emptyState}>{text}</div>;
}

function buildOverview(data: OverviewData) {
  const reportDate = getOperationalReportDate(data);
  const sales = data.sales.filter((sale) => isSameLocalDay(readFirstDate(sale, ['sold_at', 'created_at', 'updated_at']), reportDate));
  const payments = data.payments.filter((payment) => isSameLocalDay(readFirstDate(payment, ['paid_at', 'created_at', 'updated_at']), reportDate));
  const visits = data.visits.filter((visit) => isSameLocalDay(readFirstDate(visit, ['finished_at', 'ended_at', 'departure_at', 'created_at']), reportDate));
  const changes = data.changes.filter((change) => isSameLocalDay(readFirstDate(change, ['created_at', 'updated_at']), reportDate));
  const saleIds = new Set(sales.flatMap(sale => [sale.id, sale.local_id, sale.remote_id].filter(Boolean).map(String)));
  const saleItems = data.saleItems.filter((item) => saleIds.has(readString(item, ['sale_id'])));
  const changeIds = new Set(changes.map(getIdentity).filter(Boolean));
  const changeItems = data.changeItems.filter((item) => changeIds.has(readString(item, ['change_id'])));
  const storeNames = new Map<string, string>();
  const productNames = new Map(data.products.map((product) => [getIdentity(product), readString(product, ['name']) || 'Producto sin nombre']));
  const closures = [...data.closures].sort((a, b) => getClosureTime(b) - getClosureTime(a));
  const syncErrors = data.syncQueue.filter((record) => record.status === 'error');
  const inventoryAlerts = data.inventory
    .map((item) => {
      const quantity = readNumber(item, ['quantity', 'stock', 'current_stock', 'available_quantity']);
      const productId = readString(item, ['product_id']);
      return {
        key: getIdentity(item) || `${productId}-${quantity}`,
        title: productNames.get(productId) ?? 'Producto sin nombre',
        description: quantity < 0 ? `Inventario negativo: ${quantity}` : 'Sin piezas disponibles en inventario local.',
        tone: 'amber' as const,
      };
    })
    .filter((item) => readNumber(data.inventory.find((row) => (getIdentity(row) || `${readString(row, ['product_id'])}-${readNumber(row, ['quantity', 'stock', 'current_stock', 'available_quantity'])}`) === item.key) ?? {}, ['quantity', 'stock', 'current_stock', 'available_quantity']) <= 0);

  const differenceAlerts = closures.flatMap((closure) =>
    closure.differences
      .filter((difference) => difference.type !== 'sync')
      .map((difference, index) => ({
        key: `${closure.closureId}-${difference.code}-${index}`,
        title: closure.routeLabel,
        description: difference.message,
        tone: 'red' as const,
      })),
  );

  const syncAlerts = syncErrors.slice(0, 8).map((record) => ({
    key: `sync-${record.id ?? record.localId}`,
    title: getSyncRecordTitle(record),
    description: 'No se ha podido subir al servidor. La informacion local sigue guardada.',
    tone: 'amber' as const,
  }));

  return {
    authProfiles: data.authProfiles,
    storeNames,
    closures,
    sales,
    payments,
    visits,
    changes,
    totalSales: sumBy(sales, ['total', 'amount', 'total_amount']),
    totalCollected: sumBy(payments, ['amount', 'total', 'paid_amount']),
    piecesSold: sumBy(saleItems, ['quantity']),
    changedPieces: sumBy(changeItems, ['quantity', 'delivered_quantity', 'received_quantity']),
    changeSellerCount: new Set(changes.map((change) => readString(change, ['seller_id'])).filter(Boolean)).size,
    changeStoreCount: new Set(changes.map((change) => readString(change, ['store_id'])).filter(Boolean)).size,
    completedVisits: visits.filter(isFinishedVisit).length,
    closedClosures: closures.filter((closure) => closure.status === 'closed').length,
    pendingClosures: closures.filter((closure) => closure.status !== 'closed').length,
    differenceClosures: closures.filter((closure) => closure.status === 'with_differences').length,
    pendingSync: data.syncQueue.filter((record) => ['pending', 'syncing', 'waiting_for_dependency', 'error'].includes(record.status)).length,
    blockingAlerts: differenceAlerts.length,
    inventoryAlerts,
    alerts: [...differenceAlerts, ...inventoryAlerts, ...syncAlerts],
    sellers: buildSellerSummaries(sales, payments, visits, closures, data.authProfiles),
    reportDate,
  };
}

function buildSellerSummaries(sales: LocalRecord[], payments: LocalRecord[], visits: LocalRecord[], closures: DailyClosureCandidate[], authProfiles: LocalRecord[]): SellerSummary[] {
  const sellers = new Map<string, SellerSummary>();
  const ensure = (sellerId: string) => {
    const id = sellerId || 'sin-vendedor';
    const existing = sellers.get(id);
    if (existing) return existing;
    const summary = { id, name: getSellerName(id, authProfiles), visits: 0, sales: 0, salesAmount: 0, collectedAmount: 0, openClosures: 0 };
    sellers.set(id, summary);
    return summary;
  };

  sales.forEach((sale) => {
    const current = ensure(readString(sale, ['seller_id', 'seller_operator_id']));
    current.sales += 1;
    current.salesAmount += readNumber(sale, ['total', 'amount', 'total_amount']);
  });
  payments.forEach((payment) => {
    ensure(readString(payment, ['seller_id'])).collectedAmount += readNumber(payment, ['amount', 'total', 'paid_amount']);
  });
  visits.filter(isFinishedVisit).forEach((visit) => {
    ensure(readString(visit, ['seller_id'])).visits += 1;
  });
  closures.filter((closure) => closure.status !== 'closed').forEach((closure) => {
    ensure(closure.sellerId).openClosures += 1;
  });

  return [...sellers.values()].sort((a, b) => b.salesAmount - a.salesAmount || b.visits - a.visits);
}

function getHeroValue(kind: PageKind, report: ReturnType<typeof buildOverview>) {
  if (kind === 'sales') return formatMoney(report.totalSales);
  if (kind === 'changes') return report.changes.length;
  if (kind === 'sellers') return report.sellers.length;
  if (kind === 'alerts') return report.alerts.length;
  return `${report.closedClosures}/${report.closures.length}`;
}

function getHeroText(kind: PageKind, report: ReturnType<typeof buildOverview>) {
  const date = formatDate(report.reportDate);
  if (kind === 'sales') return `Ventas registradas el ${date}.`;
  if (kind === 'changes') return `Cambios registrados el ${date}.`;
  if (kind === 'sellers') return `Vendedores con actividad el ${date}.`;
  if (kind === 'alerts') return report.alerts.length > 0 ? 'Hay puntos por revisar antes de cerrar el dia.' : 'No hay alertas pendientes.';
  return `Liquidaciones cerradas contra rutas detectadas en la jornada del ${date}.`;
}

function getOperationalReportDate(data: OverviewData) {
  const dateValues = [
    ...data.closures.flatMap((closure) => [closure.closedAt, closure.finishedAt, closure.startedAt]),
    ...data.sales.map((sale) => readFirstDate(sale, ['sold_at', 'created_at', 'updated_at'])),
    ...data.payments.map((payment) => readFirstDate(payment, ['paid_at', 'created_at', 'updated_at'])),
    ...data.visits.map((visit) => readFirstDate(visit, ['finished_at', 'ended_at', 'departure_at', 'created_at'])),
  ];
  const dates = dateValues.map((value) => (value ? new Date(value) : null)).filter((date): date is Date => date !== null && !Number.isNaN(date.getTime()));
  return dates.sort((a, b) => b.getTime() - a.getTime())[0] ?? new Date();
}

function getClosureTime(closure: DailyClosureCandidate) {
  return new Date(closure.closedAt ?? closure.finishedAt ?? closure.startedAt ?? 0).getTime();
}

function isFinishedVisit(record: LocalRecord) {
  return ['venta_realizada', 'sin_venta', 'tienda_cerrada', 'completed', 'finalizada', 'cerrada'].includes(readString(record, ['status']).toLowerCase());
}

function isSameLocalDay(value: string | null, targetDate: Date) {
  if (!value) return false;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return false;
  return date.getFullYear() === targetDate.getFullYear() && date.getMonth() === targetDate.getMonth() && date.getDate() === targetDate.getDate();
}

function getStoreName(record: LocalRecord, stores: Map<string, string>) {
  return stores.get(readString(record, ['store_id'])) ?? (readString(record, ['store_name', 'prospect_name']) || 'Tienda sin nombre');
}

function getSellerName(sellerId: string, authProfiles: LocalRecord[]) {
  const profile = authProfiles.find((entry) => readString(entry, ['user_id']) === sellerId);
  const payload = (profile?.profile && typeof profile.profile === 'object' ? profile.profile : {}) as LocalRecord;
  return readString(payload, ['full_name', 'name', 'display_name', 'email']) || shortId(sellerId);
}

function readFirstDate(record: LocalRecord, keys: string[]) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return null;
}

function readString(record: LocalRecord | null | undefined, keys: string[]) {
  if (!record) return '';
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value;
    if (typeof value === 'number') return String(value);
  }
  return '';
}

function readNumber(record: LocalRecord, keys: string[]) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() !== '') {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return 0;
}

function sumBy(records: LocalRecord[], keys: string[]) {
  return records.reduce((total, record) => total + readNumber(record, keys), 0);
}

function getIdentity(record: LocalRecord) {
  return readString(record, ['local_id', 'id', 'remote_id']);
}

function shortId(value: string) {
  return value.length > 12 ? `${value.slice(0, 6)}...${value.slice(-4)}` : value || 'Sin dato';
}

function formatMoney(value: number) {
  return new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(value);
}

function formatDate(value: Date) {
  return new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium' }).format(value);
}

function formatDateTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Sin fecha';
  return new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

const metricTone: Record<'blue' | 'green' | 'amber' | 'red', CSSProperties> = {
  blue: { background: '#eff6ff', color: '#2563eb' },
  green: { background: '#ecfdf3', color: '#16a34a' },
  amber: { background: '#fffbeb', color: '#d97706' },
  red: { background: '#fef2f2', color: '#b91c1c' },
};

const styles: Record<string, CSSProperties> = {
  page: { display: 'grid', gap: 22, padding: '28px 32px 44px' },
  header: { alignItems: 'flex-start', borderBottom: '1px solid #d8e0ea', display: 'flex', gap: 20, justifyContent: 'space-between', paddingBottom: 22 },
  kicker: { color: '#5ee7a8', fontSize: 14, fontWeight: 900, letterSpacing: 0, margin: '0 0 6px', textTransform: 'uppercase' },
  title: { color: '#06162c', fontSize: 42, lineHeight: 1.08, margin: 0 },
  subtitle: { color: '#526783', fontSize: 21, lineHeight: 1.35, margin: '8px 0 0' },
  secondaryButton: { alignItems: 'center', background: '#ffffff', border: '1px solid #cbd6e5', borderRadius: 8, color: '#06162c', cursor: 'pointer', display: 'inline-flex', fontSize: 18, fontWeight: 900, gap: 10, minHeight: 52, padding: '0 18px' },
  errorBox: { alignItems: 'center', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, color: '#991b1b', display: 'flex', fontSize: 18, fontWeight: 800, gap: 12, padding: 16 },
  segmentedControl: { background: '#ffffff', border: '1px solid #d8e0ea', borderRadius: 8, display: 'grid', gap: 6, gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', padding: 6 },
  segmentButton: { background: 'transparent', border: 'none', borderRadius: 8, color: '#06162c', cursor: 'pointer', fontSize: 18, fontWeight: 900, minHeight: 50, padding: '0 16px' },
  segmentActive: { background: '#17365f', border: 'none', borderRadius: 8, color: '#ffffff', cursor: 'pointer', fontSize: 18, fontWeight: 900, minHeight: 50, padding: '0 16px' },
  hero: { alignItems: 'center', background: 'linear-gradient(135deg, #eefcf5 0%, #eff6ff 100%)', border: '1px solid #bbf7d0', borderRadius: 8, display: 'flex', gap: 18, padding: 24 },
  heroIcon: { alignItems: 'center', background: '#ffffff', borderRadius: 8, color: '#17365f', display: 'flex', height: 64, justifyContent: 'center', width: 64 },
  heroTitle: { color: '#06162c', fontSize: 42, lineHeight: 1, margin: 0 },
  heroText: { color: '#526783', fontSize: 19, margin: '7px 0 0' },
  metricGrid: { display: 'grid', gap: 14, gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' },
  metricCard: { alignItems: 'center', background: '#ffffff', border: '1px solid #d8e0ea', borderRadius: 8, display: 'flex', gap: 14, minHeight: 92, padding: 18 },
  metricIcon: { alignItems: 'center', borderRadius: 8, display: 'flex', height: 44, justifyContent: 'center', width: 44 },
  metricLabel: { color: '#526783', fontSize: 15, fontWeight: 700, margin: '0 0 5px' },
  metricValue: { color: '#06162c', fontSize: 23, lineHeight: 1.1 },
  contentGrid: { display: 'grid', gap: 18, gridTemplateColumns: 'minmax(0, 1fr) minmax(360px, 0.8fr)' },
  panel: { background: '#ffffff', border: '1px solid #d8e0ea', borderRadius: 8, padding: 20 },
  panelTitle: { color: '#06162c', fontSize: 24, lineHeight: 1.1, margin: '0 0 16px' },
  list: { display: 'grid', gap: 10 },
  row: { alignItems: 'center', border: '1px solid #e3eaf3', borderRadius: 8, display: 'flex', gap: 14, justifyContent: 'space-between', padding: 16 },
  rowLink: { alignItems: 'center', border: '1px solid #e3eaf3', borderRadius: 8, color: 'inherit', display: 'flex', gap: 14, justifyContent: 'space-between', padding: 16, textDecoration: 'none' },
  sellerRow: { alignItems: 'center', border: '1px solid #e3eaf3', borderRadius: 8, display: 'flex', gap: 14, padding: 16 },
  rank: { alignItems: 'center', background: '#eff6ff', borderRadius: 8, color: '#2563eb', display: 'flex', fontSize: 18, fontWeight: 900, height: 42, justifyContent: 'center', width: 42 },
  grow: { flex: 1 },
  rowTitle: { color: '#06162c', fontSize: 20, fontWeight: 900, lineHeight: 1.15, margin: 0 },
  rowMeta: { color: '#526783', fontSize: 16, margin: '5px 0 0' },
  amountBlock: { display: 'grid', gap: 4, textAlign: 'right' },
  statusPill: { background: '#fef3c7', borderRadius: 999, color: '#b45309', fontSize: 13, fontWeight: 900, padding: '6px 10px', textTransform: 'uppercase' },
  greenPill: { background: '#dcfce7', borderRadius: 999, color: '#15803d', fontSize: 13, fontWeight: 900, padding: '6px 10px', textTransform: 'uppercase' },
  redPill: { background: '#fee2e2', borderRadius: 999, color: '#b91c1c', fontSize: 13, fontWeight: 900, padding: '6px 10px', textTransform: 'uppercase' },
  alertRed: { alignItems: 'flex-start', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, color: '#991b1b', display: 'flex', gap: 12, padding: 14 },
  alertAmber: { alignItems: 'flex-start', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 8, color: '#92400e', display: 'flex', gap: 12, padding: 14 },
  alertTitle: { fontSize: 18, lineHeight: 1.15, margin: 0 },
  alertDescription: { color: 'inherit', fontSize: 16, lineHeight: 1.35, margin: '4px 0 0' },
  readyState: { alignItems: 'center', background: '#ecfdf3', border: '1px solid #bbf7d0', borderRadius: 8, color: '#166534', display: 'flex', fontSize: 18, fontWeight: 800, gap: 10, padding: 18 },
  emptyState: { alignItems: 'center', border: '1px dashed #cbd6e5', borderRadius: 8, color: '#526783', display: 'flex', fontSize: 18, justifyContent: 'center', minHeight: 150, padding: 20, textAlign: 'center' },
  footerNote: { color: '#526783', fontSize: 14, margin: 0, textAlign: 'right' },
};
