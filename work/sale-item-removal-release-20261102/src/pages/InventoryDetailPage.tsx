import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Box, Eye, LoaderCircle, MinusCircle, PlusCircle, Tag } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import { getProductById } from '@/domain/products/productsApi';
import type { Product } from '@/domain/products/types';
import InventoryMovementTable from '@/features/inventory/InventoryMovementTable';
import { getInventoryNumbers, getInventoryStatus } from '@/features/inventory/inventoryStatus';
import { getInventoryMovementsByProduct } from '@/lib/offline/localInventoryRepository';

export function InventoryDetailPage() {
  const navigate = useNavigate();
  const { primaryRole, user } = useAuth();
  const isSellerView = primaryRole === 'Vendedor';
  const { id } = useParams();
  const [product, setProduct] = useState<Product | null>(null);
  const [movementRows, setMovementRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function loadProduct() {
      if (!id) {
        setLoading(false);
        return;
      }

      const productId = id;

      setLoading(true);
      try {
        const data = await getProductById(productId);
        if (!cancelled) {
          setProduct(data);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void loadProduct();

    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    let cancelled = false;

    async function loadMovements() {
      if (!id) {
        if (!cancelled) setMovementRows([]);
        return;
      }

      const entries = await getInventoryMovementsByProduct(id, isSellerView ? user?.id ?? null : null);
      if (cancelled) return;

      setMovementRows(
        entries.map((entry) => {
          const date = new Date(entry.createdAt);
          const reason = String(entry.type || '').toUpperCase();

          return {
            id: entry.id,
            date: date.toLocaleDateString('es-AR'),
            time: date.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }),
              type: getMovementLabel(reason),
              quantity: entry.quantity,
              origin: entry.origin,
              user: entry.user,
              notes: simplifyMovementNotes(entry.notes),
          };
        }),
      );
    }

    void loadMovements();

    return () => {
      cancelled = true;
    };
  }, [id, isSellerView, user?.id]);

  const metrics = useMemo(() => (product ? getInventoryNumbers(product) : null), [product]);
  const status = useMemo(() => (product ? getInventoryStatus(product) : null), [product]);
  const movementSummary = useMemo(
    () =>
      movementRows.reduce(
        (summary, row) => {
          const quantity = Number(row.quantity ?? 0);
          if (quantity > 0) summary.inputs += quantity;
          if (quantity < 0) summary.outputs += Math.abs(quantity);
          return summary;
        },
        { inputs: 0, outputs: 0 },
      ),
    [movementRows],
  );

  return (
    <div className="page products-page product-workspace">
      <header className="products-page-hero">
        <div>
          <p className="section-kicker">OPERACIÓN</p>
          <h1>{product?.name ?? 'Detalle de inventario'}</h1>
          <p className="page-description">Consulta stock, costos y señalización operativa del producto en una vista de solo lectura preparada para futuros movimientos.</p>
        </div>

        <div className="hero-actions">
          <button type="button" className="button-secondary" onClick={() => navigate('/inventario')}>
            <ArrowLeft size={16} /> Volver al inventario
          </button>
        </div>
      </header>

      {loading ? (
        <div className="product-detail-card product-loading-card">
          <LoaderCircle size={18} className="spinner" /> Cargando detalle de inventario...
        </div>
      ) : null}

      {!loading && !product ? (
        <div className="product-detail-card product-empty-layout">
          <h3>Producto no encontrado</h3>
          <p className="form-subtitle">No fue posible recuperar la información del inventario solicitado.</p>
        </div>
      ) : null}

      {!loading && product && metrics && status ? (
        <div className="inventory-detail-layout">
          <section className="product-view-layout">
            <div className="products-form-card product-readonly-intro">
              <div className="summary-stat-row">
                <div className="stat-icon stat-icon-info">
                  <Eye size={20} />
                </div>
                <div>
                  <p className="stat-label">Estado inventario</p>
                  <p className="stat-value product-summary-value">{status.label}</p>
                </div>
              </div>
              <p className="page-description product-inline-description">Vista operativa centrada en stock actual, umbral mínimo y valorización del inventario.</p>
            </div>

            <div className="inventory-detail-summary">
              <div className="inventory-summary-tile">
                <PlusCircle size={18} />
                <span>Entradas</span>
                <strong>{movementSummary.inputs}</strong>
              </div>
              <div className="inventory-summary-tile">
                <MinusCircle size={18} />
                <span>Salidas</span>
                <strong>{movementSummary.outputs}</strong>
              </div>
              <div className="inventory-summary-tile">
                <Box size={18} />
                <span>Stock actual</span>
                <strong>{metrics.stock}</strong>
              </div>
            </div>

            <div className="product-detail-card product-detail-page-card">
              <div className="product-detail-card-inner">
                <div className="product-detail-image-panel">
                  {product.photo_path ? (
                    <img src={product.photo_path} alt={product.name} className="product-detail-image" />
                  ) : (
                    <div className="product-detail-image placeholder">
                      <Box size={36} />
                    </div>
                  )}
                </div>

                <div className="product-detail-main">
                  <div className="product-detail-header">
                    <div>
                      <p className={`badge ${status.badgeClassName}`}>{status.label}</p>
                      <h3>{product.name}</h3>
                      <p className="product-detail-subtitle">SKU {product.sku} · {product.category ?? 'Sin categoría'}</p>
                    </div>
                  </div>

                  <div className="product-detail-grid">
                    <div className="detail-row"><span>SKU</span><strong>{product.sku}</strong></div>
                    <div className="detail-row"><span>Código interno</span><strong>{product.internal_code ?? '-'}</strong></div>
                    <div className="detail-row"><span>Categoría</span><strong>{product.category ?? '-'}</strong></div>
                    <div className="detail-row"><span>Marca</span><strong>{product.brand ?? '-'}</strong></div>
                    <div className="detail-row"><span>Costo promedio</span><strong>${metrics.averageCost.toLocaleString('es-AR', { maximumFractionDigits: 2 })}</strong></div>
                    <div className="detail-row"><span>Precio venta</span><strong>${Number(product.sale_price ?? 0).toLocaleString('es-AR', { maximumFractionDigits: 2 })}</strong></div>
                    <div className="detail-row"><span>Stock actual</span><strong>{metrics.stock}</strong></div>
                    <div className="detail-row"><span>Stock mínimo</span><strong>{metrics.minimum}</strong></div>
                    <div className="detail-row"><span>Stock máximo</span><strong>{product.stock_max ?? '-'}</strong></div>
                    <div className="detail-row"><span>Estado</span><strong>{status.label}</strong></div>
                  </div>

                  <div className="product-detail-description">
                    <div className="detail-heading">
                      <Tag size={16} /> Información adicional
                    </div>
                    <p>{product.description ?? 'Sin información adicional disponible.'}</p>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <section className="products-form-card inventory-movements-section">
            <div className="form-header">
              <div>
                <h3>Historial de movimientos</h3>
                <p className="form-subtitle">
                  {isSellerView
                    ? 'Movimientos filtrados por vendedor: carga de ruta, ventas y cambios aplicados a inventario del vendedor.'
                    : 'Estructura preparada para entradas, salidas, ajustes, producción, ventas, compras, rutas y cambios.'}
                </p>
              </div>
            </div>

            <InventoryMovementTable rows={movementRows} />
          </section>
        </div>
      ) : null}
    </div>
  );
}

