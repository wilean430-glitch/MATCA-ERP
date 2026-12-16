import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Box, CheckCircle2, Filter, Layers3, PackagePlus, RotateCcw, Search, Sparkles, Tag, TrendingUp } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import { getCurrentOperationOperatorId } from '@/domain/operators/operationScope';
import { getProducts } from '@/domain/products/productsApi';
import type { Product } from '@/domain/products/types';
import { getInventoryNumbers, getInventoryStatus, type InventoryStatusKey } from '@/features/inventory/inventoryStatus';
import InventoryTable from '@/features/inventory/InventoryTable';
import { getLocalInventoryForSeller } from '@/lib/offline/localInventoryRepository';
import { rebuildSellerInventoryFromMovements } from '@/lib/offline/initialDataSync';
import { createFictitiousRouteLoadAndApplyInventory } from '@/lib/offline/localRouteLoadRepository';
import { resetSellerTestFlow } from '@/features/seller/operation/resetSellerTestFlow';
import { WorkerDeliveries } from '@/features/loads/WorkerDeliveries';
import { explainInventoryError, refreshInventoryView } from '@/features/inventory/inventoryRefresh';

type StatusFilter = 'all' | InventoryStatusKey;

const statusFilters = [
  { value: 'all' as StatusFilter, label: 'Todos' },
  { value: 'normal' as StatusFilter, label: 'Normal' },
  { value: 'low' as StatusFilter, label: 'Bajo stock' },
  { value: 'out' as StatusFilter, label: 'Agotado' },
];

