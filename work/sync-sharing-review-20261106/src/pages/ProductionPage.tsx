import { useEffect, useMemo, useState } from 'react';
import { Box, CheckCircle2, Factory, Filter, Plus, Search, Sparkles, Timer } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import ProductionTable from '@/features/production/ProductionTable';
import { listProductionOrders, type ProductionOrder, type ProductionOrderStatus } from '@/features/production/productionRepository';
import { productionStatusOptions } from '@/features/production/productionStatus';
import { useAuth } from '@/app/providers/AuthProvider';
import { StaffWorkspace } from '@/features/production/StaffWorkspace';
import { StaffAdmin } from '@/features/production/StaffAdmin';

type ToastState = { type: 'success' | 'error'; message: string };

export function ProductionPage() {
  const { roles } = useAuth();
  return roles.includes('Produccion') && !roles.includes('Administrador') && !roles.includes('Supervisor') ? <StaffWorkspace /> : <StaffAdmin mode="orders" />;
}

export function ProductionLegacyPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [orders, setOrders] = useState<ProductionOrder[]>([]);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<ProductionOrderStatus | 'all'>('all');
  const [responsibleFilter, setResponsibleFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('all');
  const [toast, setToast] = useState<ToastState | null>(null);

  useEffect(() => {
    let cancelled = false;
    const refresh = () => { void listProductionOrders().then(rows => { if (!cancelled) setOrders(rows); })
      .catch(error => { if (!cancelled) setToast({ type: 'error', message: error.message }); }); };
    refresh();
    window.addEventListener('offline-data-refreshed', refresh);
    return () => { cancelled = true; window.removeEventListener('offline-data-refreshed', refresh); };
  }, []);

  useEffect(() => {
    const state = location.state as { toast?: ToastState } | null;
    if (state?.toast) {
      setToast(state.toast);
      void listProductionOrders().then(setOrders).catch(error => setToast({ type: 'error', message: error.message }));
      navigate(location.pathname, { replace: true, state: null });
    }
  }, [location.pathname, location.state, navigate]);

  useEffect(() => {
    if (!toast) return undefined;
    const timeoutId = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timeoutId);
  }, [toast]);

  const responsibles = useMemo(
    () => Array.from(new Set(orders.map((order) => order.responsible).filter(Boolean))).sort(),
    [orders],
  );

  const dates = useMemo(
    () => Array.from(new Set(orders.map((order) => order.date).filter(Boolean))).sort().reverse(),
    [orders],
  );

  const filteredOrders = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();

    return orders.filter((order) => {
      if (statusFilter !== 'all' && order.status !== statusFilter) return false;
      if (responsibleFilter !== 'all' && order.responsible !== responsibleFilter) return false;
      if (dateFilter !== 'all' && order.date !== dateFilter) return false;

      if (normalizedQuery) {
        const searchFields = [order.orderNumber, order.productName, order.responsible]
          .filter(Boolean)
          .map((value) => value.toLowerCase());
        if (!searchFields.some((value) => value.includes(normalizedQuery))) return false;
      }

      return true;
    });
  }, [orders, query, statusFilter, responsibleFilter, dateFilter]);

  const stats = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    const todaysOrders = orders.filter((order) => order.date === today);
    const todaysQuantity = todaysOrders.reduce((total, order) => total + Number(order.quantity || 0), 0);

    return {
      todayCount: todaysOrders.length,
      pending: orders.filter((order) => order.status === 'pending').length,
      inProgress: orders.filter((order) => order.status === 'in_progress').length,
      completed: orders.filter((order) => order.status === 'completed').length,
      cancelled: orders.filter((order) => order.status === 'cancelled').length,
      todayQuantity: todaysQuantity,
    };
  }, [orders]);

  return (
    <div className="page products-page products-list-page">
      <header className="products-page-hero">
        <div>
          <p className="section-kicker">OPERACIÓN</p>
          <h1>Producción</h1>
          <p className="page-description">Órdenes, cantidades y avance de producción.</p>
        </div>

        <div className="hero-actions">
          <button type="button" className="button-primary" onClick={() => navigate('/produccion/nueva')}>
            <Plus size={16} /> Nueva producción
          </button>
        </div>
      </header>

      {toast ? <div className={`toast-banner ${toast.type}`}>{toast.message}</div> : null}

      <section className="products-stats">
        <article className="stat-card">
          <div className="stat-icon">
            <Factory size={20} />
          </div>
          <div>
            <p className="stat-label">Producciones del día</p>
            <p className="stat-value">{stats.todayCount}</p>
          </div>
        </article>

        <article className="stat-card">
          <div className="stat-icon stat-icon-info">
            <Box size={20} />
          </div>
          <div>
            <p className="stat-label">Producciones pendientes</p>
            <p className="stat-value">{stats.pending}</p>
          </div>
        </article>

        <article className="stat-card">
          <div className="stat-icon stat-icon-warning">
            <Timer size={20} />
          </div>
          <div>
            <p className="stat-label">Producciones en proceso</p>
            <p className="stat-value">{stats.inProgress}</p>
          </div>
        </article>

        <article className="stat-card">
          <div className="stat-icon stat-icon-success">
            <CheckCircle2 size={20} />
          </div>
          <div>
            <p className="stat-label">Producciones finalizadas</p>
            <p className="stat-value">{stats.completed}</p>
          </div>
        </article>

        <article className="stat-card">
          <div className="stat-icon stat-icon-danger">
            <Factory size={20} />
          </div>
          <div>
            <p className="stat-label">Producciones canceladas</p>
            <p className="stat-value">{stats.cancelled}</p>
          </div>
        </article>
      </section>

      <section className="products-panel products-panel-full-width inventory-page-panel">
        <div className="products-toolbar">
          <div className="search-box">
            <Search size={18} />
            <input
              type="search"
              placeholder="Buscar por número, producto o responsable"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
        </div>

        <div className="products-filters products-filters-inline production-filters-grid">
          <div className="filter-group">
            <div className="filter-title">
              <Filter size={16} /> Estado
            </div>
            <div className="filter-chips wrap">
              {productionStatusOptions.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={`filter-chip ${statusFilter === option.value ? 'active' : ''}`}
                  onClick={() => setStatusFilter(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          <div className="filter-group">
            <div className="filter-title">
              <Sparkles size={16} /> Responsable
            </div>
            <div className="filter-chips wrap">
              <button type="button" className={`filter-chip ${responsibleFilter === 'all' ? 'active' : ''}`} onClick={() => setResponsibleFilter('all')}>
                Todos
              </button>
              {responsibles.map((responsible) => (
                <button
                  key={responsible}
                  type="button"
                  className={`filter-chip ${responsibleFilter === responsible ? 'active' : ''}`}
                  onClick={() => setResponsibleFilter(responsible)}
                >
                  {responsible}
                </button>
              ))}
            </div>
          </div>

          <div className="filter-group">
            <div className="filter-title">
              <Factory size={16} /> Fecha
            </div>
            <div className="filter-chips wrap">
              <button type="button" className={`filter-chip ${dateFilter === 'all' ? 'active' : ''}`} onClick={() => setDateFilter('all')}>
                Todas
              </button>
              {dates.map((date) => (
                <button
                  key={date}
                  type="button"
                  className={`filter-chip ${dateFilter === date ? 'active' : ''}`}
                  onClick={() => setDateFilter(date)}
                >
                  {new Date(`${date}T12:00:00`).toLocaleDateString('es-AR')}
                </button>
              ))}
            </div>
          </div>
        </div>

        {filteredOrders.length === 0 ? <div className="products-empty-state">No hay órdenes de producción que coincidan con los filtros actuales.</div> : null}
        {filteredOrders.length > 0 ? (
          <div className="products-table-card">
            <ProductionTable orders={filteredOrders} onView={(order) => navigate(`/produccion/${order.id}`)} />
          </div>
        ) : null}
      </section>
    </div>
  );
}
