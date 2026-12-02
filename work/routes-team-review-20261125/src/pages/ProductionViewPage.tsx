import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, CheckCircle2, Eye, Factory, LoaderCircle, PackageCheck, Play, Tag, UserCircle2, XCircle } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import { getProductById } from '@/domain/products/productsApi';
import type { Product } from '@/domain/products/types';
import { getProductionOrderById, type ProductionOrder, type ProductionOrderStatus, updateProductionOrderStatus } from '@/features/production/productionRepository';
import { getProductionStatusMeta } from '@/features/production/productionStatus';

type ConfirmationAction = Extract<ProductionOrderStatus, 'in_progress' | 'completed' | 'cancelled'>;

const confirmationCopy: Record<ConfirmationAction, string> = {
  in_progress: '¿Deseas iniciar esta producción?',
  completed: '¿Deseas finalizar esta producción?',
  cancelled: '¿Deseas cancelar esta producción?',
};

export function ProductionViewPage() {
  const navigate = useNavigate();
  const { profile, user } = useAuth();
  const { id } = useParams();
  const [order, setOrder] = useState<ProductionOrder | null>(null);
  const [product, setProduct] = useState<Product | null>(null);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [confirmationAction, setConfirmationAction] = useState<ConfirmationAction | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function loadOrder() {
      if (!id) {
        setLoading(false);
        return;
      }

      try {
      const currentOrder = await getProductionOrderById(id);
      if (!cancelled) {
        setOrder(currentOrder);
      }

      if (!currentOrder?.productId) {
        if (!cancelled) setLoading(false);
        return;
      }

        const loadedProduct = await getProductById(currentOrder.productId);
        if (!cancelled) {
          setProduct(loadedProduct);
        }
      } catch (error: unknown) {
        if (!cancelled) setToast({ type: 'error', message: error instanceof Error ? error.message : 'No fue posible consultar la produccion.' });
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void loadOrder();
    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    if (!toast) return undefined;
    const timeoutId = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timeoutId);
  }, [toast]);

  const status = useMemo(() => (order ? getProductionStatusMeta(order.status) : null), [order]);
  const actorName = profile?.display_name ?? profile?.full_name ?? user?.email ?? order?.responsible ?? 'Sistema';

  async function handleStatusChange() {
    if (!order || !confirmationAction) return;

    try {
      const updated = await updateProductionOrderStatus(order.id, confirmationAction, actorName);
      setOrder(updated);
      setConfirmationAction(null);
      setToast({ type: 'success', message: `Estado actualizado a ${getProductionStatusMeta(updated.status).label}.` });
    } catch (error: any) {
      setToast({ type: 'error', message: error?.message ?? 'No fue posible actualizar la producción.' });
    }
  }

  function renderLifecycleActions(currentOrder: ProductionOrder) {
    if (currentOrder.status === 'completed') {
      return <span className="badge badge-success">Orden cerrada</span>;
    }

    if (currentOrder.status === 'cancelled') {
      return <span className="badge badge-danger">Orden cancelada</span>;
    }

    if (currentOrder.status === 'pending') {
      return (
        <div className="status-action-row">
          <button type="button" className="button-primary" onClick={() => setConfirmationAction('in_progress')}>
            <Play size={16} /> Iniciar producción
          </button>
          <button type="button" className="button-secondary button-danger" onClick={() => setConfirmationAction('cancelled')}>
            <XCircle size={16} /> Cancelar
          </button>
        </div>
      );
    }

    return (
      <div className="status-action-row">
        <button type="button" className="button-primary" onClick={() => setConfirmationAction('completed')}>
          <CheckCircle2 size={16} /> Finalizar producción
        </button>
        <button type="button" className="button-secondary button-danger" onClick={() => setConfirmationAction('cancelled')}>
          <XCircle size={16} /> Cancelar
        </button>
      </div>
    );
  }

  return (
    <div className="page products-page product-workspace">
      <header className="products-page-hero">
        <div>
          <p className="section-kicker">OPERACIÓN</p>
          <h1>{order?.orderNumber ?? 'Ver producción'}</h1>
          <p className="page-description">Ficha de consulta de la orden de producción, preparada para futuras integraciones con inventario y movimientos.</p>
        </div>

        <div className="hero-actions">
          <button type="button" className="button-secondary" onClick={() => navigate('/produccion')}>
            <ArrowLeft size={16} /> Volver a producción
          </button>
        </div>
      </header>

      {toast ? <div className={`toast-banner ${toast.type}`}>{toast.message}</div> : null}

      {loading ? (
        <div className="products-form-card product-loading-card">
          <LoaderCircle size={18} className="spinner" /> Cargando producción...
        </div>
      ) : null}

      {!loading && !order ? (
        <div className="products-form-card product-empty-layout">
          <h3>Producción no encontrada</h3>
          <p className="form-subtitle">No existe una orden registrada con ese identificador local.</p>
        </div>
      ) : null}

      {!loading && order && status ? (
        <section className="production-detail-stack">
          <div className="products-form-card product-readonly-intro">
            <div className="summary-stat-row">
              <div className="stat-icon stat-icon-info">
                <Eye size={20} />
              </div>
              <div>
                <p className="stat-label">Estado de la orden</p>
                <p className="stat-value product-summary-value">{status.label}</p>
              </div>
            </div>
            <p className="page-description product-inline-description">Al finalizar, la orden aplica receta activa, descuenta materias primas y registra movimientos de inventario.</p>
            {renderLifecycleActions(order)}
            {confirmationAction ? (
              <div className="confirmation-card">
                <p className="confirmation-text">{confirmationCopy[confirmationAction]}</p>
                <div className="form-actions">
                  <button type="button" className="button-secondary" onClick={() => setConfirmationAction(null)}>
                    Cancelar
                  </button>
                  <button type="button" className="button-primary" onClick={() => void handleStatusChange()}>
                    Aceptar
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          <div className="products-form-card">
            <div className="form-header">
              <div>
                <h3>Información general</h3>
                <p className="form-subtitle">Resumen operativo de la producción registrada.</p>
              </div>
              <span className={`badge ${status.badgeClassName}`}>{status.label}</span>
            </div>

            <div className="product-detail-grid">
              <div className="detail-row"><span>Número</span><strong>{order.orderNumber}</strong></div>
              <div className="detail-row"><span>Fecha</span><strong>{new Date(`${order.date}T12:00:00`).toLocaleDateString('es-AR')}</strong></div>
              <div className="detail-row"><span>Responsable</span><strong>{order.responsible}</strong></div>
              <div className="detail-row"><span>Estado</span><strong>{status.label}</strong></div>
            </div>
          </div>

          <div className="products-form-card">
            <div className="form-header">
              <div>
                <h3>Producto</h3>
                <p className="form-subtitle">Producto terminado seleccionado para la orden.</p>
              </div>
            </div>

            <div className="product-detail-grid">
              <div className="detail-row"><span>Producto</span><strong>{order.productName}</strong></div>
              <div className="detail-row"><span>SKU</span><strong>{order.productSku || product?.sku || '-'}</strong></div>
              <div className="detail-row"><span>Cantidad</span><strong>{order.quantity}</strong></div>
              <div className="detail-row"><span>Categoría</span><strong>{product?.category ?? '-'}</strong></div>
              <div className="detail-row"><span>Marca</span><strong>{product?.brand ?? '-'}</strong></div>
              <div className="detail-row"><span>Unidad</span><strong>{product?.unit ?? '-'}</strong></div>
            </div>
          </div>

          <div className="products-form-card">
            <div className="form-header">
              <div>
                <h3>Observaciones</h3>
              </div>
            </div>
            <div className="product-detail-description production-description-card">
              <div className="detail-heading">
                <Tag size={16} /> Notas operativas
              </div>
              <p>{order.observations || 'Sin observaciones registradas.'}</p>
            </div>
            <div className="production-detail-tags">
              <span className="product-attribute"><Factory size={16} /> Integra inventario al finalizar</span>
              <span className="product-attribute"><PackageCheck size={16} /> Usa receta activa (BOM)</span>
              <span className="product-attribute"><UserCircle2 size={16} /> Responsable: {order.responsible}</span>
            </div>
          </div>

          <div className="products-form-card">
            <div className="form-header">
              <div>
                <h3>Historial de eventos</h3>
                <p className="form-subtitle">Bitácora automática del ciclo de vida de la orden de producción.</p>
              </div>
            </div>

            <div className="product-table-wrapper">
              <table className="product-table mobile-records-table production-events-table">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Hora</th>
                    <th>Usuario</th>
                    <th>Acción</th>
                  </tr>
                </thead>
                <tbody>
                  {order.history.map((event) => {
                    const date = new Date(event.createdAt);
                    return (
                      <tr key={event.id} className="product-table-row">
                        <td data-label="Fecha">{date.toLocaleDateString('es-AR')}</td>
                        <td data-label="Hora">{date.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}</td>
                        <td data-label="Usuario">{event.user}</td>
                        <td data-label="Accion">{event.action}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}
