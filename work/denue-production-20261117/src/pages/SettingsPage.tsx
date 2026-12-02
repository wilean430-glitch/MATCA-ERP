import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  BarChart3,
  BadgeDollarSign,
  CheckCircle2,
  Database,
  RefreshCw,
  Settings,
  ShieldCheck,
  Store,
  Trash2,
  UserCog,
  Wifi,
} from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { MATCA_DATA_EPOCH } from '@/config/dataEpoch';
import { roleLabels } from '@/config/roles';
import { deviceRequiresDay1LocalReset, getStoredDataEpoch, isCurrentDataEpochConfirmed } from '@/lib/offline/dataEpoch';
import { getSyncQueueStats } from '@/lib/offline/sync-engine';
import { offlineDb } from '@/lib/offline/db';

type LocalCounts = {
  products: number;
  stores: number;
  routes: number;
  visits: number;
  sales: number;
  payments: number;
  inventory: number;
  closures: number;
  sync: number;
};

const EMPTY_COUNTS: LocalCounts = {
  products: 0,
  stores: 0,
  routes: 0,
  visits: 0,
  sales: 0,
  payments: 0,
  inventory: 0,
  closures: 0,
  sync: 0,
};

export function SettingsPage() {
  const { authError, currentMembership, currentOperator, operatorContext, primaryRole, profile, refreshProfile, roles, user } = useAuth();
  const [counts, setCounts] = useState<LocalCounts>(EMPTY_COUNTS);
  const [syncStats, setSyncStats] = useState<Awaited<ReturnType<typeof getSyncQueueStats>> | null>(null);
  const [loading, setLoading] = useState(true);
  const [storedEpoch, setStoredEpoch] = useState(() => getStoredDataEpoch());

  async function loadSettings() {
    setLoading(true);
    try {
      const [products, stores, routes, visits, sales, payments, inventory, closures, syncStatsResult] = await Promise.all([
        offlineDb.products.count(),
        offlineDb.stores.count(),
        offlineDb.routeAssignments.count(),
        offlineDb.visits.count(),
        offlineDb.sales.count(),
        offlineDb.payments.count(),
        offlineDb.inventory.count(),
        offlineDb.routeClosures.count(),
        getSyncQueueStats(),
      ]);
      setCounts({
        products,
        stores,
        routes,
        visits,
        sales,
        payments,
        inventory,
        closures,
        sync: syncStatsResult.records.filter((record) => record.status !== 'synced').length,
      });
      setSyncStats(syncStatsResult);
      setStoredEpoch(getStoredDataEpoch());
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadSettings();
  }, []);

  const dataEpochOk = isCurrentDataEpochConfirmed();
  const requiresReset = deviceRequiresDay1LocalReset();
  const operatorStatus = useMemo(() => getOperatorStatus(operatorContext.status, Boolean(currentOperator?.active)), [currentOperator?.active, operatorContext.status]);
  const activeSyncCount = syncStats?.records.filter((record) => record.status !== 'synced').length ?? counts.sync;

  return (
    <main className="responsive-operation-page" style={styles.page}>
      <header className="responsive-header" style={styles.header}>
        <div>
          <p style={styles.kicker}>CONFIGURACION</p>
          <h1 style={styles.title}>Centro de control</h1>
          <p style={styles.subtitle}>Estado de cuenta, operador activo, datos locales y accesos de mantenimiento.</p>
        </div>
        <button type="button" onClick={() => void loadSettings()} style={styles.secondaryButton}>
          <RefreshCw size={22} />
          {loading ? 'Actualizando' : 'Actualizar'}
        </button>
      </header>

      <section style={styles.hero}>
        <div style={styles.heroIcon}>
          <Settings size={34} />
        </div>
        <div>
          <p style={styles.kicker}>SESION ACTIVA</p>
          <h2 style={styles.heroTitle}>{profile?.display_name || profile?.full_name || user?.email || 'Usuario'}</h2>
          <p style={styles.heroText}>{primaryRole ? roleLabels[primaryRole] : 'Sin rol asignado'} · {currentOperator?.name ?? 'Sin operador activo'}</p>
        </div>
      </section>

      {authError ? (
        <section style={styles.errorBox}>
          <AlertTriangle size={22} />
          {authError}
        </section>
      ) : null}

      <section className="responsive-summary-grid" style={styles.metricGrid}>
        <Metric icon={<ShieldCheck size={21} />} label="Operador" value={operatorStatus.label} tone={operatorStatus.ok ? 'green' : 'amber'} />
        <Metric icon={<Database size={21} />} label="Datos locales" value={dataEpochOk ? 'Actuales' : 'Revisar'} tone={dataEpochOk ? 'green' : 'red'} />
        <Metric icon={<Wifi size={21} />} label="Sync pendiente" value={activeSyncCount} tone={activeSyncCount > 0 ? 'amber' : 'green'} />
        <Metric icon={<Store size={21} />} label="Tiendas locales" value={counts.stores} />
      </section>

      <section className="responsive-content-grid" style={styles.contentGrid}>
        <Panel title="Cuenta y operador">
          <div style={styles.infoGrid}>
            <InfoRow label="Usuario" value={profile?.full_name || user?.email || 'Sin usuario'} />
            <InfoRow label="Roles" value={roles.length > 0 ? roles.map((role) => roleLabels[role]).join(', ') : 'Sin roles'} />
            <InfoRow label="Operador activo" value={currentOperator?.name ?? 'No asignado'} />
            <InfoRow label="Codigo operador" value={currentOperator?.code ?? '-'} />
            <InfoRow label="Membership" value={currentMembership?.active ? 'Activo' : currentMembership ? 'Inactivo' : 'No asignado'} />
          </div>
          {operatorContext.message ? <p style={styles.warningText}>{operatorContext.message}</p> : null}
          <button type="button" style={styles.secondaryButton} onClick={() => void refreshProfile().then(loadSettings)}>
            <RefreshCw size={20} />
            Refrescar perfil
          </button>
        </Panel>

        <Panel title="Estado local">
          <div style={styles.infoGrid}>
            <InfoRow label="Epoch local" value={storedEpoch ?? 'Sin confirmar'} />
            <InfoRow label="Epoch requerido" value={MATCA_DATA_EPOCH} />
            <InfoRow label="Estado" value={requiresReset ? 'Requiere limpieza local' : 'Correcto'} />
            <InfoRow label="Ultima sync" value={syncStats?.lastSyncAt ? formatDateTime(syncStats.lastSyncAt) : 'Sin registro'} />
          </div>
          {requiresReset ? (
            <Link to="/limpieza-local-day1" style={styles.dangerLink}>
              <Trash2 size={20} />
              Ir a limpieza local
            </Link>
          ) : (
            <div style={styles.readyState}>
              <CheckCircle2 size={21} />
              Datos locales compatibles.
            </div>
          )}
        </Panel>
      </section>

      <section style={styles.panel}>
        <h2 style={styles.panelTitle}>Resumen de datos guardados</h2>
        <div className="responsive-data-grid" style={styles.dataGrid}>
          <DataTile label="Productos" value={counts.products} />
          <DataTile label="Rutas" value={counts.routes} />
          <DataTile label="Visitas" value={counts.visits} />
          <DataTile label="Ventas" value={counts.sales} />
          <DataTile label="Cobros" value={counts.payments} />
          <DataTile label="Inventario" value={counts.inventory} />
          <DataTile label="Liquidaciones" value={counts.closures} />
          <DataTile label="Sync activo" value={counts.sync} />
        </div>
      </section>

      <section style={styles.panel}>
        <h2 style={styles.panelTitle}>Accesos rapidos</h2>
        <div style={styles.quickGrid}>
          <QuickLink icon={<Wifi size={22} />} title="Sincronizacion" text="Ver pendientes y errores tecnicos." to="/sync" />
          <QuickLink icon={<BarChart3 size={22} />} title="Reportes" text="Resumen operativo del dia." to="/reportes" />
          <QuickLink icon={<UserCog size={22} />} title="Usuarios" text="Administrar cuentas y roles." to="/usuarios" />
          <QuickLink icon={<BadgeDollarSign size={22} />} title="Prospectistas" text="Comisiones, apoyos y carga sugerida." to="/prospectistas" />
          <QuickLink icon={<Trash2 size={22} />} title="Limpieza local" text="Restablecer datos locales cuando sea necesario." to="/limpieza-local-day1" tone="danger" />
        </div>
      </section>
    </main>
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

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section style={styles.panel}>
      <h2 style={styles.panelTitle}>{title}</h2>
      {children}
    </section>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div style={styles.infoRow}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function DataTile({ label, value }: { label: string; value: number }) {
  return (
    <div style={styles.dataTile}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function QuickLink({ icon, title, text, to, tone = 'normal' }: { icon: React.ReactNode; title: string; text: string; to: string; tone?: 'normal' | 'danger' }) {
  return (
    <Link to={to} style={tone === 'danger' ? styles.quickLinkDanger : styles.quickLink}>
      <div style={styles.quickIcon}>{icon}</div>
      <div>
        <strong>{title}</strong>
        <p>{text}</p>
      </div>
    </Link>
  );
}

function getOperatorStatus(status: string, operatorActive: boolean) {
  if (status === 'ready' || status === 'not_required') return { label: operatorActive ? 'Activo' : 'No requerido', ok: true };
  if (status === 'missing_membership') return { label: 'Sin asignar', ok: false };
  if (status === 'inactive_membership') return { label: 'Membership inactivo', ok: false };
  if (status === 'inactive_operator') return { label: 'Operador inactivo', ok: false };
  return { label: 'Revisar', ok: false };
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
  secondaryButton: { alignItems: 'center', background: '#ffffff', border: '1px solid #cbd6e5', borderRadius: 8, color: '#06162c', cursor: 'pointer', display: 'inline-flex', fontSize: 17, fontWeight: 900, gap: 9, justifyContent: 'center', minHeight: 48, padding: '0 16px', textDecoration: 'none' },
  hero: { alignItems: 'center', background: 'linear-gradient(135deg, #eefcf5 0%, #eff6ff 100%)', border: '1px solid #bbf7d0', borderRadius: 8, display: 'flex', gap: 18, padding: 24 },
  heroIcon: { alignItems: 'center', background: '#ffffff', borderRadius: 8, color: '#17365f', display: 'flex', height: 64, justifyContent: 'center', width: 64 },
  heroTitle: { color: '#06162c', fontSize: 38, lineHeight: 1.05, margin: 0 },
  heroText: { color: '#526783', fontSize: 19, margin: '7px 0 0' },
  errorBox: { alignItems: 'center', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, color: '#991b1b', display: 'flex', fontSize: 18, fontWeight: 800, gap: 12, padding: 16 },
  metricGrid: { display: 'grid', gap: 14, gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' },
  metricCard: { alignItems: 'center', background: '#ffffff', border: '1px solid #d8e0ea', borderRadius: 8, display: 'flex', gap: 14, minHeight: 92, padding: 18 },
  metricIcon: { alignItems: 'center', borderRadius: 8, display: 'flex', height: 44, justifyContent: 'center', width: 44 },
  metricLabel: { color: '#526783', fontSize: 15, fontWeight: 700, margin: '0 0 5px' },
  metricValue: { color: '#06162c', fontSize: 22, lineHeight: 1.1 },
  contentGrid: { display: 'grid', gap: 18, gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' },
  panel: { background: '#ffffff', border: '1px solid #d8e0ea', borderRadius: 8, padding: 20 },
  panelTitle: { color: '#06162c', fontSize: 24, lineHeight: 1.1, margin: '0 0 16px' },
  infoGrid: { display: 'grid', gap: 10, marginBottom: 16 },
  infoRow: { alignItems: 'center', background: '#f8fafc', border: '1px solid #e3eaf3', borderRadius: 8, display: 'flex', gap: 14, justifyContent: 'space-between', padding: 14 },
  warningText: { background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 8, color: '#92400e', fontWeight: 800, margin: '0 0 14px', padding: 14 },
  readyState: { alignItems: 'center', background: '#ecfdf3', border: '1px solid #bbf7d0', borderRadius: 8, color: '#166534', display: 'flex', fontSize: 17, fontWeight: 800, gap: 10, padding: 14 },
  dangerLink: { alignItems: 'center', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, color: '#991b1b', display: 'inline-flex', fontSize: 17, fontWeight: 900, gap: 9, minHeight: 46, padding: '0 14px', textDecoration: 'none' },
  dataGrid: { display: 'grid', gap: 12, gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' },
  dataTile: { background: '#f8fafc', border: '1px solid #e3eaf3', borderRadius: 8, display: 'grid', gap: 6, padding: 14 },
  quickGrid: { display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))' },
  quickLink: { alignItems: 'flex-start', border: '1px solid #e3eaf3', borderRadius: 8, color: '#06162c', display: 'flex', gap: 12, padding: 16, textDecoration: 'none' },
  quickLinkDanger: { alignItems: 'flex-start', background: '#fff7f7', border: '1px solid #fecaca', borderRadius: 8, color: '#991b1b', display: 'flex', gap: 12, padding: 16, textDecoration: 'none' },
  quickIcon: { alignItems: 'center', background: '#eff6ff', borderRadius: 8, color: '#2563eb', display: 'flex', height: 42, justifyContent: 'center', width: 42 },
};
