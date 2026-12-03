import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@/app/providers/AuthProvider';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock3,
  Cloud,
  CloudOff,
  Filter,
  RefreshCw,
  Search,
  Store,
  User,
} from 'lucide-react';
import {
  formatElapsed,
  formatReceptionDate,
  getRouteReceptionListItems,
  ReceptionPriority,
  ReceptionRouteListItem,
} from '@/pages/routeReceptionData';
import { getDailyClosureCandidatesForSupervisor, type DailyClosureCandidate } from '@/domain/routes/routeClosure';

type ReceptionTab = 'pending' | 'today' | 'history';
type SortOption = 'priority' | 'arrival' | 'route' | 'seller' | 'newest' | 'oldest';
type LocalAuditResult = {
  reviewed: number;
  ready: number;
  blocked: number;
  warningOnly: number;
  blockers: Array<{ routeLabel: string; message: string }>;
};

const priorityStyles: Record<ReceptionPriority, { color: string; text: string }> = {
  high: { color: '#ff3b38', text: '#e6332f' },
  medium: { color: '#ff7a00', text: '#e96f00' },
  low: { color: '#ffc400', text: '#d59d00' },
  normal: { color: '#2fb85f', text: '#1fa253' },
};

function sortRoutes(routes: ReceptionRouteListItem[], sortBy: SortOption) {
  const priorityRank: Record<ReceptionPriority, number> = { high: 0, medium: 1, low: 2, normal: 3 };
  return [...routes].sort((left, right) => {
    if (sortBy === 'priority') return priorityRank[left.priority] - priorityRank[right.priority];
    if (sortBy === 'arrival') return right.minutesSinceFinished - left.minutesSinceFinished;
    if (sortBy === 'route') return left.routeCode.localeCompare(right.routeCode);
    if (sortBy === 'seller') return left.sellerName.localeCompare(right.sellerName);
    if (sortBy === 'oldest') return getTime(left.finishedAt) - getTime(right.finishedAt);
    return getTime(right.finishedAt) - getTime(left.finishedAt);
  });
}

function getTime(value: string | null) {
  if (!value) return 0;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : 0;
}

function formatReceivedDateTime(value: string | null) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  const today = new Date();
  const isToday =
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate();
  const dateLabel = isToday ? 'Hoy' : formatReceptionDate(value);
  const timeLabel = new Intl.DateTimeFormat('es-MX', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })
    .format(date)
    .replace('a. m.', 'a.m.')
    .replace('p. m.', 'p.m.');

  return `${dateLabel} · ${timeLabel}`;
}

function ReceptionCard({ route }: { route: ReceptionRouteListItem }) {
  const navigate = useNavigate();
  const priority = priorityStyles[route.priority];
  const isReceived = route.bucket !== 'pending';
  const operationalColor = isReceived ? '#16a34a' : priority.color;
  const isSynced = route.syncStatus === 'synced';
  const syncTone = getSyncTone(route.syncStatus, isReceived);
  const syncLabel = isReceived && route.syncStatus === 'error' ? 'Pendiente de sincronizar' : route.syncLabel;
  const primaryDate = isReceived ? formatReceivedDateTime(route.receivedAt ?? route.finishedAt) : formatReceptionDate(route.finishedAt);

  return (
    <button type="button" onClick={() => navigate(`/liquidaciones/${route.id}`)} className="route-reception-card" style={{ ...styles.card, ...(isReceived ? styles.receivedCard : {}) }}>
      <span style={{ ...styles.priorityRail, background: operationalColor }} />
      <span style={styles.cardMain}>
        <span style={styles.routeTopline}>
          <strong className="route-reception-code" style={styles.routeCode}>{route.routeCode}</strong>
          <span style={{ ...styles.statusPill, color: operationalColor, background: isReceived ? '#f0fdf4' : '#fffbeb', borderColor: isReceived ? '#bbf7d0' : '#fde68a' }}>
            {isReceived ? <CheckCircle2 size={16} /> : null}
            {route.recoveredJourney ? 'Recuperada · histórica' : route.historicalReconciliation ? 'Conciliada · histórica' : isReceived ? 'Cerrada' : route.priorityLabel}
          </span>
        </span>
        <span style={styles.routeName}>{route.routeName}</span>
        <span style={styles.cardFacts}>
          <span style={styles.cardLine}>
            <User size={20} />
            {route.sellerName}
          </span>
          <span style={styles.cardLine}>
            <Store size={20} />
            {route.storeCount} tiendas
          </span>
        </span>
      </span>
      <span style={styles.cardMeta}>
        <span style={{ ...styles.metaBlock, color: isReceived ? '#15803d' : priority.text }}>
          {isReceived ? <CheckCircle2 size={18} /> : <Clock3 size={18} />}
          <span style={styles.receivedTimeBlock}>
            <strong style={styles.receivedLabel}>{route.recoveredJourney || route.historicalReconciliation ? 'Entrega anterior' : isReceived ? 'Cerrada' : formatElapsed(route.minutesSinceFinished)}</strong>
            <span style={styles.receivedTime}>{primaryDate}</span>
          </span>
        </span>
        <span style={{ ...styles.syncPill, color: syncTone.color, background: syncTone.background }}>
          {isSynced ? <Cloud size={18} /> : <CloudOff size={18} />}
          {syncLabel}
        </span>
      </span>
      <ChevronRight size={38} strokeWidth={3} style={styles.cardChevron} />
    </button>
  );
}

