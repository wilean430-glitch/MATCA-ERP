import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, DollarSign, FileText, PackagePlus, ShoppingCart, Trash2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import { getProducts } from '@/domain/products/productsApi';
import type { Product } from '@/domain/products/types';
import { isProductInType } from '@/features/products/productTypes';
import { createPurchaseOrder, getNextPurchaseNumber } from '@/features/purchases/purchasesRepository';
import { createLocalId } from '@/lib/offline/offlineTypes';

type PurchaseItemDraft = {
  id: string;
  productId: string;
  quantity: string;
  unitCost: string;
};

type FormState = {
  purchaseNumber: string;
  date: string;
  responsible: string;
  supplier: string;
  invoice: string;
  observations: string;
};

const emptyItem = (): PurchaseItemDraft => ({
  id: createLocalId('purchase_item_draft'),
  productId: '',
  quantity: '1',
  unitCost: '0',
});

export function PurchaseCreatePage() {
  const navigate = useNavigate();
  const { profile, user } = useAuth();
  const [products, setProducts] = useState<Product[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>({
    purchaseNumber: getNextPurchaseNumber(),
    date: new Date().toISOString().slice(0, 10),
    responsible: profile?.display_name ?? profile?.full_name ?? user?.email ?? '',
    supplier: '',
    invoice: '',
    observations: '',
  });
  const [items, setItems] = useState<PurchaseItemDraft[]>([emptyItem()]);

  useEffect(() => {
    let cancelled = false;

    async function loadProducts() {
      setLoadingProducts(true);
      try {
        const data = await getProducts();
        if (!cancelled) {
          setProducts(
            data.filter(
              (product) =>
                product.is_active !== false &&
                isProductInType(product, 'MATERIA_PRIMA') &&
                product.is_sellable !== true,
            ),
          );
        }
      } finally {
        if (!cancelled) setLoadingProducts(false);
      }
    }

    void loadProducts();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setForm((current) => ({
      ...current,
      responsible: current.responsible || profile?.display_name || profile?.full_name || user?.email || '',
    }));
  }, [profile?.display_name, profile?.full_name, user?.email]);

  const totals = useMemo(() => {
    const subtotal = items.reduce((sum, item) => sum + Number(item.quantity || 0) * Number(item.unitCost || 0), 0);
    const productCount = items.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
    return { subtotal, total: subtotal, productCount };
  }, [items]);

  function updateItem(id: string, patch: Partial<PurchaseItemDraft>) {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }

  function addItem() {
    setItems((current) => [...current, emptyItem()]);
  }

  function removeItem(id: string) {
    setItems((current) => (current.length === 1 ? current : current.filter((item) => item.id !== id)));
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (!form.date || !form.responsible.trim() || !form.supplier.trim()) {
      setError('Completa fecha, responsable y proveedor.');
      return;
    }

    const normalizedItems = items
      .map((item) => {
        const product = products.find((entry) => String(entry.id) === item.productId);
        return {
          product,
          quantity: Number(item.quantity),
          unitCost: Number(item.unitCost),
        };
      })
      .filter((item) => item.product);

    if (normalizedItems.length === 0 || normalizedItems.some((item) => !item.product || item.quantity <= 0 || item.unitCost < 0)) {
      setError('Agrega al menos un producto con cantidad y costo válidos.');
      return;
    }

    setSaving(true);
    try {
      await createPurchaseOrder({
        date: form.date,
        responsible: form.responsible,
        supplier: form.supplier,
        invoice: form.invoice,
        observations: form.observations,
        items: normalizedItems.map((item) => ({
          productId: String(item.product!.id),
          productName: item.product!.name ?? String(item.product!.id),
          productSku: item.product!.sku ?? String(item.product!.id),
          quantity: item.quantity,
          unitCost: item.unitCost,
        })),
      });

      navigate('/compras', {
        state: { toast: { type: 'success', message: 'Compra registrada correctamente.' } },
      });
    } catch (submissionError: any) {
      setError(submissionError?.message ?? 'No fue posible guardar la compra.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="page products-page product-workspace">
      <header className="products-page-hero">
        <div>
          <p className="section-kicker">OPERACIÓN</p>
          <h1>Nueva compra</h1>
          <p className="page-description">Registra compras y deja preparada la recepción futura sin modificar todavía el inventario.</p>
        </div>

        <div className="hero-actions">
          <button type="button" className="button-secondary" onClick={() => navigate('/compras')}>
            <ArrowLeft size={16} /> Cancelar
          </button>
        </div>
      </header>

      <section className="products-form-card production-form-shell">
        <div className="form-header">
          <div>
            <h3>Formulario de compra</h3>
            <p className="form-subtitle">Captura proveedor, productos y costos de forma estructurada con el mismo patrón operativo del ERP.</p>
          </div>
        </div>

        {error ? <div className="toast-banner error">{error}</div> : null}

        <form onSubmit={handleSubmit} className="product-form">
          <div className="form-section">
            <div className="section-heading">
              <span>
                <ShoppingCart size={16} /> Información general
              </span>
            </div>
            <div className="form-grid">
              <label className="input-group">
                <span>Número de compra</span>
                <input value={form.purchaseNumber} readOnly />
              </label>
              <label className="input-group">
                <span>Fecha</span>
                <input type="date" value={form.date} onChange={(event) => setForm((current) => ({ ...current, date: event.target.value }))} />
              </label>
              <label className="input-group">
                <span>Responsable</span>
                <input value={form.responsible} onChange={(event) => setForm((current) => ({ ...current, responsible: event.target.value }))} />
              </label>
              <label className="input-group">
                <span>Proveedor</span>
                <input value={form.supplier} onChange={(event) => setForm((current) => ({ ...current, supplier: event.target.value }))} placeholder="Nombre del proveedor" />
              </label>
              <label className="input-group full-width">
                <span>Factura (opcional)</span>
                <input value={form.invoice} onChange={(event) => setForm((current) => ({ ...current, invoice: event.target.value }))} placeholder="Número de factura" />
              </label>
            </div>
          </div>

          <div className="form-section">
            <div className="form-header compact-header">
              <div className="section-heading">
                <span>
                  <PackagePlus size={16} /> Productos
                </span>
              </div>
              <button type="button" className="button-secondary" onClick={addItem}>
                Agregar producto
              </button>
            </div>

            <div className="purchase-items-stack">
              {items.map((item, index) => {
                const subtotal = Number(item.quantity || 0) * Number(item.unitCost || 0);

                return (
                  <div key={item.id} className="purchase-item-card">
                    <div className="purchase-item-grid">
                      <label className="input-group purchase-item-product">
                        <span>Producto {index + 1}</span>
                        <select value={item.productId} onChange={(event) => updateItem(item.id, { productId: event.target.value })} disabled={loadingProducts}>
                          <option value="">Selecciona un producto</option>
                          {products.map((product) => (
                            <option key={product.id} value={product.id}>
                              {product.name} · {product.sku}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="input-group">
                        <span>Cantidad</span>
                        <input type="number" min="1" value={item.quantity} onChange={(event) => updateItem(item.id, { quantity: event.target.value })} />
                      </label>
                      <label className="input-group">
                        <span>Costo unitario</span>
                        <input type="number" min="0" step="0.01" value={item.unitCost} onChange={(event) => updateItem(item.id, { unitCost: event.target.value })} />
                      </label>
                      <div className="input-group purchase-item-subtotal">
                        <span>Subtotal</span>
                        <div className="purchase-subtotal-box">${subtotal.toLocaleString('es-AR', { maximumFractionDigits: 2 })}</div>
                      </div>
                      <div className="purchase-item-remove">
                        <button type="button" className="icon-button" title="Eliminar producto" onClick={() => removeItem(item.id)} disabled={items.length === 1}>
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="form-section">
            <div className="section-heading">
              <span>
                <DollarSign size={16} /> Resumen
              </span>
            </div>
            <div className="product-detail-grid">
              <div className="detail-row"><span>Subtotal</span><strong>${totals.subtotal.toLocaleString('es-AR', { maximumFractionDigits: 2 })}</strong></div>
              <div className="detail-row"><span>Total</span><strong>${totals.total.toLocaleString('es-AR', { maximumFractionDigits: 2 })}</strong></div>
              <div className="detail-row"><span>Productos</span><strong>{totals.productCount}</strong></div>
            </div>
          </div>

          <div className="form-section">
            <div className="section-heading">
              <span>
                <FileText size={16} /> Observaciones
              </span>
            </div>
            <div className="form-grid">
              <label className="input-group full-width">
                <span>Observaciones</span>
                <textarea rows={5} value={form.observations} onChange={(event) => setForm((current) => ({ ...current, observations: event.target.value }))} />
              </label>
            </div>
          </div>

          <div className="form-actions">
            <button type="button" className="button-secondary" onClick={() => navigate('/compras')}>
              Cancelar
            </button>
            <button type="submit" className="button-primary" disabled={saving || loadingProducts}>
              {saving ? 'Guardando…' : 'Guardar compra'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
