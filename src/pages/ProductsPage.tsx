import { useEffect, useMemo, useState } from 'react';
import {
  Box,
  CheckCircle2,
  Filter,
  Plus,
  Search,
  Sparkles,
  Tag,
  TrendingUp,
  XCircle,
} from 'lucide-react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { getProducts, toggleProductActive } from '@/domain/products/productsApi';
import type { Product } from '@/domain/products/types';
import ProductTable from '@/features/products/ProductTable';
import ProductStatusDialog from '@/features/products/ProductStatusDialog';
import {
  getQueryFromTab,
  getTabFromQuery,
  getTypeCopy,
  isProductInType,
  PRODUCT_TYPE_TABS,
} from '@/features/products/productTypes';

type StatusFilter = 'all' | 'active' | 'inactive';
type ToastState = { type: 'success' | 'error'; message: string };

const statusFilters = [
  { value: 'all' as StatusFilter, label: 'Todos' },
  { value: 'active' as StatusFilter, label: 'Activos' },
  { value: 'inactive' as StatusFilter, label: 'Inactivos' },
];

export function ProductsPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [brandFilter, setBrandFilter] = useState('all');
  const [toast, setToast] = useState<ToastState | null>(null);
  const [togglingProductId, setTogglingProductId] = useState<string | null>(null);
  const [statusConfirmation, setStatusConfirmation] = useState<{ product: Product; active: boolean } | null>(null);
  const [confirmationError, setConfirmationError] = useState<string | null>(null);

  const activeTab = getTabFromQuery(searchParams.get('tab'));
  const typeCopy = getTypeCopy(activeTab);

  async function load() {
    setLoading(true);
    try {
      const data = await getProducts();
      setProducts(data);
      return data;
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    const state = location.state as { toast?: ToastState } | null;
    if (state?.toast) {
      setToast(state.toast);
      navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
    }
  }, [location.pathname, location.search, location.state, navigate]);

  useEffect(() => {
    if (!toast) {
      return undefined;
    }

    const timeoutId = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timeoutId);
  }, [toast]);

  const scopedProducts = useMemo(
    () => products.filter((product) => isProductInType(product, activeTab)),
    [activeTab, products],
  );

  const categories = useMemo(
    () => Array.from(new Set(scopedProducts.map((product) => product.category).filter(Boolean) as string[])).sort(),
    [scopedProducts],
  );

  const brands = useMemo(
    () => Array.from(new Set(scopedProducts.map((product) => product.brand).filter(Boolean) as string[])).sort(),
    [scopedProducts],
  );

  const filteredProducts = useMemo(
    () =>
      scopedProducts.filter((product) => {
        const normalizedQuery = query.trim().toLowerCase();
        if (statusFilter === 'active' && product.is_active === false) return false;
        if (statusFilter === 'inactive' && product.is_active !== false) return false;
        if (categoryFilter !== 'all' && product.category !== categoryFilter) return false;
        if (brandFilter !== 'all' && product.brand !== brandFilter) return false;
        if (normalizedQuery) {
          const searchFields = [product.name, product.sku, product.internal_code, product.barcode]
            .filter(Boolean)
            .map((value) => String(value).toLowerCase());
          if (!searchFields.some((value) => value.includes(normalizedQuery))) {
            return false;
          }
        }
        return true;
      }),
    [brandFilter, categoryFilter, query, scopedProducts, statusFilter],
  );

  const stats = useMemo(() => {
    const active = scopedProducts.filter((product) => product.is_active !== false).length;
    const inactive = scopedProducts.length - active;
    const inventoryEstimated = scopedProducts.reduce((total, product) => {
      const stock = Number(product.current_stock ?? 0);
      const price = Number(product.sale_price ?? 0);
      return total + stock * price;
    }, 0);

    return {
      total: scopedProducts.length,
      active,
      inactive,
      inventoryEstimated,
    };
  }, [scopedProducts]);

  function handleToggle(id: string, active: boolean) {
    if (togglingProductId || statusConfirmation) return;
    const product = products.find(item => item.id === id);
    if (!product) return;
    setConfirmationError(null);
    setStatusConfirmation({ product, active });
  }

  async function confirmStatusChange() {
    if (!statusConfirmation || togglingProductId) return;
    const { product, active } = statusConfirmation;
    const id = product.id!;
    setTogglingProductId(id);
    setConfirmationError(null);
    try {
      await toggleProductActive(id, active);
      await load();
      setStatusConfirmation(null);
      setToast({
        type: 'success',
        message: active
          ? activeTab === 'MATERIA_PRIMA'
            ? 'Materia prima activada correctamente.'
            : 'Producto activado correctamente.'
          : activeTab === 'MATERIA_PRIMA'
            ? 'Materia prima desactivada correctamente.'
            : 'Producto desactivado correctamente.',
      });
    } catch (error: any) {
      setConfirmationError(error?.message ?? 'No se pudo cambiar el estado. Intenta nuevamente.');
    } finally {
      setTogglingProductId(null);
    }
  }

  function handleEdit(product: Product) {
    navigate(`/productos/${product.id}/editar?tab=${getQueryFromTab(activeTab)}`);
  }

  function handleView(product: Product) {
    navigate(`/productos/${product.id}?tab=${getQueryFromTab(activeTab)}`);
  }

  function handleClearSearch() {
    setQuery('');
  }

  function handleChangeTab(nextTab: 'PRODUCTO_TERMINADO' | 'MATERIA_PRIMA') {
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('tab', getQueryFromTab(nextTab));
    setSearchParams(nextParams, { replace: true });
  }

  return (
    <div className="page products-page products-list-page">
      <header className="products-page-hero">
        <div>
          <p className="section-kicker">CATÁLOGO</p>
          <h1>Productos</h1>
          <p className="page-description">Administra catálogo, precios, stock y estado sin cambiar la lógica actual.</p>

          <div className="products-tabs" role="tablist" aria-label="Tipo de artículo">
            {PRODUCT_TYPE_TABS.map((tab) => (
              <button
                key={tab.value}
                type="button"
                className={`filter-chip ${activeTab === tab.value ? 'active' : ''}`}
                role="tab"
                aria-selected={activeTab === tab.value}
                onClick={() => handleChangeTab(tab.value)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="hero-actions">
          <button
            type="button"
            className="button-primary"
            onClick={() => navigate(`/productos/nuevo?tab=${getQueryFromTab(activeTab)}`)}
          >
            <Plus size={16} /> {activeTab === 'MATERIA_PRIMA' ? 'Nueva materia prima' : 'Nuevo producto'}
          </button>
        </div>
      </header>

      {toast ? <div className={`toast-banner ${toast.type}`}>{toast.message}</div> : null}

      <section className="products-stats">
        <article className="stat-card">
          <div className="stat-icon">
            <Box size={20} />
          </div>
          <div>
            <p className="stat-label">Total {typeCopy.plural}</p>
            <p className="stat-value">{stats.total}</p>
          </div>
        </article>

        <article className="stat-card">
          <div className="stat-icon stat-icon-success">
            <CheckCircle2 size={20} />
          </div>
          <div>
            <p className="stat-label">Activos</p>
            <p className="stat-value">{stats.active}</p>
          </div>
        </article>

        <article className="stat-card">
          <div className="stat-icon stat-icon-warning">
            <XCircle size={20} />
          </div>
          <div>
            <p className="stat-label">Inactivos</p>
            <p className="stat-value">{stats.inactive}</p>
          </div>
        </article>

        <article className="stat-card">
          <div className="stat-icon stat-icon-info">
            <TrendingUp size={20} />
          </div>
          <div>
            <p className="stat-label">Valor estimado</p>
            <p className="stat-value">${stats.inventoryEstimated.toLocaleString('es-AR', { maximumFractionDigits: 0 })}</p>
          </div>
        </article>
      </section>

      <section className="products-panel products-panel-full-width">
        <div className="products-toolbar">
          <div className="search-box">
            <Search size={18} />
            <input
              type="search"
              placeholder="Buscar por nombre, SKU, código interno o código de barras"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>

          <div className="toolbar-actions">
            <button type="button" className="button-ghost" onClick={handleClearSearch}>
              Limpiar
            </button>
          </div>
        </div>

        <div className="products-filters products-filters-inline">
          <div className="filter-group">
            <div className="filter-title">
              <Filter size={16} /> Estado
            </div>
            <div className="filter-chips">
              {statusFilters.map((filter) => (
                <button
                  key={filter.value}
                  type="button"
                  className={`filter-chip ${statusFilter === filter.value ? 'active' : ''}`}
                  onClick={() => setStatusFilter(filter.value)}
                >
                  {filter.label}
                </button>
              ))}
            </div>
          </div>

          <div className="filter-group">
            <div className="filter-title">
              <Tag size={16} /> Categoría
            </div>
            <div className="filter-chips wrap">
              <button
                type="button"
                className={`filter-chip ${categoryFilter === 'all' ? 'active' : ''}`}
                onClick={() => setCategoryFilter('all')}
              >
                Todas
              </button>
              {categories.map((category) => (
                <button
                  key={category}
                  type="button"
                  className={`filter-chip ${categoryFilter === category ? 'active' : ''}`}
                  onClick={() => setCategoryFilter(category)}
                >
                  {category}
                </button>
              ))}
            </div>
          </div>

          <div className="filter-group">
            <div className="filter-title">
              <Sparkles size={16} /> Marca
            </div>
            <div className="filter-chips wrap">
              <button
                type="button"
                className={`filter-chip ${brandFilter === 'all' ? 'active' : ''}`}
                onClick={() => setBrandFilter('all')}
              >
                Todas
              </button>
              {brands.map((brand) => (
                <button
                  key={brand}
                  type="button"
                  className={`filter-chip ${brandFilter === brand ? 'active' : ''}`}
                  onClick={() => setBrandFilter(brand)}
                >
                  {brand}
                </button>
              ))}
            </div>
          </div>
        </div>

        {loading ? <div className="products-empty-state">Cargando productos...</div> : null}

        {!loading && filteredProducts.length === 0 ? (
          <div className="products-empty-state">No hay {typeCopy.plural} que coincidan con los filtros actuales.</div>
        ) : null}

        {!loading && filteredProducts.length > 0 ? (
          <div className="products-table-card">
            <ProductTable
              products={filteredProducts}
              onEdit={handleEdit}
              onView={handleView}
              onToggleActive={handleToggle}
              viewType={activeTab}
              busy={Boolean(togglingProductId)}
            />
          </div>
        ) : null}
      </section>
      {statusConfirmation ? (
        <ProductStatusDialog
          product={statusConfirmation.product}
          active={statusConfirmation.active}
          busy={Boolean(togglingProductId)}
          error={confirmationError}
          onCancel={() => { if (!togglingProductId) setStatusConfirmation(null); }}
          onConfirm={() => void confirmStatusChange()}
        />
      ) : null}
    </div>
  );
}