function getSyncTone(status: ReceptionRouteListItem['syncStatus'], isReceived = false) {
  if (status === 'synced') return { color: '#15803d', background: '#dcfce7', border: '#bbf7d0' };
  if (status === 'local') return { color: '#0f766e', background: '#ccfbf1', border: '#99f6e4' };
  if (isReceived && status === 'error') return { color: '#64748b', background: '#f8fafc', border: '#e2e8f0' };
  if (status === 'error') return { color: '#b45309', background: '#fffbeb', border: '#fde68a' };
  return { color: '#1d4ed8', background: '#eff6ff', border: '#bfdbfe' };
}

export function RouteReceptionPage() {
  const {user,currentOperator} = useAuth();
  const loadGeneration = useRef(0);
  const [loadError,setLoadError] = useState('');
  const location = useLocation();
  const [routes, setRoutes] = useState<ReceptionRouteListItem[]>([]);
  const [query, setQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortOption>('priority');
  const [activeTab, setActiveTab] = useState<ReceptionTab>('pending');
  const [loading, setLoading] = useState(true);
  const [auditResult, setAuditResult] = useState<LocalAuditResult | null>(null);

  async function loadRoutes() {
    const generation = ++loadGeneration.current;
    setLoading(true);
    setLoadError('');
    try {
      const next = await getRouteReceptionListItems({operatorId:currentOperator?.id,onWarning:message=>{if(generation===loadGeneration.current)setLoadError(message);}});
      if(generation===loadGeneration.current)setRoutes(next);
    } catch(error) {
      if(generation===loadGeneration.current)setLoadError(error instanceof Error?error.message:'No se pudo cargar la lista. Vuelve a intentar.');
    } finally {
      if(generation===loadGeneration.current)setLoading(false);
    }
  }

  async function runLocalAudit() {
    const candidates = await getDailyClosureCandidatesForSupervisor();
    const historicalIds = new Set(routes.filter(row => row.historicalReconciliation || row.recoveredJourney)
      .flatMap(row => [row.id,...(row.recoveredJourney?.executionIds??[])]));
    const openCandidates = candidates.filter((candidate) => candidate.status !== 'closed' && !historicalIds.has(candidate.closureId));
    const ready = openCandidates.filter((candidate) => candidate.status === 'ready_to_close');
    const blocked = openCandidates.filter((candidate) => candidate.status === 'with_differences');
    const warningOnly = openCandidates.filter((candidate) => candidate.status === 'ready_to_close' && candidate.investigations.length > 0);
    setAuditResult({
      reviewed: openCandidates.length,
      ready: ready.length,
      blocked: blocked.length,
      warningOnly: warningOnly.length,
      blockers: blocked.slice(0, 4).map((candidate) => ({
        routeLabel: candidate.routeLabel,
        message: summarizeBlockingDifferences(candidate),
      })),
    });
  }

  useEffect(() => {
    setRoutes([]);
    void loadRoutes();
    return()=>{loadGeneration.current++;};
  }, [user?.id,currentOperator?.id]);

  useEffect(() => {
    const state = location.state as { receivedRouteClosureId?: string; receivedAt?: string } | null;
    if (state?.receivedRouteClosureId) {
      setActiveTab('today');
    }
  }, [location.state]);

  const counts = useMemo(
    () => ({
      pending: routes.filter((route) => route.bucket === 'pending').length,
      today: routes.filter((route) => route.bucket === 'today').length,
      history: routes.filter((route) => route.bucket === 'history').length,
    }),
    [routes],
  );

  const visibleRoutes = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    const filtered = routes.filter((route) => {
      const matchesTab = route.bucket === activeTab;
      const matchesQuery =
        normalizedQuery.length === 0 ||
        route.routeCode.toLowerCase().includes(normalizedQuery) ||
        route.routeName.toLowerCase().includes(normalizedQuery) ||
        route.sellerName.toLowerCase().includes(normalizedQuery);
      return matchesTab && matchesQuery;
    });

    return sortRoutes(filtered, sortBy);
  }, [activeTab, query, routes, sortBy]);

  return (
    <main className="route-reception-screen liquidations-screen" style={styles.screen}>
      <div className="route-reception-title-row" style={styles.titleRow}>
        <div>
          <p style={styles.kicker}>CIERRE OPERATIVO</p>
          <h2 style={styles.title}>Liquidaciones</h2>
          <p style={styles.subtitle}>Recibe al vendedor, valida efectivo e inventario, y deja la jornada cerrada.</p>
        </div>
        <div style={styles.titleActions}>
          {import.meta.env.DEV ? (
            <button type="button" onClick={() => void runLocalAudit()} style={styles.auditButton}>
              Auditar local
            </button>
          ) : null}
          <button type="button" onClick={loadRoutes} style={styles.refreshButton}>
            <RefreshCw size={24} />
            Actualizar
          </button>
        </div>
      </div>

      <div style={styles.divider} />
      {loadError && <section role="alert" style={styles.auditPanel}><strong>No se pudo verificar la lista</strong><p>{loadError}</p><button type="button" disabled={loading} onClick={()=>void loadRoutes()}>Volver a intentar</button></section>}

      {auditResult ? (
        <section style={styles.auditPanel}>
          <div style={styles.auditHeader}>
            <div>
              <p style={styles.auditKicker}>AUDITORIA LOCAL</p>
              <h3 style={styles.auditTitle}>{auditResult.blocked > 0 ? 'Hay bloqueos por revisar' : 'Liquidaciones listas'}</h3>
            </div>
            <button type="button" onClick={() => setAuditResult(null)} style={styles.auditCloseButton}>
              Cerrar
            </button>
          </div>
          <div style={styles.auditGrid}>
            <MetricMini label="Revisadas" value={auditResult.reviewed} />
            <MetricMini label="Listas" value={auditResult.ready} tone="success" />
            <MetricMini label="Bloqueos" value={auditResult.blocked} tone={auditResult.blocked > 0 ? 'danger' : 'neutral'} />
            <MetricMini label="Solo avisos" value={auditResult.warningOnly} tone="warning" />
          </div>
          {auditResult.blockers.length > 0 ? (
            <div style={styles.auditIssues}>
              {auditResult.blockers.map((item) => (
                <div key={`${item.routeLabel}-${item.message}`} style={styles.auditIssue}>
                  <strong>{item.routeLabel}</strong>
                  <span>{item.message}</span>
                </div>
              ))}
            </div>
          ) : (
            <p style={styles.auditOkText}>No hay bloqueos reales. Si hay advertencias de sincronizacion, no deben impedir el cierre operativo.</p>
          )}
        </section>
      ) : null}

      <section className="route-reception-controls" style={styles.controls} aria-label="Herramientas de busqueda">
        <label style={styles.searchBox}>
          <Search size={26} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Buscar por ruta o vendedor..."
            style={styles.searchInput}
          />
        </label>
        <button type="button" style={styles.filterButton}>
          <Filter size={24} />
          Filtros
        </button>
        <label style={styles.sortBox}>
          <select value={sortBy} onChange={(event) => setSortBy(event.target.value as SortOption)} style={styles.sortSelect}>
            <option value="priority">Ordenar: Prioridad</option>
            <option value="arrival">Ordenar: Hora de llegada</option>
            <option value="route">Ordenar: Codigo de ruta</option>
            <option value="seller">Ordenar: Vendedor</option>
            <option value="newest">Ordenar: Mas reciente</option>
            <option value="oldest">Ordenar: Mas antigua</option>
          </select>
          <ChevronDown size={22} style={styles.selectChevron} />
        </label>
      </section>

      <div className="route-reception-tabs" style={styles.tabs} role="tablist" aria-label="Liquidaciones de ruta">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'pending'}
          onClick={() => setActiveTab('pending')}
          style={{ ...styles.tab, ...(activeTab === 'pending' ? styles.activeTab : {}) }}
        >
          Pendientes <span style={{ ...styles.tabBadge, ...(activeTab === 'pending' ? styles.tabBadgeActive : {}) }}>{counts.pending}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'today'}
          onClick={() => setActiveTab('today')}
          style={{ ...styles.tab, ...(activeTab === 'today' ? styles.activeTab : {}) }}
        >
          Cerradas hoy <span style={{ ...styles.tabBadge, ...(activeTab === 'today' ? styles.tabBadgeActive : {}) }}>{counts.today}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'history'}
          onClick={() => setActiveTab('history')}
          style={{ ...styles.tab, ...(activeTab === 'history' ? styles.activeTab : {}) }}
        >
          Historial <span style={{ ...styles.tabBadge, ...(activeTab === 'history' ? styles.tabBadgeActive : {}) }}>{counts.history}</span>
        </button>
      </div>

      <section style={styles.list} aria-live="polite">
        {loading ? <p style={styles.emptyState}>Cargando rutas...</p> : null}
        {!loading && visibleRoutes.length === 0 ? <p style={styles.emptyState}>No hay liquidaciones para mostrar.</p> : null}
        {!loading && visibleRoutes.map((route) => <ReceptionCard key={route.id} route={route} />)}
      </section>

      <footer style={styles.footerText}>{counts.pending} liquidaciones pendientes</footer>
    </main>
  );
}

