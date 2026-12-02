import { useEffect, useMemo, useState } from 'react';
import { Box, DollarSign, Filter, Plus, Search, Sparkles, Store, ShoppingCart } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import PurchasesTable from '@/features/purchases/PurchasesTable';
import { listPurchaseOrders, type PurchaseOrder, type PurchaseStatus } from '@/features/purchases/purchasesRepository';
import { purchaseStatusOptions } from '@/features/purchases/purchasesStatus';

type ToastState = { type: 'success' | 'error'; message: string };

export function PurchasesPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [query, setQuery] = useState('');
  const [supplierFilter, setSupplierFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<PurchaseStatus | 'all'>('all');
  const [toast, setToast] = useState<ToastState | null>(null);

  useEffect(() => {
    let cancelled = false;
    const refresh = () => { void listPurchaseOrders().then(rows => { if (!cancelled) setOrders(rows); })
      .catch(error => { if (!cancelled) setToast({ type: 'error', message: error.message }); }); };
    refresh();
    window.addEventListener('offline-data-refreshed', refresh);
    return () => { cancelled = true; window.removeEventListener('offline-data-refreshed', refresh); };
  }, []);

  useEffect(() => {
    const state = location.state as { toast?: ToastState } | null;
    if (state?.toast) {
      setToast(state.toast);
      void listPurchaseOrders().then(setOrders).catch(error => setToast({ type: 'error', message: error.message }));
      navigate(location.pathname, { replace: true, state: null });
    }
  }, [location.pathname, location.state, navigate]);

  useEffect(() => {
    if (!toast) return undefined;
    const timeoutId = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timeoutId);
  }, [toast]);

  const suppliers = useMemo(
    () => Array.from(new Set(orders.map((order) => order.supplier).filter(Boolean))).sort(),
    [orders],
  );

  const dates = useMemo(
    () => Array.from(new Set(orders.map((order) => order.date).filter(Boolean))).sort().reverse(),
    [orders],
  );

  const filteredOrders = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();

    return orders.filter((order) => {
      if (supplierFilter !== 'all' && order.supplier !== supplierFilter) return false;
      if (dateFilter !== 'all' && order.date !== dateFilter) return false;
      if (statusFilter !== 'all' && order.status !== statusFilter) return false;

      if (normalizedQuery) {
        const productNames = order.items.map((item) => item.productName).join(' ');
        const searchFields = [order.purchaseNumber, order.supplier, order.invoice, productNames]
          .filter(Boolean)
          .map((value) => value.toLowerCase());

        if (!searchFields.some((value) => value.includes(normalizedQuery))) return false;
      }

      return true;
    });
  }, [orders, supplierFilter, dateFilter, statusFilter, query]);

  const stats = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    const todaysOrders = orders.filter((order) => order.date === today);

    return {
      todayCount: todaysOrders.length,
      totalBoughtToday: todaysOrders.reduce((sum, order) => sum + order.total, 0),
      productsBoughtToday: todaysOrders.reduce((sum, order) => sum + order.productCount, 0),
      activeSuppliers: new Set(orders.filter((order) => order.status !== 'cancelled').map((order) => order.supplier)).size,
    };
  }, [orders]);

  return (
    <div className="page products-page products-list-page">
      <header className="products-page-hero">
        <div>
          <p className="section-kicker">OPERACIÓN</p>
          <h1>Compras</h1>
          <p className="page-description">Gestiona compras con una arquitectura lista para que la siguiente historia conecte la recepción con inventario sin rehacer el módulo.</p>
        </div>

        <div className="hero-actions">
          <button type="button" className="button-primary" onClick={() => navigate('/compras/nueva')}>
            <Plus size={16} /> Nueva compra
          </button>
        </div>
      </header>

      {toast ? <div className={`toast-banner ${toast.type}`}>{toast.message}</div> : null}

      <section className="products-stats">
        <article className="stat-card">
          <div className="stat-icon">
            <ShoppingCart size={20} />
          </div>
          <div>
            <p className="stat-label">Compras del día</p>
            <p className="stat-value">{stats.todayCount}</p>
          </div>
        </article>

        <article className="stat-card">
          <div className="stat-icon stat-icon-info">
            <DollarSign size={20} />
          </div>
          <div>
            <p className="stat-label">Total comprado hoy</p>
            <p className="stat-value">${stats.totalBoughtToday.toLocaleString('es-AR', { maximumFractionDigits: 0 })}</p>
          </div>
        </article>

        <article className="stat-card">
          <div className="stat-icon stat-icon-warning">
            <Box size={20} />
          </div>
          <div>
            <p className="stat-label">Productos comprados hoy</p>
            <p className="stat-value">{stats.productsBoughtToday}</p>
          </div>
        </article>

        <article className="stat-card">
          <div className="stat-icon stat-icon-success">
            <Store size={20} />
          </div>
          <div>
            <p className="stat-label">Proveedores activos</p>
            <p className="stat-value">{stats.activeSuppliers}</p>
          </div>
        </article>
      </section>

      <section className="products-panel products-panel-full-width inventory-page-panel">
        <div className="products-toolbar">
          <div className="search-box">
            <Search size={18} />
            <input
              type="search"
              placeholder="Buscar por número, proveedor, producto o factura"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
        </div>

        <div className="products-filters products-filters-inline production-filters-grid">
          <div className="filter-group">
            <div className="filter-title">
              <Store size={16} /> Proveedor
            </div>
            <div className="filter-chips wrap">
              <button type="button" className={`filter-chip ${supplierFilter === 'all' ? 'active' : ''}`} onClick={() => setSupplierFilter('all')}>
                Todos
              </button>
              {suppliers.map((supplier) => (
                <button
                  key={supplier}
                  type="button"
                  className={`filter-chip ${supplierFilter === supplier ? 'active' : ''}`}
                  onClick={() => setSupplierFilter(supplier)}
                >
                  {supplier}
                </button>
              ))}
            </div>
          </div>

          <div className="filter-group">
            <div className="filter-title">
              <Filter size={16} /> Fecha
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

          <div className="filter-group">
            <div className="filter-title">
              <Sparkles size={16} /> Estado
            </div>
            <div className="filter-chips wrap">
              {purchaseStatusOptions.map((option) => (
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
        </div>

        {filteredOrders.length === 0 ? <div className="products-empty-state">No hay compras que coincidan con los filtros actuales.</div> : null}
        {filteredOrders.length > 0 ? (
          <div className="products-table-card">
            <PurchasesTable orders={filteredOrders} onView={(order) => navigate(`/compras/${order.id}`)} />
          </div>
        ) : null}
      </section>
    </div>
  );
}