function getMovementLabel(reason: string) {
  if (reason.includes('PRODUCCION')) return 'Producción';
  if (reason.includes('COMPRA')) return 'Compra';
  if (reason.includes('VENTA')) return 'Venta';
  if (reason.includes('CARGA')) return 'Carga';
  if (reason.includes('CAMBIO')) return 'Cambio';
  if (reason.includes('AJUSTE')) return 'Ajuste';
  return 'Movimiento';
}

function simplifyMovementNotes(notes: string) {
  if (!notes) return '-';

  const parts = notes
    .split('|')
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((part) => !part.startsWith('usuario='))
    .filter((part) => !part.endsWith('_id=-'))
    .filter((part) => !part.includes('_id='))
    .map((part) => {
      const [key, value] = part.split('=');
      if (!key || value === undefined) return part;
      const label = {
        tienda: 'Tienda',
        articulo: 'Producto',
        sku: 'SKU',
        unidad: 'Unidad',
        stock_anterior: 'Antes',
        stock_nuevo: 'Despues',
        compra: 'Compra',
        produccion: 'Produccion',
        venta: 'Venta',
        cambio: 'Cambio',
        carga: 'Carga',
      }[key.trim()] ?? key.trim();
      return `${label}: ${value.trim()}`;
    });

  return parts.slice(0, 5).join(' · ') || '-';
}