function MetricMini({ label, value, tone = 'neutral' }: { label: string; value: number; tone?: 'neutral' | 'success' | 'warning' | 'danger' }) {
  const colors = {
    neutral: { color: '#0f172a', background: '#f8fafc', border: '#e2e8f0' },
    success: { color: '#15803d', background: '#f0fdf4', border: '#bbf7d0' },
    warning: { color: '#b45309', background: '#fffbeb', border: '#fde68a' },
    danger: { color: '#b91c1c', background: '#fef2f2', border: '#fecaca' },
  }[tone];

  return (
    <span style={{ ...styles.auditMetric, color: colors.color, background: colors.background, borderColor: colors.border }}>
      <span>{label}</span>
      <strong>{value}</strong>
    </span>
  );
}

function summarizeBlockingDifferences(candidate: DailyClosureCandidate) {
  const blockers = candidate.differences.filter((difference) =>
    difference.type === 'cash' ||
    difference.type === 'inventory' ||
    difference.type === 'documents' ||
    difference.code === 'PENDING_VISITS',
  );

  if (blockers.length === 0) return 'sin bloqueo operativo visible';
  return blockers.map((difference) => difference.message).join(' ');
}

const styles: Record<string, React.CSSProperties> = {
  screen: {
    maxWidth: 1120,
    color: '#07111f',
  },
  titleRow: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 18,
  },
  titleActions: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
  },
  auditButton: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 42,
    marginTop: 14,
    color: '#19304f',
    background: '#f8fafc',
    border: '1px solid #cbd5e1',
    borderRadius: 8,
    padding: '0 14px',
    fontSize: 15,
    fontWeight: 800,
  },
  kicker: {
    margin: '0 0 6px',
    color: '#5ee8a8',
    fontSize: 13,
    fontWeight: 900,
    letterSpacing: 0,
    textTransform: 'uppercase',
  },
  title: {
    margin: 0,
    color: '#07111f',
    fontSize: 30,
    lineHeight: 1.12,
    fontWeight: 900,
    letterSpacing: 0,
  },
  subtitle: {
    maxWidth: 720,
    margin: '14px 0 0',
    color: '#52657f',
    fontSize: 19,
    lineHeight: 1.45,
  },
  refreshButton: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 10,
    minHeight: 42,
    marginTop: 14,
    color: '#14233b',
    background: '#ffffff',
    border: '1px solid #cbd5e1',
    borderRadius: 8,
    padding: '0 14px',
    fontSize: 16,
    fontWeight: 800,
  },
  auditPanel: {
    margin: '0 0 18px',
    padding: 18,
    background: '#ffffff',
    border: '1px solid #dbe3ee',
    borderRadius: 8,
    boxShadow: '0 4px 14px rgb(15 23 42 / 3%)',
  },
  auditHeader: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 14,
    marginBottom: 14,
  },
  auditKicker: {
    margin: '0 0 5px',
    color: '#5ee8a8',
    fontSize: 12,
    fontWeight: 900,
    letterSpacing: 0,
  },
  auditTitle: {
    margin: 0,
    color: '#07111f',
    fontSize: 21,
    lineHeight: 1.15,
    fontWeight: 900,
  },
  auditCloseButton: {
    minHeight: 34,
    padding: '0 12px',
    color: '#334155',
    background: '#f8fafc',
    border: '1px solid #cbd5e1',
    borderRadius: 8,
    fontSize: 14,
    fontWeight: 800,
  },
  auditGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
    gap: 10,
  },
  auditMetric: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    minHeight: 48,
    padding: '0 13px',
    border: '1px solid',
    borderRadius: 8,
    fontSize: 13,
    fontWeight: 800,
  },
  auditIssues: {
    display: 'grid',
    gap: 8,
    marginTop: 14,
  },
  auditIssue: {
    display: 'grid',
    gap: 4,
    padding: '11px 13px',
    color: '#7f1d1d',
    background: '#fef2f2',
    border: '1px solid #fecaca',
    borderRadius: 8,
    fontSize: 14,
    lineHeight: 1.35,
  },
  auditOkText: {
    margin: '12px 0 0',
    color: '#166534',
    fontSize: 15,
    fontWeight: 700,
  },
  divider: {
    height: 1,
    margin: '22px 0 20px',
    background: '#d9dde5',
  },
  controls: {
    display: 'grid',
    gridTemplateColumns: 'minmax(260px, 1fr) 138px 248px',
    gap: 14,
  },
  searchBox: {
    display: 'flex',
    alignItems: 'center',
    gap: 14,
    minHeight: 54,
    padding: '0 18px',
    color: '#082040',
    background: '#ffffff',
    border: '1px solid #d3d8e1',
    borderRadius: 8,
    boxShadow: '0 1px 2px rgb(15 23 42 / 2%)',
  },
  searchInput: {
    width: '100%',
    minWidth: 0,
    color: '#111827',
    background: 'transparent',
    border: 0,
    outline: 0,
    fontSize: 18,
  },
  filterButton: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    minHeight: 54,
    color: '#07111f',
    background: '#ffffff',
    border: '1px solid #d3d8e1',
    borderRadius: 8,
    fontSize: 18,
    fontWeight: 800,
  },
  sortBox: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    minHeight: 54,
    color: '#07111f',
    background: '#ffffff',
    border: '1px solid #d3d8e1',
    borderRadius: 8,
  },
  sortSelect: {
    width: '100%',
    height: '100%',
    minHeight: 52,
    padding: '0 46px 0 18px',
    color: '#07111f',
    appearance: 'none',
    background: 'transparent',
    border: 0,
    outline: 0,
    fontSize: 16,
    fontWeight: 800,
  },
  selectChevron: {
    position: 'absolute',
    right: 17,
    pointerEvents: 'none',
  },
  tabs: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr 1fr',
    gap: 0,
    marginTop: 18,
    padding: 5,
    background: '#ffffff',
    border: '1px solid #cfd6df',
    borderRadius: 8,
  },
  tab: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    minHeight: 48,
    color: '#07111f',
    background: 'transparent',
    border: 0,
    borderRadius: 7,
    fontSize: 18,
    fontWeight: 700,
  },
  activeTab: {
    color: '#ffffff',
    background: '#19304f',
    boxShadow: 'inset 0 0 0 1px rgb(255 255 255 / 7%)',
  },
  tabBadge: {
    display: 'inline-grid',
    minWidth: 30,
    height: 30,
    placeItems: 'center',
    color: '#07111f',
    background: '#ffc400',
    borderRadius: 999,
    fontSize: 16,
    fontWeight: 900,
  },
  tabBadgeActive: {
    color: '#19304f',
    background: '#ffffff',
  },
  list: {
    display: 'grid',
    gap: 10,
    marginTop: 18,
  },
  card: {
    position: 'relative',
    display: 'grid',
    gridTemplateColumns: 'minmax(260px, 1fr) minmax(180px, 0.42fr) 24px',
    alignItems: 'center',
    minHeight: 106,
    overflow: 'hidden',
    width: '100%',
    padding: '18px 18px 18px 24px',
    textAlign: 'left',
    color: '#07111f',
    background: '#ffffff',
    border: '1px solid #e0e5ec',
    borderRadius: 8,
    boxShadow: '0 4px 14px rgb(15 23 42 / 4%)',
  },
  receivedCard: {
    borderColor: '#cfe9db',
    background: 'linear-gradient(180deg, #ffffff 0%, #fbfefc 100%)',
  },
  priorityRail: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: 5,
  },
  cardMain: {
    display: 'grid',
    gap: 8,
    minWidth: 0,
  },
  routeTopline: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    minWidth: 0,
    flexWrap: 'wrap',
  },
  routeCode: {
    fontSize: 22,
    lineHeight: 1.08,
    fontWeight: 900,
  },
  statusPill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    minHeight: 28,
    padding: '0 11px',
    border: '1px solid',
    borderRadius: 999,
    fontSize: 13,
    fontWeight: 900,
    textTransform: 'uppercase',
  },
  routeName: {
    color: '#475569',
    fontSize: 15,
    lineHeight: 1.35,
  },
  cardFacts: {
    display: 'flex',
    alignItems: 'center',
    gap: 16,
    flexWrap: 'wrap',
  },
  cardLine: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 8,
    color: '#334155',
    fontSize: 15,
    fontWeight: 600,
  },
  metaBlock: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 10,
    color: '#111827',
    fontSize: 14,
    fontWeight: 700,
  },
  receivedTimeBlock: {
    display: 'grid',
    gap: 2,
  },
  receivedLabel: {
    color: 'inherit',
    fontSize: 14,
    lineHeight: 1.1,
  },
  receivedTime: {
    color: '#52657f',
    fontSize: 13,
    lineHeight: 1.2,
  },
  cardMeta: {
    display: 'grid',
    gap: 6,
    justifyItems: 'start',
    paddingLeft: 16,
    borderLeft: '1px solid #e5eaf0',
  },
  syncPill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 8,
    border: 0,
    borderRadius: 999,
    padding: '4px 9px',
    fontSize: 12,
    fontWeight: 700,
  },
  cardChevron: {
    justifySelf: 'center',
    color: '#64748b',
    width: 24,
  },
  footerText: {
    margin: '25px 0 0',
    color: '#1f2937',
    textAlign: 'center',
    fontSize: 19,
    fontWeight: 500,
  },
  emptyState: {
    margin: 0,
    padding: 24,
    color: '#64748b',
    textAlign: 'center',
    background: '#ffffff',
    border: '1px solid #e0e5ec',
    borderRadius: 8,
    fontSize: 18,
  },
};
