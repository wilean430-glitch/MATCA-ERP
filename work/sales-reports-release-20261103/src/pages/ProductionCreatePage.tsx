import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Factory, FileText, PackageCheck } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import { getProducts } from '@/domain/products/productsApi';
import type { Product } from '@/domain/products/types';
import { createProductionOrder, getNextProductionNumber } from '@/features/production/productionRepository';

type FormState = {
  orderNumber: string;
  date: string;
  responsible: string;
  productId: string;
  quantity: string;
  observations: string;
};

export function ProductionCreatePage() {
  const navigate = useNavigate();
  const { profile, user } = useAuth();
  const [products, setProducts] = useState<Product[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>({
    orderNumber: getNextProductionNumber(),
    date: new Date().toISOString().slice(0, 10),
    responsible: profile?.display_name ?? profile?.full_name ?? user?.email ?? '',
    productId: '',
    quantity: '1',
    observations: '',
  });

  useEffect(() => {
    let cancelled = false;

    async function loadProducts() {
      setLoadingProducts(true);
      try {
        const data = await getProducts();
        if (!cancelled) {
          setProducts(data);
        }
      } finally {
        if (!cancelled) {
          setLoadingProducts(false);
        }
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

  const availableProducts = useMemo(
    () =>
      products
        .filter(
          (product) =>
            product.is_active !== false &&
            product.is_raw_material !== true &&
            product.is_sellable !== false,
        )
        .sort((left, right) => (left.name ?? '').localeCompare(right.name ?? '')),
    [products],
  );

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const selectedProduct = availableProducts.find((product) => product.id === form.productId);
    const quantity = Number(form.quantity);

    if (!form.date || !form.responsible.trim() || !selectedProduct || !Number.isFinite(quantity) || quantity <= 0) {
      setError('Completa fecha, responsable, producto y una cantidad válida.');
      return;
    }

    setSaving(true);
    try {
      await createProductionOrder({
        date: form.date,
        productId: String(selectedProduct.id),
        productName: selectedProduct.name ?? String(selectedProduct.id),
        productSku: selectedProduct.sku ?? String(selectedProduct.id),
        quantity,
        responsible: form.responsible,
        observations: form.observations,
      });

      navigate('/produccion', {
        state: { toast: { type: 'success', message: 'Producción registrada correctamente.' } },
      });
    } catch (submissionError: any) {
      setError(submissionError?.message ?? 'No fue posible guardar la producción.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="page products-page product-workspace">
      <header className="products-page-hero">
        <div>
          <p className="section-kicker">OPERACIÓN</p>
          <h1>Nueva producción</h1>
          <p className="page-description">Registra órdenes de producción sin afectar todavía el inventario ni generar movimientos automáticos.</p>
        </div>

        <div className="hero-actions">
          <button type="button" className="button-secondary" onClick={() => navigate('/produccion')}>
            <ArrowLeft size={16} /> Cancelar
          </button>
        </div>
      </header>

      <section className="products-form-card production-form-shell">
        <div className="form-header">
          <div>
            <h3>Formulario de producción</h3>
            <p className="form-subtitle">La orden se guarda de forma local para dejar preparada la integración futura con inventario.</p>
          </div>
        </div>

        {error ? <div className="toast-banner error">{error}</div> : null}

        <form onSubmit={handleSubmit} className="product-form">
          <div className="form-section">
            <div className="section-heading">
              <span>
                <Factory size={16} /> Información general
              </span>
            </div>
            <div className="form-grid">
              <label className="input-group">
                <span>Número de producción</span>
                <input value={form.orderNumber} readOnly />
              </label>
              <label className="input-group">
                <span>Fecha</span>
                <input type="date" value={form.date} onChange={(event) => setForm((current) => ({ ...current, date: event.target.value }))} />
              </label>
              <label className="input-group full-width">
                <span>Responsable</span>
                <input value={form.responsible} onChange={(event) => setForm((current) => ({ ...current, responsible: event.target.value }))} />
              </label>
            </div>
          </div>

          <div className="form-section">
            <div className="section-heading">
              <span>
                <PackageCheck size={16} /> Producto
              </span>
            </div>
            <div className="form-grid">
              <label className="input-group full-width">
                <span>Producto terminado</span>
                <select value={form.productId} onChange={(event) => setForm((current) => ({ ...current, productId: event.target.value }))} disabled={loadingProducts}>
                  <option value="">Selecciona un producto</option>
                  {availableProducts.map((product) => (
                    <option key={product.id} value={product.id}>
                      {product.name} · {product.sku}
                    </option>
                  ))}
                </select>
              </label>
              <label className="input-group">
                <span>Cantidad a producir</span>
                <input type="number" min="1" value={form.quantity} onChange={(event) => setForm((current) => ({ ...current, quantity: event.target.value }))} />
              </label>
            </div>
            {!loadingProducts && availableProducts.length === 0 ? <div className="product-empty-layout">No hay productos terminados disponibles para registrar producción.</div> : null}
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
            <button type="button" className="button-secondary" onClick={() => navigate('/produccion')}>
              Cancelar
            </button>
            <button type="submit" className="button-primary" disabled={saving || loadingProducts || availableProducts.length === 0}>
              {saving ? 'Guardando…' : 'Guardar producción'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