export function InventoryPage() {
  const navigate = useNavigate();
  const { currentMembership, currentOperator, operatorContext, primaryRole, user } = useAuth();
  const isSellerView = primaryRole === 'Vendedor' || primaryRole === 'Prospector';
  const operationOperatorId = useMemo(
    () => getCurrentOperationOperatorId({ currentOperator, currentMembership, operatorContext }),
    [currentMembership, currentOperator, operatorContext],
  );
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [brandFilter, setBrandFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [testLoadFeedback, setTestLoadFeedback] = useState('');
  const [creatingTestLoad, setCreatingTestLoad] = useState(false);
  const [resettingTestFlow, setResettingTestFlow] = useState(false);
  const [deliveryVersion, setDeliveryVersion] = useState(0);
  const [deliveryFeedback, setDeliveryFeedback] = useState('');
  const [inventoryWarning, setInventoryWarning] = useState('');
  useEffect(() => {
    const refresh = (event: Event) => {
      setDeliveryVersion(version => version + 1);
      setDeliveryFeedback((event as CustomEvent<{ cacheFresh: boolean }>).detail?.cacheFresh === false
        ? 'La recepción quedó confirmada en el servidor. Falta actualizar la copia de este teléfono: abre Sync para traer el saldo confirmado.' : '');
    };
    const refreshAfterSync = () => setDeliveryVersion(version => version + 1);
    const refreshWhenVisible = () => { if (document.visibilityState === 'visible') refreshAfterSync(); };
    window.addEventListener('delivery-inventory-confirmed', refresh);
    window.addEventListener('offline-sync-finished', refreshAfterSync);
    window.addEventListener('offline-data-refreshed', refreshAfterSync);
    window.addEventListener('online', refreshAfterSync);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      window.removeEventListener('delivery-inventory-confirmed', refresh);
      window.removeEventListener('offline-sync-finished', refreshAfterSync);
      window.removeEventListener('offline-data-refreshed', refreshAfterSync);
      window.removeEventListener('online', refreshAfterSync);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadProducts() {
      setLoading(true);
      try {
        const result = await refreshInventoryView({
          sellerView: isSellerView,
          sellerId: user?.id,
          operatorId: operationOperatorId,
          online: navigator.onLine,
          rebuildSellerInventory: rebuildSellerInventoryFromMovements,
          getProducts,
          getSellerInventory: getLocalInventoryForSeller,
        });

        if (!cancelled) {
          setProducts(result.products);
          setInventoryWarning(result.warning);
        }
      } catch (error) {
        if (!cancelled) {
          setInventoryWarning(`No se pudo leer el inventario: ${explainInventoryError(error)} Se conserva lo que ya estaba en pantalla; puedes reintentar.`);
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
  }, [isSellerView, operationOperatorId, user?.id, deliveryVersion]);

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
      totalPieces: products.reduce((total, product) => total + Number(product.current_stock ?? 0), 0),
      totalValue: totals.totalValue,
      lowStock: totals.lowStock,
      outOfStock: totals.outOfStock,
      healthy: Math.max(products.length - totals.lowStock - totals.outOfStock, 0),
      healthPercent: products.length > 0 ? Math.round((Math.max(products.length - totals.lowStock - totals.outOfStock, 0) / products.length) * 100) : 100,
    };
  }, [products]);
  const criticalProducts = useMemo(
    () =>
      products
        .filter((product) => getInventoryStatus(product).key !== 'normal')
        .sort((left, right) => Number(left.current_stock ?? 0) - Number(right.current_stock ?? 0))
        .slice(0, 4),
    [products],
  );

  async function createProspectorTestLoad() {
    if (!user?.id || primaryRole !== 'Prospector') return;

    setCreatingTestLoad(true);
    setTestLoadFeedback('');
    try {
      const catalog = await getProducts();
      const product = catalog.find((item) => item.is_raw_material !== true && String(item.item_type ?? '') !== 'MATERIA_PRIMA');
      if (!product?.id) throw new Error('No hay un producto terminado disponible para la carga de prueba.');

      await createFictitiousRouteLoadAndApplyInventory({
        sellerId: user.id,
        actor: 'Prueba autorizada',
        productId: String(product.id),
        quantity: 5,
        operatorId: operationOperatorId,
      });

      const sellerInventory = await getLocalInventoryForSeller(user.id, operationOperatorId);
      const quantityByProduct = new Map(sellerInventory.map((record) => [String(record.product_id ?? ''), Number(record.quantity ?? 0)]));
      setProducts(
        catalog
          .filter((item) => quantityByProduct.has(String(item.id ?? '')))
          .map((item) => ({ ...item, current_stock: Number(quantityByProduct.get(String(item.id ?? '')) ?? 0) })),
      );
      setTestLoadFeedback(`Carga local de prueba creada: 5 piezas de ${product.name}.`);
    } catch (error) {
      setTestLoadFeedback(error instanceof Error ? error.message : 'No se pudo crear la carga de prueba.');
    } finally {
      setCreatingTestLoad(false);
    }
  }

  async function resetProspectorTestFlow() {
    if (!user?.id || primaryRole !== 'Prospector') return;

    setResettingTestFlow(true);
    setTestLoadFeedback('');
    try {
      const result = await resetSellerTestFlow(user.id);
      setProducts([]);
      setTestLoadFeedback(
        `Prueba local reiniciada: ${result.visits} visita(s), ${result.sales} venta(s) y ${result.inventoryItems} registro(s) de inventario eliminados.`,
      );
    } catch (error) {
      setTestLoadFeedback(error instanceof Error ? error.message : 'No se pudo reiniciar la prueba local.');
    } finally {
      setResettingTestFlow(false);
    }
  }

  return (
    <div className="page products-page products-list-page inventory-page">
      {isSellerView && user?.id ? <WorkerDeliveries sellerId={user.id} operatorId={operationOperatorId} /> : null}
      {deliveryFeedback ? <p className="delivery-warning" role="status">{deliveryFeedback}</p> : null}
      {inventoryWarning ? <div className="delivery-warning" role="alert">
        <p>{inventoryWarning}</p>
        <button type="button" className="delivery-secondary" disabled={loading} onClick={() => setDeliveryVersion(version => version + 1)}>
          {loading ? 'Actualizando…' : 'Reintentar inventario'}
        </button>
      </div> : null}
      <header className="products-page-hero">
        <div>
          <p className="section-kicker">OPERACIÓN</p>
          <h1>Inventario</h1>
          <p className="page-description">
            {isSellerView
              ? 'Inventario asignado al vendedor para la operacion actual, listo para venta, cambios y cierre de ruta.'
              : 'Supervisa existencias, valor de inventario y señales de reposicion desde una vista limpia de control diario.'}
          </p>
          {currentOperator ? <p className="inventory-context-pill">Operador activo: {currentOperator.name}</p> : null}
          {import.meta.env.DEV && primaryRole === 'Prospector' && stats.totalPieces === 0 ? (
            <button type="button" className="primary-button" onClick={() => void createProspectorTestLoad()} disabled={creatingTestLoad}>
              <PackagePlus size={18} /> {creatingTestLoad ? 'Creando carga...' : 'Crear carga local de prueba'}
            </button>
          ) : null}
          {import.meta.env.DEV && primaryRole === 'Prospector' && stats.totalProducts > 0 ? (
            <button type="button" className="secondary-button" onClick={() => void resetProspectorTestFlow()} disabled={resettingTestFlow}>
              <RotateCcw size={18} /> {resettingTestFlow ? 'Reiniciando prueba...' : 'Reiniciar prueba local'}
            </button>
          ) : null}
          {testLoadFeedback ? <p className="inventory-context-pill">{testLoadFeedback}</p> : null}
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
            <Layers3 size={20} />
          </div>
          <div>
            <p className="stat-label">Piezas disponibles</p>
            <p className="stat-value">{stats.totalPieces}</p>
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
          <div className="stat-icon stat-icon-success">
            <CheckCircle2 size={20} />
          </div>
          <div>
            <p className="stat-label">Salud inventario</p>
            <p className="stat-value">{stats.healthPercent}%</p>
          </div>
        </article>

        <article className="stat-card">
          <div className="stat-icon stat-icon-warning">
            <AlertTriangle size={20} />
          </div>
          <div>
            <p className="stat-label">Alertas</p>
            <p className="stat-value">{stats.lowStock + stats.outOfStock}</p>
          </div>
        </article>
      </section>

      <section className="inventory-insight-strip">
        <div>
          <p className="section-kicker">LECTURA RAPIDA</p>
          <h3>{criticalProducts.length > 0 ? 'Productos que requieren atencion' : 'Inventario sin alertas criticas'}</h3>
        </div>
        <div className="inventory-alert-list">
          {criticalProducts.length > 0 ? (
            criticalProducts.map((product) => {
              const status = getInventoryStatus(product);
              return (
                <button key={product.id} type="button" className="inventory-alert-item" onClick={() => navigate(`/inventario/${product.id}`)}>
                  <span>{product.name}</span>
                  <strong>{status.label} · {Number(product.current_stock ?? 0)} pzas</strong>
                </button>
              );
            })
          ) : (
            <span className="inventory-clear-state">No hay productos agotados ni por debajo del minimo.</span>
          )}
        </div>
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
        {!loading && filteredProducts.length === 0 && !inventoryWarning ? <div className="products-empty-state">No hay productos que coincidan con los filtros actuales.</div> : null}
        {!loading && filteredProducts.length > 0 ? (
          <div className="products-table-card">
            <InventoryTable products={filteredProducts} onView={(product) => navigate(`/inventario/${product.id}`)} />
          </div>
        ) : null}
      </section>
    </div>
  );
}
