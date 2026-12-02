import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Banknote,
  BarChart3,
  CheckCircle2,
  ClipboardCheck,
  Package,
  RefreshCw,
  Route,
  ShoppingCart,
  Store,
  User,
  WifiOff,
} from 'lucide-react';
import { getDailyClosureCandidatesForSupervisor, type DailyClosureCandidate } from '@/domain/routes/routeClosure';
import { canonicalCommercialRows } from '@/domain/seller-operation/journeyPeriod';
import { refreshAccessibleSellerActivity } from '@/lib/offline/sharedCommercialData';
import { offlineDb } from '@/lib/offline/db';
import { RoleGate } from '@/features/auth/RoleGate';

type LocalRecord = Record<string, unknown>;

type ReportData = {
  closures: DailyClosureCandidate[];
  sales: LocalRecord[];
  saleItems: LocalRecord[];
  payments: LocalRecord[];
  visits: LocalRecord[];
  changes: LocalRecord[];
  inventory: LocalRecord[];
  products: LocalRecord[];
  authProfiles: LocalRecord[];
  syncQueue: LocalRecord[];
  generatedAt: string;
};

type SellerReport = {
  sellerId: string;
  sellerName: string;
  salesAmount: number;
  collectedAmount: number;
  visits: number;
  salesCount: number;
};

const EMPTY_DATA: ReportData = {
  closures: [],
  sales: [],
  saleItems: [],
  payments: [],
  visits: [],
  changes: [],
  inventory: [],
  products: [],
  authProfiles: [],
  syncQueue: [],
  generatedAt: new Date().toISOString(),
};

export function OperationalReports() {
  return <RoleGate allow={['Administrador','Supervisor']} fallback={<section className="page"><h1>Sin acceso a reportes</h1></section>}><FinancialReports/></RoleGate>;
}

