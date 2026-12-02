import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { CalendarCheck, Clock, Route as RouteIcon, UserCheck, Users } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { getRouteOwnerScope } from '@/domain/routes/routeOwnership';
import {
  AdminRouteAssignmentRow,
  AssignableSeller,
  assignSellerToRoute,
  getAdminRouteAssignmentRows,
  getAssignableSellers,
} from '@/domain/routes/routeAssignments';

export function AdminRouteAssignmentsPage() {
  const { currentMembership, currentOperator, operatorContext } = useAuth();
  const [rows, setRows] = useState<AdminRouteAssignmentRow[]>([]);
  const [sellers, setSellers] = useState<AssignableSeller[]>([]);
  const [selectedSellerByRoute, setSelectedSellerByRoute] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  async function loadPageData(clearMessage = true) {
    setLoading(true);
    if (clearMessage) setMessage(null);

    try {
      const operatorIds = getRouteOwnerScope({ currentMembership, currentOperator, operatorContext });
      const [assignmentRows, assignableSellers] = await Promise.all([
        getAdminRouteAssignmentRows(undefined, { operatorIds }),
        getAssignableSellers({ operatorIds }),
      ]);
      setRows(assignmentRows);
      setSellers(assignableSellers);
    } catch (error) {
      setMessage({ type: 'error', text: error instanceof Error ? error.message : 'No fue posible cargar asignaciones.' });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadPageData();
  }, [currentMembership, currentOperator, operatorContext]);

  async function handleAssign(routeId: string) {
    const sellerId = selectedSellerByRoute[routeId];

    if (!sellerId) {
      setMessage({ type: 'error', text: 'Selecciona un vendedor antes de guardar la asignacion.' });
      return;
    }

    try {
      await assignSellerToRoute(routeId, sellerId);
      setSelectedSellerByRoute((current) => ({ ...current, [routeId]: '' }));
      await loadPageData(false);
      setMessage({ type: 'success', text: 'Vendedor asignado correctamente.' });
    } catch (error) {
      setMessage({ type: 'error', text: error instanceof Error ? error.message : 'No fue posible asignar vendedor.' });
    }
  }

  const stats = useMemo(() => {
    const assigned = rows.filter((row) => row.sellerId).length;
    const pendingStores = rows.reduce((sum, row) => sum + row.pendingStores, 0);
    const completedStores = rows.reduce((sum, row) => sum + row.completedStores, 0);

    return {
      routes: rows.length,
      assigned,
      withoutSeller: rows.length - assigned,
      completedStores,
      pendingStores,
    };
  }, [rows]);

  return (
    <main className="responsive-operation-page" style={styles.page}>
      <header className="responsive-header" style={styles.header}>
        <div>
          <p style={styles.kicker}>ADMINISTRACION</p>
          <h1 style={styles.title}>Asignacion de vendedores</h1>
          <p style={styles.subtitle}>Asigna responsables por ruta y revisa avance operativo sin depender de seguimiento GPS en tiempo real.</p>
        </div>
        <button type="button" onClick={() => void loadPageData()} style={styles.secondaryButton}>
          Actualizar
        </button>
      </header>

      <section className="responsive-summary-grid" style={styles.metricGrid}>
        <Metric icon={<RouteIcon size={20} />} label="Rutas" value={stats.routes} />
        <Metric icon={<UserCheck size={20} />} label="Asignadas" value={stats.assigned} tone="green" />
        <Metric icon={<Users size={20} />} label="Sin vendedor" value={stats.withoutSeller} tone={stats.withoutSeller > 0 ? 'amber' : 'green'} />
        <Metric icon={<CalendarCheck size={20} />} label="Tiendas completas" value={stats.completedStores} />
        <Metric icon={<Clock size={20} />} label="Pendientes" value={stats.pendingStores} tone={stats.pendingStores > 0 ? 'amber' : 'green'} />
      </section>

      {message ? (
        <section style={message.type === 'success' ? styles.successBox : styles.errorBox}>
          {message.text}
        </section>
      ) : null}

      <section style={styles.panel}>
        <div style={styles.panelHeader}>
          <div>
            <p style={styles.kicker}>RUTAS DEL DIA</p>
            <h2 style={styles.panelTitle}>Responsables operativos</h2>
          </div>
          <span style={styles.panelHint}>{sellers.length} vendedores disponibles</span>
        </div>

        {loading ? <div style={styles.emptyState}>Cargando asignaciones...</div> : null}
        {!loading && rows.length === 0 ? <div style={styles.emptyState}>No hay rutas para asignar.</div> : null}

        {!loading && rows.length > 0 ? (
          <div style={styles.routeList}>
            {rows.map((row) => (
              <article key={row.routeId} style={styles.routeCard}>
                <div style={row.sellerId ? styles.statusRailReady : styles.statusRailPending} />
                <div style={styles.routeMain}>
                  <div style={styles.routeTitleRow}>
                    <div>
                      <h3 style={styles.routeTitle}>{row.routeCode}</h3>
                      <p style={styles.routeName}>{row.routeName}</p>
                    </div>
                    <span style={row.sellerId ? styles.readyBadge : styles.pendingBadge}>{row.sellerId ? 'Asignada' : 'Pendiente'}</span>
                  </div>

                  <div style={styles.routeFacts}>
                    <span><Users size={18} /> {row.sellerName ?? 'Sin vendedor'}</span>
                    <span><CalendarCheck size={18} /> {row.completedStores} completas</span>
                    <span><Clock size={18} /> {row.pendingStores} pendientes</span>
                  </div>

                  <p style={styles.lastActivity}>Ultima actividad: {row.lastActivity ? new Date(row.lastActivity).toLocaleString('es-MX') : 'Sin actividad'}</p>
                </div>

                <div style={styles.assignBox}>
                  <label style={styles.selectLabel} htmlFor={`seller-${row.routeId}`}>Vendedor</label>
                  <select
                    id={`seller-${row.routeId}`}
                    value={selectedSellerByRoute[row.routeId] ?? ''}
                    onChange={(event) =>
                      setSelectedSellerByRoute((current) => ({
                        ...current,
                        [row.routeId]: event.target.value,
                      }))
                    }
                    style={styles.select}
                  >
                    <option value="">Selecciona vendedor</option>
                    {sellers.map((seller) => (
                      <option key={seller.user_id} value={seller.user_id}>
                        {seller.full_name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => void handleAssign(row.routeId)}
                    style={row.sellerId ? styles.warningButton : styles.primaryButton}
                  >
                    {row.sellerId ? 'Cambiar vendedor' : 'Asignar vendedor'}
                  </button>
                </div>
              </article>
            ))}
          </div>
        ) : null}
      </section>
    </main>
  );
}

function Metric({ icon, label, value, tone = 'blue' }: { icon: ReactNode; label: string; value: string | number; tone?: 'blue' | 'green' | 'amber' }) {
  return (
    <article style={styles.metricCard}>
      <div style={{ ...styles.metricIcon, ...metricTones[tone] }}>{icon}</div>
      <div>
        <p style={styles.metricLabel}>{label}</p>
        <strong style={styles.metricValue}>{value}</strong>
      </div>
    </article>
  );
}

const metricTones = {
  blue: { background: '#eff6ff', color: '#2563eb' },
  green: { background: '#ecfdf5', color: '#16a34a' },
  amber: { background: '#fffbeb', color: '#d97706' },
} satisfies Record<string, CSSProperties>;

const styles = {
  page: { display: 'grid', gap: 22, maxWidth: 1180 } satisfies CSSProperties,
  header: { alignItems: 'flex-start', display: 'flex', gap: 18, justifyContent: 'space-between' } satisfies CSSProperties,
  kicker: { color: '#6ee7b7', fontSize: 13, fontWeight: 900, margin: '0 0 6px', textTransform: 'uppercase' } satisfies CSSProperties,
  title: { color: '#06172d', fontSize: 39, lineHeight: 1.05, margin: 0 } satisfies CSSProperties,
  subtitle: { color: '#526783', fontSize: 21, lineHeight: 1.45, margin: '10px 0 0', maxWidth: 760 } satisfies CSSProperties,
  secondaryButton: { alignItems: 'center', background: '#fff', border: '1px solid #cbd6e5', borderRadius: 8, color: '#06172d', display: 'inline-flex', fontWeight: 900, gap: 8, minHeight: 48, padding: '0 18px' } satisfies CSSProperties,
  metricGrid: { display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))' } satisfies CSSProperties,
  metricCard: { alignItems: 'center', background: '#fff', border: '1px solid #dbe3ee', borderRadius: 8, display: 'flex', gap: 12, minHeight: 92, padding: 16 } satisfies CSSProperties,
  metricIcon: { display: 'grid', height: 42, placeItems: 'center', borderRadius: 8, width: 42 } satisfies CSSProperties,
  metricLabel: { color: '#526783', fontSize: 14, margin: 0 } satisfies CSSProperties,
  metricValue: { color: '#06172d', display: 'block', fontSize: 25, marginTop: 3 } satisfies CSSProperties,
  successBox: { background: '#ecfdf5', border: '1px solid #86efac', borderRadius: 8, color: '#166534', fontSize: 18, fontWeight: 800, padding: 18 } satisfies CSSProperties,
  errorBox: { background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, color: '#991b1b', fontSize: 18, fontWeight: 800, padding: 18 } satisfies CSSProperties,
  panel: { background: '#fff', border: '1px solid #dbe3ee', borderRadius: 8, boxShadow: '0 16px 38px rgba(15, 23, 42, 0.05)', display: 'grid', gap: 16, padding: 20 } satisfies CSSProperties,
  panelHeader: { alignItems: 'flex-start', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', paddingBottom: 14 } satisfies CSSProperties,
  panelTitle: { color: '#06172d', fontSize: 25, margin: 0 } satisfies CSSProperties,
  panelHint: { color: '#526783', fontWeight: 800 } satisfies CSSProperties,
  emptyState: { alignItems: 'center', border: '1px dashed #cbd6e5', borderRadius: 8, color: '#526783', display: 'flex', fontSize: 18, justifyContent: 'center', minHeight: 120, padding: 20 } satisfies CSSProperties,
  routeList: { display: 'grid', gap: 12 } satisfies CSSProperties,
  routeCard: { background: '#f8fafc', border: '1px solid #dbe3ee', borderRadius: 8, display: 'grid', gridTemplateColumns: '7px minmax(0, 1fr) minmax(260px, 320px)', overflow: 'hidden' } satisfies CSSProperties,
  statusRailReady: { background: '#16a34a' } satisfies CSSProperties,
  statusRailPending: { background: '#f59e0b' } satisfies CSSProperties,
  routeMain: { display: 'grid', gap: 12, padding: 18 } satisfies CSSProperties,
  routeTitleRow: { alignItems: 'flex-start', display: 'flex', gap: 12, justifyContent: 'space-between' } satisfies CSSProperties,
  routeTitle: { color: '#06172d', fontSize: 25, margin: 0 } satisfies CSSProperties,
  routeName: { color: '#526783', fontSize: 17, margin: '5px 0 0' } satisfies CSSProperties,
  readyBadge: { background: '#dcfce7', border: '1px solid #86efac', borderRadius: 999, color: '#15803d', fontSize: 13, fontWeight: 900, padding: '7px 12px', textTransform: 'uppercase' } satisfies CSSProperties,
  pendingBadge: { background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 999, color: '#b45309', fontSize: 13, fontWeight: 900, padding: '7px 12px', textTransform: 'uppercase' } satisfies CSSProperties,
  routeFacts: { color: '#06172d', display: 'flex', flexWrap: 'wrap', gap: 14, fontSize: 18, fontWeight: 800 } satisfies CSSProperties,
  lastActivity: { color: '#526783', margin: 0 } satisfies CSSProperties,
  assignBox: { background: '#fff', borderLeft: '1px solid #dbe3ee', display: 'grid', gap: 10, padding: 18 } satisfies CSSProperties,
  selectLabel: { color: '#526783', fontSize: 13, fontWeight: 900, textTransform: 'uppercase' } satisfies CSSProperties,
  select: { background: '#fff', border: '1px solid #cbd6e5', borderRadius: 8, color: '#06172d', minHeight: 46, padding: '0 12px', width: '100%' } satisfies CSSProperties,
  primaryButton: { background: '#2563eb', border: 0, borderRadius: 8, color: '#fff', fontWeight: 900, minHeight: 46, padding: '0 16px' } satisfies CSSProperties,
  warningButton: { background: '#f59e0b', border: 0, borderRadius: 8, color: '#fff', fontWeight: 900, minHeight: 46, padding: '0 16px' } satisfies CSSProperties,
};
