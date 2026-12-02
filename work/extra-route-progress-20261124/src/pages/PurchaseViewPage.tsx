import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, CheckCircle2, Eye, FileText, LoaderCircle, ShoppingCart, Store, UserCircle2, XCircle } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import { canTransition, getPurchaseOrderById, type PurchaseOrder, type PurchaseStatus, updatePurchaseOrderStatus } from '@/features/purchases/purchasesRepository';
import { getPurchaseStatusMeta } from '@/features/purchases/purchasesStatus';

type ConfirmationAction = Extract<PurchaseStatus, 'received' | 'cancelled'>;

const confirmationCopy: Record<ConfirmationAction, string> = {
  received: '¿Deseas marcar esta compra como recibida?',
  cancelled: '¿Deseas cancelar esta compra?',
};

export function PurchaseViewPage() {
  const navigate = useNavigate();
  const { profile, user } = useAuth();
  const { id } = useParams();
  const [order, setOrder] = useState<PurchaseOrder | null>(null);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [confirmationAction, setConfirmationAction] = useState<ConfirmationAction | null>(null);

  useEffect(() => {
    if (!id) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    void getPurchaseOrderById(id).then(order => { if (!cancelled) setOrder(order); })
      .catch(error => { if (!cancelled) setToast({ type: 'error', message: error.message }); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [id]);

  useEffect(() => {
    if (!toast) return undefined;
    const timeoutId = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timeoutId);
  }, [toast]);

  const status = useMemo(() => (order ? getPurchaseStatusMeta(order.status) : null), [order]);
  const actorName = profile?.display_name ?? profile?.full_name ?? user?.email ?? order?.responsible ?? 'Sistema';

  async function handleStatusChange() {
    if (!order || !confirmationAction) return;

    try {
      const updated = await updatePurchaseOrderStatus(order.id, confirmationAction, actorName);
      setOrder(updated);
      setConfirmationAction(null);
      setToast({ type: 'success', message: `Estado actualizado a ${getPurchaseStatusMeta(updated.status).label}.` });
    } catch (error: any) {
      setToast({ type: 'error', message: error?.message ?? 'No fue posible actualizar la compra.' });
    }
  }

  function renderActions(currentOrder: PurchaseOrder) {
    if (currentOrder.status === 'received') {
      return <span className="badge badge-success">Compra cerrada</span>;
    }

    if (currentOrder.status === 'cancelled') {
      return <span className="badge badge-danger">Compra cancelada</span>;
    }

    return (
      <div className="status-action-row">
        <button type="button" className="button-primary" onClick={() => setConfirmationAction('received')}>
          <CheckCircle2 size={16} /> Marcar como recibida
        </button>
        <button type="button" className="button-secondary button-danger" onClick={() => setConfirmationAction('cancelled')}>
          <XCircle size={16} /> Cancelar compra
        </button>
      </div>
    );
  }

  return (
    <div className="page products-page product-workspace">
      <header className="products-page-hero">
        <div>
          <p className="section-kicker">OPERACIÓN</p>
          <h1>{order?.purchaseNumber ?? 'Detalle de compra'}</h1>
          <p className="page-description">Ficha de consulta y control del estado de compra, preparada para la conexión futura con inventario.</p>
        </div>

        <div className="hero-actions">
          <button type="button" className="button-secondary" onClick={() => navigate('/compras')}>
            <ArrowLeft size={16} /> Volver a compras
          </button>
        </div>
      </header>

      {toast ? <div className={`toast-banner ${toast.type}`}>{toast.message}</div> : null}

      {loading ? (
        <div className="products-form-card product-loading-card">
          <LoaderCircle size={18} className="spinner" /> Cargando compra...
        </div>
      ) : null}

      {!loading && !order ? (
        <div className="products-form-card product-empty-layout">
          <h3>Compra no encontrada</h3>
          <p className="form-subtitle">No existe una compra registrada con ese identificador local.</p>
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
                <p className="stat-label">Estado de la compra</p>
                <p className="stat-value product-summary-value">{status.label}</p>
              </div>
            </div>
            <p className="page-description product-inline-description">La compra queda registrada y lista para que la siguiente historia agregue la entrada automática al inventario al recibirla.</p>
            {renderActions(order)}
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
                <p className="form-subtitle">Resumen operativo de la compra registrada.</p>
              </div>
              <span className={`badge ${status.badgeClassName}`}>{status.label}</span>
            </div>
            <div className="product-detail-grid">
              <div className="detail-row"><span>Número</span><strong>{order.purchaseNumber}</strong></div>
              <div className="detail-row"><span>Fecha</span><strong>{new Date(`${order.date}T12:00:00`).toLocaleDateString('es-AR')}</strong></div>
              <div className="detail-row"><span>Proveedor</span><strong>{order.supplier}</strong></div>
              <div className="detail-row"><span>Factura</span><strong>{order.invoice || '-'}</strong></div>
              <div className="detail-row"><span>Responsable</span><strong>{order.responsible}</strong></div>
              <div className="detail-row"><span>Estado</span><strong>{status.label}</strong></div>
            </div>
          </div>

          <div className="products-form-card">
            <div className="form-header">
              <div>
                <h3>Productos</h3>
                <p className="form-subtitle">Detalle de productos registrados en la compra.</p>
              </div>
            </div>
            <div className="product-table-wrapper">
              <table className="product-table mobile-records-table purchase-detail-table">
                <thead>
                  <tr>
                    <th>Producto</th>
                    <th>Cantidad</th>
                    <th>Costo unitario</th>
                    <th>Subtotal</th>
                  </tr>
                </thead>
                <tbody>
                  {order.items.map((item) => (
                    <tr key={item.id} className="product-table-row">
                      <td className="record-main" data-label="Producto">
                        <strong>{item.productName}</strong>
                        <div className="table-secondary-text">SKU {item.productSku || '-'}</div>
                      </td>
                      <td data-label="Cantidad">{item.quantity}</td>
                      <td data-label="Costo unitario">${item.unitCost.toLocaleString('es-AR', { maximumFractionDigits: 2 })}</td>
                      <td data-label="Subtotal">${item.subtotal.toLocaleString('es-AR', { maximumFractionDigits: 2 })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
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
                <FileText size={16} /> Notas operativas
              </div>
              <p>{order.observations || 'Sin observaciones registradas.'}</p>
            </div>
            <div className="production-detail-tags">
              <span className="product-attribute"><ShoppingCart size={16} /> Productos: {order.productCount}</span>
              <span className="product-attribute"><Store size={16} /> Proveedor: {order.supplier}</span>
              <span className="product-attribute"><UserCircle2 size={16} /> Responsable: {order.responsible}</span>
            </div>
          </div>

          <div className="products-form-card">
            <div className="form-header">
              <div>
                <h3>Resumen económico</h3>
              </div>
            </div>
            <div className="product-detail-grid">
              <div className="detail-row"><span>Subtotal</span><strong>${order.subtotal.toLocaleString('es-AR', { maximumFractionDigits: 2 })}</strong></div>
              <div className="detail-row"><span>Total</span><strong>${order.total.toLocaleString('es-AR', { maximumFractionDigits: 2 })}</strong></div>
            </div>
          </div>

          <div className="products-form-card">
            <div className="form-header">
              <div>
                <h3>Historial de eventos</h3>
                <p className="form-subtitle">Bitácora automática del ciclo de vida de la compra.</p>
              </div>
            </div>
            <div className="product-table-wrapper">
              <table className="product-table mobile-records-table purchase-events-table">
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
