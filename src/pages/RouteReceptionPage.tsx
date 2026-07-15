import { useEffect, useMemo, useState } from 'react';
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

type ReceptionTab = 'pending' | 'today' | 'history';
type SortOption = 'priority' | 'arrival' | 'route' | 'seller' | 'newest' | 'oldest';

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

  return (
    <button type="button" onClick={() => navigate(`/recepcion/${route.id}`)} className="route-reception-card" style={styles.card}>
      <span style={{ ...styles.priorityRail, background: operationalColor }} />
      <span style={styles.priorityColumn}>
        <span style={{ ...styles.priorityCircle, background: operationalColor }}>
          {isReceived ? <CheckCircle2 size={26} strokeWidth={3} /> : '!'}
        </span>
        <span style={{ ...styles.priorityBadge, background: operationalColor }}>{isReceived ? 'RECIBIDA' : route.priorityLabel}</span>
      </span>
      <span style={styles.cardMain}>
        <strong className="route-reception-code" style={styles.routeCode}>{route.routeCode}</strong>
        <span style={styles.routeName}>{route.routeName}</span>
        <span style={styles.cardLine}>
          <User size={22} />
          {route.sellerName}
        </span>
        <span style={styles.cardLine}>
          <Store size={22} />
          {route.storeCount} tiendas
        </span>
      </span>
      <span style={styles.cardMeta}>
        {isReceived ? (
          <span style={{ ...styles.cardLine, alignItems: 'flex-start', color: '#15803d' }}>
            <span aria-hidden="true">📥</span>
            <span style={styles.receivedTimeBlock}>
              <strong style={styles.receivedLabel}>Recibida</strong>
              <span style={styles.receivedTime}>{formatReceivedDateTime(route.receivedAt ?? route.finishedAt)}</span>
            </span>
          </span>
        ) : (
          <span style={{ ...styles.cardLine, color: priority.text }}>
            <Clock3 size={22} />
            {formatElapsed(route.minutesSinceFinished)}
          </span>
        )}
        <span style={styles.cardLine}>
          <CalendarDays size={22} />
          {formatReceptionDate(route.finishedAt)}
        </span>
        <span style={{ ...styles.cardLine, color: isSynced ? '#18a858' : route.syncStatus === 'error' ? '#b91c1c' : '#e38a00' }}>
          {isSynced ? <Cloud size={22} /> : <CloudOff size={22} />}
          {route.syncLabel}
        </span>
      </span>
      <ChevronRight size={38} strokeWidth={3} style={styles.cardChevron} />
    </button>
  );
}

