import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Box, Filter, Search, Sparkles, Tag, TrendingUp, XCircle } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import { getProducts } from '@/domain/products/productsApi';
import type { Product } from '@/domain/products/types';
import { getInventoryNumbers, getInventoryStatus, type InventoryStatusKey } from '@/features/inventory/inventoryStatus';
import InventoryTable from '@/features/inventory/InventoryTable';
import { getLocalInventoryForSeller } from '@/lib/offline/localInventoryRepository';

type StatusFilter = 'all' | InventoryStatusKey;

const statusFilters = [
  { value: 'all' as StatusFilter, label: 'Todos' },
  { value: 'normal' as StatusFilter, label: 'Normal' },
  { value: 'low' as StatusFilter, label: 'Bajo stock' },
  { value: 'out' as StatusFilter, label: 'Agotado' },
];

export function InventoryPage() {
  const navigate = useNavigate();
  const { primaryRole, user } = useAuth();
  const isSellerView = primaryRole === 'Vendedor';
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [brandFilter, setBrandFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  useEffect(() => {
    let cancelled = false;

    async function loadProducts() {
      setLoading(true);
      try {
        const [data, sellerInventory] = await Promise.all([
          getProducts(),
          isSellerView && user?.id ? getLocalInventoryForSeller(user.id) : Promise.resolve([]),
        ]);

        const sellerInventoryByProduct = new Map<string, number>(
          sellerInventory.map((record) => [String(record.product_id ?? ''), Number(record.quantity ?? 0)]),
        );

        const inventoryData = isSellerView
          ? data
              .filter((product) => sellerInventoryByProduct.has(String(product.id ?? '')))
              .map((product) => ({
                ...product,
                current_stock: Number(sellerInventoryByProduct.get(String(product.id ?? '')) ?? 0),
              }))
          : data;

        if (!cancelled) {
          setProducts(inventoryData);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void loadProducts();

    return () => {
      cancelled = true;
    };
  }, [isSellerView, user?.id]);

  const categories = useMemo(
    () => Array.from(new Set(products.map((product) => product.category).filter(Boolean) as string[])).sort(),
    [products],
  );

  const brands = useMemo(
    () => Array.from(new Set(products.map((product) => product.brand).filter(Boolean) as string[])).sort(),
    [products],
  );

  const filteredProducts = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();

    return products.filter((product) => {
      const status = getInventoryStatus(product);

      if (categoryFilter !== 'all' && product.category !== categoryFilter) return false;
      if (brandFilter !== 'all' && product.brand !== brandFilter) return false;
      if (statusFilter !== 'all' && status.key !== statusFilter) return false;

      if (normalizedQuery) {
        const searchFields = [product.name, product.sku, product.internal_code, product.barcode]
          .filter(Boolean)
          .map((value) => String(value).toLowerCase());

        if (!searchFields.some((value) => value.includes(normalizedQuery))) {
          return false;
        }
      }

      return true;
    });
  }, [products, categoryFilter, brandFilter, statusFilter, query]);

  const stats = useMemo(() => {
    const totals = products.reduce(
      (accumulator, product) => {
        const metrics = getInventoryNumbers(product);
        const status = getInventoryStatus(product);

        accumulator.totalValue += metrics.inventoryValue;
        if (status.key === 'low') accumulator.lowStock += 1;
        if (status.key === 'out') accumulator.outOfStock += 1;
        return accumulator;
      },
      { totalValue: 0, lowStock: 0, outOfStock: 0 },
    );

    return {
      totalProducts: products.length,
      totalValue: totals.totalValue,
      lowStock: totals.lowStock,
      outOfStock: totals.outOfStock,
    };
  }, [products]);

  return (
    <div className="page products-page products-list-page">
      <header className="products-page-hero">
        <div>
          <p className="section-kicker">OPERACIÓN</p>
          <h1>Inventario</h1>
          <p className="page-description">
            {isSellerView
              ? 'Consulta de solo lectura del inventario asignado al vendedor y su estado operativo.'
              : 'Supervisa existencias, valor de inventario y señales de reposición sin mezclar formularios ni paneles secundarios.'}
          </p>
        </div>
      </header>

      <section className="products-stats">
        <article className="stat-card">
          <div className="stat-icon">
            <Box size={20} />
          </div>
          <div>
            <p className="stat-label">Productos registrados</p>
            <p className="stat-value">{stats.totalProducts}</p>
          </div>
        </article>

        <article className="stat-card">
          <div className="stat-icon stat-icon-info">
            <TrendingUp size={20} />
          </div>
          <div>
            <p className="stat-label">Valor inventario</p>
            <p className="stat-value">${stats.totalValue.toLocaleString('es-AR', { maximumFractionDigits: 0 })}</p>
          </div>
        </article>

        <article className="stat-card">
          <div className="stat-icon stat-icon-warning">
            <AlertTriangle size={20} />
          </div>
          <div>
            <p className="stat-label">Bajo stock</p>
            <p className="stat-value">{stats.lowStock}</p>
          </div>
        </article>

        <article className="stat-card">
          <div className="stat-icon stat-icon-danger">
            <XCircle size={20} />
          </div>
          <div>
            <p className="stat-label">Agotados</p>
            <p className="stat-value">{stats.outOfStock}</p>
          </div>
        </article>
      </section>

      <section className="products-panel products-panel-full-width inventory-page-panel">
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
              <button type="button" className={`filter-chip ${categoryFilter === 'all' ? 'active' : ''}`} onClick={() => setCategoryFilter('all')}>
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
              <button type="button" className={`filter-chip ${brandFilter === 'all' ? 'active' : ''}`} onClick={() => setBrandFilter('all')}>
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

        {loading ? <div className="products-empty-state">Cargando inventario...</div> : null}
        {!loading && filteredProducts.length === 0 ? <div className="products-empty-state">No hay productos que coincidan con los filtros actuales.</div> : null}
        {!loading && filteredProducts.length > 0 ? (
          <div className="products-table-card">
            <InventoryTable products={filteredProducts} onView={(product) => navigate(`/inventario/${product.id}`)} />
          </div>
        ) : null}
      </section>
    </div>
  );
}