function FinancialReports() {
  const [data, setData] = useState<ReportData>(EMPTY_DATA);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void loadReports();
  }, []);

  async function loadReports() {
    setLoading(true);
    setError(null);
    try {
      await refreshAccessibleSellerActivity().catch(err => console.warn('[ReportsPage] using cached activity', err));
      const [closures, sales, saleItems, payments, visits, changes, inventory, products, authProfiles, syncQueue] = await Promise.all([
        getDailyClosureCandidatesForSupervisor(),
        offlineDb.sales.toArray() as Promise<LocalRecord[]>,
        offlineDb.saleItems.toArray() as Promise<LocalRecord[]>,
        offlineDb.payments.toArray() as Promise<LocalRecord[]>,
        offlineDb.visits.toArray() as Promise<LocalRecord[]>,
        offlineDb.changes.toArray() as Promise<LocalRecord[]>,
        offlineDb.inventory.toArray() as Promise<LocalRecord[]>,
        offlineDb.products.toArray() as Promise<LocalRecord[]>,
        offlineDb.authProfiles.toArray() as Promise<LocalRecord[]>,
        offlineDb.syncQueue.toArray() as Promise<LocalRecord[]>,
      ]);

      setData({
        closures,
        sales: canonicalCommercialRows(sales),
        saleItems: canonicalCommercialRows(saleItems),
        payments,
        visits,
        changes,
        inventory,
        products,
        authProfiles,
        syncQueue,
        generatedAt: new Date().toISOString(),
      });
    } catch (err) {
      console.error('[ReportsPage] load failed', err);
      setError('No se pudieron cargar los reportes locales.');
    } finally {
      setLoading(false);
    }
  }

  const report = useMemo(() => buildReport(data), [data]);

  return (
    <main className="financial-reports-page" style={styles.page}>
      <header className="responsive-header" style={styles.header}>
        <div>
          <p style={styles.kicker}>REPORTES</p>
          <h1 style={styles.title}>Resumen operativo</h1>
          <p style={styles.subtitle}>Ventas, cobros, liquidaciones e inventario del dia con datos locales.</p>
        </div>
        <button style={styles.refreshButton} onClick={loadReports} disabled={loading}>
          <RefreshCw size={22} />
          {loading ? 'Actualizando' : 'Actualizar'}
        </button>
      </header>

      {error ? (
        <section style={styles.errorBox}>
          <AlertTriangle size={22} />
          <div>
            <strong>No se pudo actualizar</strong>
            <p style={styles.mutedText}>{error}</p>
          </div>
        </section>
      ) : null}

      <section className="responsive-report-hero" style={styles.hero}>
        <div>
          <p style={styles.kicker}>JORNADA</p>
          <h2 style={styles.heroTitle}>{formatMoney(report.totalSales)}</h2>
          <p style={styles.subtitle}>Vendido registrado el {formatDate(report.reportDate)}</p>
        </div>
        <div style={styles.heroGrid}>
          <Metric icon={<Banknote size={20} />} label="Cobrado" value={formatMoney(report.totalCollected)} tone="green" />
          <Metric icon={<ClipboardCheck size={20} />} label="Liquidaciones cerradas" value={report.closedToday} />
          <Metric icon={<Store size={20} />} label="Visitas realizadas" value={report.visitsToday} />
          <Metric icon={<ShoppingCart size={20} />} label="Piezas vendidas" value={report.piecesSold} />
        </div>
      </section>

      <section className="responsive-summary-grid" style={styles.metricGrid}>
        <Metric icon={<Route size={21} />} label="Pendientes de liquidar" value={report.pendingClosures} tone={report.pendingClosures > 0 ? 'amber' : 'green'} />
        <Metric icon={<AlertTriangle size={21} />} label="Con diferencias reales" value={report.blockedClosures} tone={report.blockedClosures > 0 ? 'red' : 'green'} />
        <Metric icon={<Package size={21} />} label="Alertas de inventario" value={report.inventoryAlerts.length} tone={report.inventoryAlerts.length > 0 ? 'amber' : 'green'} />
        <Metric icon={<WifiOff size={21} />} label="Pendientes de sincronizar" value={report.pendingSync} tone={report.pendingSync > 0 ? 'amber' : 'green'} />
      </section>

      <section className="responsive-content-grid" style={styles.contentGrid}>
        <Panel title="Rutas y liquidaciones" icon={<ClipboardCheck size={22} />}>
          {report.routes.length === 0 ? (
            <EmptyState text="Todavia no hay rutas para reportar." />
          ) : (
            <div style={styles.list}>
              {report.routes.map((closure) => (
                <Link key={closure.closureId} to={`/liquidaciones/${closure.closureId}`} style={styles.routeRow}>
                  <div>
                    <div style={styles.rowTitle}>{closure.routeLabel}</div>
                    <div style={styles.rowMeta}>{closure.sellerName} · {closure.visits.visited}/{closure.visits.assigned} tiendas</div>
                  </div>
                  <div style={styles.rowRight}>
                    <span style={getStatusPillStyle(closure.status)}>{getStatusLabel(closure.status)}</span>
                    <strong>{formatMoney(closure.money.registeredPayments)}</strong>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </Panel>

        <Panel title="Vendedores" icon={<User size={22} />}>
          {report.sellers.length === 0 ? (
            <EmptyState text="Sin actividad de vendedores hoy." />
          ) : (
            <div style={styles.list}>
              {report.sellers.map((seller, index) => (
                <div key={seller.sellerId} style={styles.sellerRow}>
                  <div style={styles.rank}>{index + 1}</div>
                  <div style={styles.grow}>
                    <div style={styles.rowTitle}>{seller.sellerName}</div>
                    <div style={styles.rowMeta}>{seller.visits} visitas · {seller.salesCount} ventas</div>
                  </div>
                  <div style={styles.amountBlock}>
                    <strong>{formatMoney(seller.salesAmount)}</strong>
                    <span>{formatMoney(seller.collectedAmount)} cobrado</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel title="Inventario" icon={<Package size={22} />}>
          {report.inventoryAlerts.length === 0 ? (
            <div style={styles.readyState}>
              <CheckCircle2 size={22} />
              <span>Inventario sin alertas locales.</span>
            </div>
          ) : (
            <div style={styles.list}>
              {report.inventoryAlerts.slice(0, 6).map((item) => (
                <div key={item.key} style={styles.warningRow}>
                  <AlertTriangle size={20} />
                  <div>
                    <strong>{item.name}</strong>
                    <p style={styles.mutedText}>{item.message}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel title="Sincronizacion" icon={<WifiOff size={22} />}>
          {report.pendingSync === 0 ? (
            <div style={styles.readyState}>
              <CheckCircle2 size={22} />
              <span>Todo lo local esta al dia.</span>
            </div>
          ) : (
            <div style={styles.syncSummary}>
              <strong>{report.pendingSync}</strong>
              <span>movimientos pendientes o con advertencia tecnica.</span>
              <p style={styles.mutedText}>No significa que la operacion este mal; sirve para saber que falta subir al servidor.</p>
            </div>
          )}
        </Panel>
      </section>

      <p style={styles.footerNote}>Ultima actualizacion: {formatDateTime(data.generatedAt)}</p>
    </main>
  );
}

function Metric({ icon, label, value, tone = 'blue' }: { icon: React.ReactNode; label: string; value: string | number; tone?: 'blue' | 'green' | 'amber' | 'red' }) {
  return (
    <article style={styles.metricCard}>
      <div style={{ ...styles.metricIcon, ...toneStyles[tone] }}>{icon}</div>
      <div>
        <p style={styles.metricLabel}>{label}</p>
        <strong style={styles.metricValue}>{value}</strong>
      </div>
    </article>
  );
}

function Panel({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <section style={styles.panel}>
      <header style={styles.panelHeader}>
        {icon}
        <h2 style={styles.panelTitle}>{title}</h2>
      </header>
      {children}
    </section>
  );
}

function EmptyState({ text }: { text: string }) {
  return <div style={styles.emptyState}>{text}</div>;
}

function buildReport(data: ReportData) {
  const reportDate = getOperationalReportDate(data);
  const todaySales = data.sales.filter((sale) => isSameLocalDay(readFirstDate(sale, ['sold_at', 'created_at', 'updated_at']), reportDate));
  const todayPayments = data.payments.filter((payment) => isSameLocalDay(readFirstDate(payment, ['paid_at', 'created_at', 'updated_at']), reportDate));
  const todayVisits = data.visits.filter((visit) => isSameLocalDay(readFirstDate(visit, ['finished_at', 'ended_at', 'departure_at', 'created_at']), reportDate) && isFinishedVisit(visit));
  const todayChanges = data.changes.filter((change) => isSameLocalDay(readFirstDate(change, ['created_at', 'updated_at']), reportDate));
  const todaySaleIds = new Set(todaySales.map((sale) => getIdentity(sale)).filter(Boolean));
  const todaySaleItems = data.saleItems.filter((item) => todaySaleIds.has(readString(item, ['sale_id'])));
  const totalSales = sumBy(todaySales, ['total', 'amount', 'total_amount']);
  const totalCollected = sumBy(todayPayments, ['amount', 'total', 'paid_amount']);
  const routes = [...data.closures]
    .sort((a, b) => getSortDate(b).getTime() - getSortDate(a).getTime())
    .slice(0, 8);
  const closedToday = data.closures.filter((closure) => closure.status === 'closed' && isSameLocalDay(closure.closedAt ?? closure.finishedAt, reportDate)).length;
  const pendingClosures = data.closures.filter((closure) => closure.status !== 'closed').length;
  const blockedClosures = data.closures.filter((closure) => closure.differences.some((difference) => difference.type !== 'sync')).length;
  const pendingSync = data.syncQueue.filter((record) => ['pending', 'syncing', 'waiting_for_dependency', 'error'].includes(readString(record, ['status']))).length;

  return {
    totalSales,
    totalCollected,
    visitsToday: todayVisits.length,
    changesToday: todayChanges.length,
    piecesSold: sumBy(todaySaleItems, ['quantity']),
    closedToday,
    pendingClosures,
    blockedClosures,
    pendingSync,
    reportDate,
    routes,
    sellers: buildSellerReports(todaySales, todayPayments, todayVisits, data.authProfiles),
    inventoryAlerts: buildInventoryAlerts(data.inventory, data.products),
  };
}

function getOperationalReportDate(data: ReportData) {
  const dateValues = [
    ...data.closures.flatMap((closure) => [closure.closedAt, closure.finishedAt, closure.startedAt]),
    ...data.sales.map((sale) => readFirstDate(sale, ['sold_at', 'created_at', 'updated_at'])),
    ...data.payments.map((payment) => readFirstDate(payment, ['paid_at', 'created_at', 'updated_at'])),
    ...data.visits.map((visit) => readFirstDate(visit, ['finished_at', 'ended_at', 'departure_at', 'created_at'])),
  ];
  const dates = dateValues
    .map((value) => (value ? new Date(value) : null))
    .filter((date): date is Date => date !== null && !Number.isNaN(date.getTime()));
  if (dates.length === 0) return new Date();
  return dates.sort((a, b) => b.getTime() - a.getTime())[0];
}

function buildSellerReports(sales: LocalRecord[], payments: LocalRecord[], visits: LocalRecord[], authProfiles: LocalRecord[]): SellerReport[] {
  const bySeller = new Map<string, SellerReport>();

  for (const sale of sales) {
    const sellerId = readString(sale, ['seller_id', 'seller_operator_id', 'user_id']) || 'sin-vendedor';
    const current = ensureSellerReport(bySeller, sellerId, authProfiles);
    current.salesAmount += readNumber(sale, ['total', 'amount', 'total_amount']);
    current.salesCount += 1;
  }

  for (const payment of payments) {
    const sellerId = readString(payment, ['seller_id', 'user_id']) || 'sin-vendedor';
    ensureSellerReport(bySeller, sellerId, authProfiles).collectedAmount += readNumber(payment, ['amount', 'total', 'paid_amount']);
  }

  for (const visit of visits) {
    const sellerId = readString(visit, ['seller_id', 'user_id']) || 'sin-vendedor';
    ensureSellerReport(bySeller, sellerId, authProfiles).visits += 1;
  }

  return Array.from(bySeller.values())
    .sort((a, b) => b.salesAmount - a.salesAmount || b.collectedAmount - a.collectedAmount)
    .slice(0, 6);
}

function ensureSellerReport(bySeller: Map<string, SellerReport>, sellerId: string, authProfiles: LocalRecord[]) {
  const existing = bySeller.get(sellerId);
  if (existing) return existing;
  const report: SellerReport = {
    sellerId,
    sellerName: getSellerName(sellerId, authProfiles),
    salesAmount: 0,
    collectedAmount: 0,
    visits: 0,
    salesCount: 0,
  };
  bySeller.set(sellerId, report);
  return report;
}

function buildInventoryAlerts(inventory: LocalRecord[], products: LocalRecord[]) {
  const productNames = new Map(products.map((product) => [getIdentity(product), readString(product, ['name']) || 'Producto sin nombre']));
  return inventory
    .map((item) => {
      const quantity = readNumber(item, ['quantity', 'stock', 'current_stock', 'available_quantity']);
      const productId = readString(item, ['product_id']);
      return {
        key: getIdentity(item) || `${productId}-${quantity}`,
        name: productNames.get(productId) ?? 'Producto sin nombre',
        quantity,
        message: quantity < 0 ? `Inventario negativo: ${quantity}` : `Sin piezas disponibles en inventario local.`,
      };
    })
    .filter((item) => item.quantity <= 0)
    .slice(0, 12);
}

function getSellerName(sellerId: string, authProfiles: LocalRecord[]) {
  const profile = authProfiles.find((entry) => readString(entry, ['user_id']) === sellerId);
  const profilePayload = (profile?.profile && typeof profile.profile === 'object' ? profile.profile : {}) as LocalRecord;
  return readString(profilePayload, ['full_name', 'name', 'display_name', 'email']) || shortId(sellerId);
}

function getStatusLabel(status: DailyClosureCandidate['status']) {
  if (status === 'closed') return 'Cerrada';
  if (status === 'ready_to_close') return 'Lista';
  if (status === 'with_differences') return 'Revisar';
  return 'Pendiente';
}

function getStatusPillStyle(status: DailyClosureCandidate['status']): CSSProperties {
  if (status === 'closed') return { ...styles.pill, ...styles.pillGreen };
  if (status === 'ready_to_close') return { ...styles.pill, ...styles.pillBlue };
  if (status === 'with_differences') return { ...styles.pill, ...styles.pillRed };
  return { ...styles.pill, ...styles.pillAmber };
}

function getSortDate(closure: DailyClosureCandidate) {
  return new Date(closure.closedAt ?? closure.finishedAt ?? closure.startedAt ?? 0);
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

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

function formatDate(value: Date) {
  return new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium' }).format(value);
}

const toneStyles: Record<'blue' | 'green' | 'amber' | 'red', CSSProperties> = {
  blue: { background: '#eff6ff', color: '#2563eb' },
  green: { background: '#ecfdf3', color: '#16a34a' },
  amber: { background: '#fffbeb', color: '#d97706' },
  red: { background: '#fef2f2', color: '#b91c1c' },
};

const styles: Record<string, CSSProperties> = {
  page: {
    display: 'grid',
    gap: 22,
    padding: '28px 32px 44px',
  },
  header: {
    alignItems: 'flex-start',
    borderBottom: '1px solid #d8e0ea',
    display: 'flex',
    gap: 20,
    justifyContent: 'space-between',
    paddingBottom: 22,
  },
  kicker: {
    color: '#5ee7a8',
    fontSize: 14,
    fontWeight: 900,
    letterSpacing: 0,
    margin: '0 0 6px',
    textTransform: 'uppercase',
  },
  title: {
    color: '#06162c',
    fontSize: 42,
    lineHeight: 1.08,
    margin: 0,
  },
  subtitle: {
    color: '#526783',
    fontSize: 21,
    lineHeight: 1.35,
    margin: '8px 0 0',
  },
  refreshButton: {
    alignItems: 'center',
    background: '#ffffff',
    border: '1px solid #cbd6e5',
    borderRadius: 8,
    color: '#06162c',
    cursor: 'pointer',
    display: 'inline-flex',
    fontSize: 19,
    fontWeight: 800,
    gap: 10,
    minHeight: 50,
    padding: '0 18px',
  },
  errorBox: {
    alignItems: 'center',
    background: '#fef2f2',
    border: '1px solid #fecaca',
    borderRadius: 8,
    color: '#991b1b',
    display: 'flex',
    gap: 14,
    padding: 18,
  },
  hero: {
    alignItems: 'center',
    background: 'linear-gradient(135deg, #eefcf5 0%, #eff6ff 100%)',
    border: '1px solid #bbf7d0',
    borderRadius: 8,
    display: 'grid',
    gap: 24,
    gridTemplateColumns: 'minmax(260px, 0.85fr) minmax(420px, 1.4fr)',
    padding: 28,
  },
  heroTitle: {
    color: '#06162c',
    fontSize: 50,
    lineHeight: 1,
    margin: 0,
  },
  heroGrid: {
    display: 'grid',
    gap: 14,
    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  },
  metricGrid: {
    display: 'grid',
    gap: 14,
    gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
  },
  metricCard: {
    alignItems: 'center',
    background: '#ffffff',
    border: '1px solid #d8e0ea',
    borderRadius: 8,
    display: 'flex',
    gap: 14,
    minHeight: 94,
    padding: 18,
  },
  metricIcon: {
    alignItems: 'center',
    borderRadius: 8,
    display: 'flex',
    height: 44,
    justifyContent: 'center',
    width: 44,
  },
  metricLabel: {
    color: '#526783',
    fontSize: 15,
    fontWeight: 700,
    margin: '0 0 5px',
  },
  metricValue: {
    color: '#06162c',
    fontSize: 24,
    lineHeight: 1.1,
  },
  contentGrid: {
    display: 'grid',
    gap: 18,
    gridTemplateColumns: 'minmax(0, 1.15fr) minmax(360px, 0.85fr)',
  },
  panel: {
    background: '#ffffff',
    border: '1px solid #d8e0ea',
    borderRadius: 8,
    minHeight: 230,
    padding: 20,
  },
  panelHeader: {
    alignItems: 'center',
    color: '#06162c',
    display: 'flex',
    gap: 10,
    marginBottom: 16,
  },
  panelTitle: {
    fontSize: 24,
    lineHeight: 1.1,
    margin: 0,
  },
  list: {
    display: 'grid',
    gap: 10,
  },
  routeRow: {
    alignItems: 'center',
    border: '1px solid #e3eaf3',
    borderRadius: 8,
    color: 'inherit',
    display: 'flex',
    gap: 16,
    justifyContent: 'space-between',
    padding: 16,
    textDecoration: 'none',
  },
  sellerRow: {
    alignItems: 'center',
    border: '1px solid #e3eaf3',
    borderRadius: 8,
    display: 'flex',
    gap: 14,
    padding: 16,
  },
  rank: {
    alignItems: 'center',
    background: '#eff6ff',
    borderRadius: 8,
    color: '#2563eb',
    display: 'flex',
    fontSize: 18,
    fontWeight: 900,
    height: 42,
    justifyContent: 'center',
    width: 42,
  },
  grow: {
    flex: 1,
  },
  rowTitle: {
    color: '#06162c',
    fontSize: 20,
    fontWeight: 900,
    lineHeight: 1.15,
  },
  rowMeta: {
    color: '#526783',
    fontSize: 16,
    marginTop: 5,
  },
  rowRight: {
    alignItems: 'flex-end',
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    textAlign: 'right',
  },
  amountBlock: {
    display: 'grid',
    gap: 3,
    textAlign: 'right',
  },
  pill: {
    borderRadius: 999,
    fontSize: 13,
    fontWeight: 900,
    padding: '6px 10px',
    textTransform: 'uppercase',
  },
  pillGreen: {
    background: '#dcfce7',
    color: '#15803d',
  },
  pillBlue: {
    background: '#dbeafe',
    color: '#1d4ed8',
  },
  pillAmber: {
    background: '#fef3c7',
    color: '#b45309',
  },
  pillRed: {
    background: '#fee2e2',
    color: '#b91c1c',
  },
  emptyState: {
    alignItems: 'center',
    border: '1px dashed #cbd6e5',
    borderRadius: 8,
    color: '#526783',
    display: 'flex',
    fontSize: 18,
    justifyContent: 'center',
    minHeight: 134,
    padding: 20,
    textAlign: 'center',
  },
  readyState: {
    alignItems: 'center',
    background: '#ecfdf3',
    border: '1px solid #bbf7d0',
    borderRadius: 8,
    color: '#166534',
    display: 'flex',
    fontSize: 18,
    fontWeight: 800,
    gap: 10,
    padding: 18,
  },
  warningRow: {
    alignItems: 'flex-start',
    background: '#fffbeb',
    border: '1px solid #fde68a',
    borderRadius: 8,
    color: '#92400e',
    display: 'flex',
    gap: 12,
    padding: 14,
  },
  syncSummary: {
    background: '#fffbeb',
    border: '1px solid #fde68a',
    borderRadius: 8,
    color: '#92400e',
    display: 'grid',
    gap: 6,
    padding: 18,
  },
  mutedText: {
    color: '#526783',
    margin: '4px 0 0',
  },
  footerNote: {
    color: '#526783',
    fontSize: 14,
    margin: 0,
    textAlign: 'right',
  },
};