export function RouteReceptionPage() {
  const location = useLocation();
  const [routes, setRoutes] = useState<ReceptionRouteListItem[]>([]);
  const [query, setQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortOption>('priority');
  const [activeTab, setActiveTab] = useState<ReceptionTab>('pending');
  const [loading, setLoading] = useState(true);

  async function loadRoutes() {
    setLoading(true);
    try {
      setRoutes(await getRouteReceptionListItems());
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadRoutes();
  }, []);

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
    <main className="route-reception-screen" style={styles.screen}>
      <div className="route-reception-title-row" style={styles.titleRow}>
        <div>
          <h2 style={styles.title}>Recepcion de Ruta</h2>
          <p style={styles.subtitle}>Rutas pendientes de recepcion</p>
        </div>
        <button type="button" onClick={loadRoutes} style={styles.refreshButton}>
          <RefreshCw size={24} />
          Actualizar
        </button>
      </div>

      <div style={styles.divider} />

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

      <div className="route-reception-tabs" style={styles.tabs} role="tablist" aria-label="Recepciones de ruta">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'pending'}
          onClick={() => setActiveTab('pending')}
          style={{ ...styles.tab, ...(activeTab === 'pending' ? styles.activeTab : {}) }}
        >
          Pendientes <span style={styles.tabBadge}>{counts.pending}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'today'}
          onClick={() => setActiveTab('today')}
          style={{ ...styles.tab, ...(activeTab === 'today' ? styles.activeTab : {}) }}
        >
          Recibidas hoy ({counts.today})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'history'}
          onClick={() => setActiveTab('history')}
          style={{ ...styles.tab, ...(activeTab === 'history' ? styles.activeTab : {}) }}
        >
          Historial
        </button>
      </div>

      <section style={styles.list} aria-live="polite">
        {loading ? <p style={styles.emptyState}>Cargando rutas...</p> : null}
        {!loading && visibleRoutes.length === 0 ? <p style={styles.emptyState}>No hay rutas reales para mostrar.</p> : null}
        {!loading && visibleRoutes.map((route) => <ReceptionCard key={route.id} route={route} />)}
      </section>

      <footer style={styles.footerText}>{counts.pending} rutas pendientes de recepcion</footer>
    </main>
  );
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
  title: {
    margin: 0,
    color: '#07111f',
    fontSize: 34,
    lineHeight: 1.12,
    fontWeight: 900,
    letterSpacing: 0,
  },
  subtitle: {
    margin: '10px 0 0',
    color: '#1f2937',
    fontSize: 22,
    lineHeight: 1.25,
  },
  refreshButton: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 10,
    minHeight: 44,
    marginTop: 9,
    color: '#14233b',
    background: 'transparent',
    border: 0,
    fontSize: 18,
    fontWeight: 500,
  },
  divider: {
    height: 1,
    margin: '18px 0 17px',
    background: '#d9dde5',
  },
  controls: {
    display: 'grid',
    gridTemplateColumns: 'minmax(260px, 1fr) 150px 260px',
    gap: 16,
  },
  searchBox: {
    display: 'flex',
    alignItems: 'center',
    gap: 14,
    minHeight: 60,
    padding: '0 20px',
    color: '#082040',
    background: '#ffffff',
    border: '1px solid #d3d8e1',
    borderRadius: 8,
    boxShadow: '0 1px 2px rgb(15 23 42 / 3%)',
  },
  searchInput: {
    width: '100%',
    minWidth: 0,
    color: '#111827',
    background: 'transparent',
    border: 0,
    outline: 0,
    fontSize: 21,
  },
  filterButton: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    minHeight: 60,
    color: '#07111f',
    background: '#ffffff',
    border: '1px solid #d3d8e1',
    borderRadius: 8,
    fontSize: 20,
    fontWeight: 600,
  },
  sortBox: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    minHeight: 60,
    color: '#07111f',
    background: '#ffffff',
    border: '1px solid #d3d8e1',
    borderRadius: 8,
  },
  sortSelect: {
    width: '100%',
    height: '100%',
    minHeight: 58,
    padding: '0 46px 0 18px',
    color: '#07111f',
    appearance: 'none',
    background: 'transparent',
    border: 0,
    outline: 0,
    fontSize: 18,
    fontWeight: 600,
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
    marginTop: 22,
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
    minHeight: 54,
    color: '#07111f',
    background: 'transparent',
    border: 0,
    borderRadius: 7,
    fontSize: 20,
    fontWeight: 700,
  },
  activeTab: {
    color: '#ffffff',
    background: '#19304f',
    boxShadow: 'inset 0 0 0 1px rgb(255 255 255 / 7%)',
  },
  tabBadge: {
    display: 'inline-grid',
    minWidth: 36,
    height: 36,
    placeItems: 'center',
    color: '#07111f',
    background: '#ffc400',
    borderRadius: 999,
    fontSize: 19,
    fontWeight: 900,
  },
  list: {
    display: 'grid',
    gap: 12,
    marginTop: 20,
  },
  card: {
    position: 'relative',
    display: 'grid',
    gridTemplateColumns: '130px minmax(220px, 1fr) minmax(260px, 0.85fr) 48px',
    alignItems: 'center',
    minHeight: 166,
    overflow: 'hidden',
    width: '100%',
    padding: '24px 22px 24px 0',
    textAlign: 'left',
    color: '#07111f',
    background: '#ffffff',
    border: '1px solid #e0e5ec',
    borderRadius: 8,
    boxShadow: '0 2px 6px rgb(15 23 42 / 6%)',
  },
  priorityRail: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: 7,
  },
  priorityColumn: {
    display: 'grid',
    justifyItems: 'center',
    alignContent: 'center',
    gap: 11,
    paddingLeft: 18,
  },
  priorityCircle: {
    display: 'grid',
    width: 50,
    height: 50,
    placeItems: 'center',
    color: '#ffffff',
    borderRadius: 999,
    fontSize: 28,
    fontWeight: 900,
    lineHeight: 1,
  },
  priorityBadge: {
    display: 'inline-grid',
    minWidth: 70,
    minHeight: 30,
    placeItems: 'center',
    color: '#ffffff',
    borderRadius: 999,
    fontSize: 17,
    fontWeight: 900,
  },
  cardMain: {
    display: 'grid',
    gap: 10,
  },
  routeCode: {
    fontSize: 28,
    lineHeight: 1,
    fontWeight: 900,
  },
  routeName: {
    color: '#475569',
    fontSize: 16,
  },
  cardLine: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 12,
    color: '#111827',
    fontSize: 19,
    fontWeight: 500,
  },
  receivedTimeBlock: {
    display: 'grid',
    gap: 2,
  },
  receivedLabel: {
    color: '#15803d',
    fontSize: 19,
    lineHeight: 1.1,
  },
  receivedTime: {
    color: '#334155',
    fontSize: 16,
    lineHeight: 1.2,
  },
  cardMeta: {
    display: 'grid',
    gap: 18,
    justifyItems: 'start',
  },
  cardChevron: {
    justifySelf: 'center',
    color: '#000000',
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
