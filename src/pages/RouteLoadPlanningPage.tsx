import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useAuth } from '@/app/providers/AuthProvider';
import { CheckCircle2, Clock3, History, Package, Plus, RefreshCw, Route, Truck, User } from 'lucide-react';
import { filterProductsForOperator, getCurrentOperationOperatorId } from '@/domain/operators/operationScope';
import { getOperatorProducts } from '@/domain/operators/operatorsApi';
import { getProducts } from '@/domain/products/productsApi';
import type { Product } from '@/domain/products/types';
import { isProductInType } from '@/features/products/productTypes';
import { getInventoryMovementsByProduct, getLocalInventoryForSeller } from '@/lib/offline/localInventoryRepository';
import { createRouteLoad, getCachedRouteLoadsBySeller, receiveRouteLoad } from '@/lib/offline/localRouteLoadRepository';
import { supabase } from '@/lib/supabase/client';

type SellerOption = {
  id: string;
  label: string;
};

type LoadLine = {
  productId: string;
  quantity: number;
};

const initialLines: LoadLine[] = [{ productId: '', quantity: 0 }, { productId: '', quantity: 0 }, { productId: '', quantity: 0 }];

export function RouteLoadPlanningPage() {
  const { user, profile, currentOperator, currentMembership, operatorContext } = useAuth();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [sellerOptions, setSellerOptions] = useState<SellerOption[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [selectedSellerId, setSelectedSellerId] = useState('');
  const [lines, setLines] = useState<LoadLine[]>(initialLines);
  const [inventoryRows, setInventoryRows] = useState<Array<{ productId: string; productName: string; quantity: number }>>([]);
  const [loadRows, setLoadRows] = useState<Array<Record<string, unknown>>>([]);
  const [historyProductId, setHistoryProductId] = useState('');
  const [movementRows, setMovementRows] = useState<Array<{ id: string; createdAt: string; reason: string; quantity: number; origin: string }>>([]);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const operationOperatorId = useMemo(
    () => getCurrentOperationOperatorId({ currentOperator, currentMembership, operatorContext }),
    [currentMembership, currentOperator, operatorContext],
  );

  useEffect(() => {
    let cancelled = false;

    async function loadData() {
      setLoading(true);
      try {
        const [allProducts, operatorProducts, sellers] = await Promise.all([
          getProducts(),
          operationOperatorId ? getOperatorProducts(operationOperatorId).catch(() => []) : Promise.resolve([]),
          fetchSellerOptions(operationOperatorId),
        ]);
        if (cancelled) return;

        setProducts(
          filterProductsForOperator({
            products: allProducts as unknown as Record<string, unknown>[],
            operatorId: operationOperatorId,
            operatorProducts: operatorProducts as Record<string, unknown>[],
            ability: 'can_load',
          }).filter(
            (product) =>
              product.is_active !== false &&
              isProductInType(product as Product, 'PRODUCTO_TERMINADO') &&
              product.is_sellable !== false,
          ) as unknown as Product[],
        );
        setSellerOptions(sellers);
        if (sellers.length > 0) {
          setSelectedSellerId((current) => current || sellers[0].id);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadData();

    return () => {
      cancelled = true;
    };
  }, [operationOperatorId]);

  useEffect(() => {
    let cancelled = false;

    async function loadSellerInventory() {
      if (!selectedSellerId) {
        setInventoryRows([]);
        setLoadRows([]);
        return;
      }

      const [inventory, routeLoads] = await Promise.all([
        getLocalInventoryForSeller(selectedSellerId, operationOperatorId),
        getCachedRouteLoadsBySeller(selectedSellerId, operationOperatorId),
      ]);

      if (cancelled) return;

      const names = new Map(products.map((product) => [String(product.id), product.name]));
      const rows = inventory
        .map((record) => ({
          productId: String(record.product_id ?? ''),
          productName: names.get(String(record.product_id ?? '')) ?? String(record.product_id ?? 'Producto'),
          quantity: Number(record.quantity ?? 0),
        }))
        .filter((row) => row.productId)
        .sort((left, right) => left.productName.localeCompare(right.productName));

      setInventoryRows(rows);
      setLoadRows(routeLoads);
      if (rows.length > 0) {
        setHistoryProductId((current) => (current && rows.some((row) => row.productId === current) ? current : rows[0].productId));
      } else {
        setHistoryProductId('');
      }
    }

    void loadSellerInventory();

    return () => {
      cancelled = true;
    };
  }, [operationOperatorId, selectedSellerId, products]);

  useEffect(() => {
    let cancelled = false;

    async function loadMovementHistory() {
      if (!selectedSellerId || !historyProductId) {
        setMovementRows([]);
        return;
      }

      const movements = await getInventoryMovementsByProduct(historyProductId, selectedSellerId);
      if (cancelled) return;

      setMovementRows(
        movements.map((movement) => ({
          id: movement.id,
          createdAt: new Date(movement.createdAt).toLocaleString('es-AR'),
          reason: String(movement.type || ''),
          quantity: Number(movement.quantity ?? 0),
          origin: movement.origin,
        })),
      );
    }

    void loadMovementHistory();

    return () => {
      cancelled = true;
    };
  }, [selectedSellerId, historyProductId]);

  const productById = useMemo(() => {
    return new Map(products.map((product) => [String(product.id), product]));
  }, [products]);

  const pendingLoads = useMemo(() => loadRows.filter((row) => !row.inventory_applied_at && String(row.status ?? '').toLowerCase() !== 'received'), [loadRows]);
  const receivedLoads = useMemo(() => loadRows.filter((row) => row.inventory_applied_at || String(row.status ?? '').toLowerCase() === 'received'), [loadRows]);
  const totalSellerStock = useMemo(() => inventoryRows.reduce((total, row) => total + Number(row.quantity ?? 0), 0), [inventoryRows]);
  const draftLineCount = useMemo(() => lines.filter((line) => line.productId && Number(line.quantity) > 0).length, [lines]);

  const actor = String(profile?.display_name ?? profile?.full_name ?? user?.email ?? 'Sistema');
  async function submitRouteLoad(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!selectedSellerId) {
      setFeedback({ type: 'error', message: 'Selecciona un vendedor o prospectista para registrar la carga.' });
      return;
    }

    const normalized = new Map<string, number>();
    for (const line of lines) {
      const productId = String(line.productId ?? '');
      const quantity = Number(line.quantity ?? 0);
      if (!productId || !Number.isFinite(quantity) || quantity <= 0) continue;
      normalized.set(productId, Number(normalized.get(productId) ?? 0) + quantity);
    }

    if (normalized.size === 0) {
      setFeedback({ type: 'error', message: 'Debes ingresar al menos un producto con cantidad mayor a cero.' });
      return;
    }
    if (!operationOperatorId) {
      setFeedback({ type: 'error', message: 'No se encontro un operador activo para registrar la carga.' });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      await createRouteLoad({
        sellerId: selectedSellerId,
        actor,
        operatorId: operationOperatorId,
        items: [...normalized.entries()].map(([productId, quantity]) => ({ productId, quantity })),
      });

      setLines(initialLines);
      const [inventory, routeLoads] = await Promise.all([
        getLocalInventoryForSeller(selectedSellerId, operationOperatorId),
        getCachedRouteLoadsBySeller(selectedSellerId, operationOperatorId),
      ]);

      const rows = inventory
        .map((record) => ({
          productId: String(record.product_id ?? ''),
          productName: productById.get(String(record.product_id ?? ''))?.name ?? String(record.product_id ?? 'Producto'),
          quantity: Number(record.quantity ?? 0),
        }))
        .filter((row) => row.productId)
        .sort((left, right) => left.productName.localeCompare(right.productName));

      setInventoryRows(rows);
      setLoadRows(routeLoads);
      setFeedback({ type: 'success', message: 'Carga creada en estado pendiente. El inventario se aplicara cuando el vendedor la reciba.' });
    } catch (error) {
      setFeedback({ type: 'error', message: error instanceof Error ? error.message : 'No fue posible crear la carga.' });
    } finally {
      setSaving(false);
    }
  }

  async function handleReceiveRouteLoad(routeLoadId: string) {
    if (!selectedSellerId) return;

    setSaving(true);
    setFeedback(null);
    try {
      const result = await receiveRouteLoad(routeLoadId, actor);
      const [inventory, routeLoads] = await Promise.all([
        getLocalInventoryForSeller(selectedSellerId, operationOperatorId),
        getCachedRouteLoadsBySeller(selectedSellerId, operationOperatorId),
      ]);

      const rows = inventory
        .map((record) => ({
          productId: String(record.product_id ?? ''),
          productName: productById.get(String(record.product_id ?? ''))?.name ?? String(record.product_id ?? 'Producto'),
          quantity: Number(record.quantity ?? 0),
        }))
        .filter((row) => row.productId)
        .sort((left, right) => left.productName.localeCompare(right.productName));

      setInventoryRows(rows);
      setLoadRows(routeLoads);
      setFeedback({
        type: 'success',
        message: result.applied ? 'Carga recibida. Se actualizo el inventario del vendedor y del almacen.' : 'La carga ya habia sido recibida.',
      });
    } catch (error) {
      setFeedback({ type: 'error', message: error instanceof Error ? error.message : 'No fue posible recibir la carga.' });
    } finally {
      setSaving(false);
    }
  }

  function updateLine(index: number, next: Partial<LoadLine>) {
    setLines((current) => current.map((line, lineIndex) => (lineIndex === index ? { ...line, ...next } : line)));
  }

  return (
    <main className="responsive-operation-page" style={styles.page}>
      <header className="responsive-header" style={styles.header}>
        <div>
          <p style={styles.kicker}>CARGA</p>
          <h1 style={styles.title}>Carga de vendedores y prospectistas</h1>
          <p style={styles.subtitle}>Prepara producto para ruta, valida pendientes y revisa inventario asignado.</p>
        </div>
        <button type="button" style={styles.secondaryButton} onClick={() => window.location.reload()}>
          <RefreshCw size={22} />
          Actualizar
        </button>
      </header>

      <section style={styles.hero}>
        <div style={styles.heroIcon}>
          <Truck size={34} />
        </div>
        <div>
          <p style={styles.kicker}>OPERACION</p>
          <h2 style={styles.heroTitle}>{pendingLoads.length} cargas pendientes</h2>
          <p style={styles.heroText}>El inventario del vendedor se aplica cuando la carga se recibe.</p>
        </div>
      </section>

      <section className="responsive-summary-grid" style={styles.metricGrid}>
        <Metric icon={<User size={21} />} label="Responsables" value={sellerOptions.length} />
        <Metric icon={<Clock3 size={21} />} label="Pendientes" value={pendingLoads.length} tone={pendingLoads.length > 0 ? 'amber' : 'green'} />
        <Metric icon={<CheckCircle2 size={21} />} label="Recibidas" value={receivedLoads.length} tone="green" />
        <Metric icon={<Package size={21} />} label="Stock vendedor" value={totalSellerStock} />
      </section>

      {feedback ? (
        <section style={feedback.type === 'success' ? styles.successBox : styles.errorBox}>
          {feedback.message}
        </section>
      ) : null}

      <section className="responsive-content-grid" style={styles.contentGrid}>
        <section style={styles.panel}>
          <div style={styles.panelHeader}>
            <div>
              <h2 style={styles.panelTitle}>Nueva carga</h2>
              <p style={styles.panelSubtitle}>Selecciona vendedor o prospectista y productos terminados.</p>
            </div>
            <span style={styles.countPill}>{draftLineCount}</span>
          </div>

          {loading ? <EmptyState text="Cargando datos de carga..." /> : null}

          {!loading ? (
            <form onSubmit={(event) => void submitRouteLoad(event)} style={styles.form}>
              <label style={styles.field}>
                <span style={styles.label}>Vendedor o prospectista</span>
                <select style={styles.input} value={selectedSellerId} onChange={(event) => setSelectedSellerId(event.target.value)}>
                  <option value="">Selecciona responsable</option>
                  {sellerOptions.map((seller) => (
                    <option key={seller.id} value={seller.id}>
                      {seller.label}
                    </option>
                  ))}
                </select>
              </label>

              <div style={styles.loadLines}>
                {lines.map((line, index) => (
                  <div key={index} style={styles.loadLine}>
                    <label style={styles.lineProductField}>
                      <span style={styles.label}>Producto</span>
                      <select style={styles.input} value={line.productId} onChange={(event) => updateLine(index, { productId: event.target.value })}>
                        <option value="">Selecciona producto</option>
                        {products.map((product) => (
                          <option key={String(product.id)} value={String(product.id)}>
                            {product.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label style={styles.lineQtyField}>
                      <span style={styles.label}>Cantidad</span>
                      <input style={styles.input} type="number" min={0} step={1} value={line.quantity} onChange={(event) => updateLine(index, { quantity: Number(event.target.value) })} />
                    </label>
                  </div>
                ))}
              </div>

              <div style={styles.formActions}>
                <button type="button" style={styles.secondaryButton} onClick={() => setLines((current) => [...current, { productId: '', quantity: 0 }])}>
                  <Plus size={20} />
                  Agregar producto
                </button>
                <button type="submit" style={styles.primaryButton} disabled={saving}>
                  {saving ? 'Guardando...' : 'Crear carga pendiente'}
                </button>
              </div>
            </form>
          ) : null}
        </section>

        <section style={styles.panel}>
          <div style={styles.panelHeader}>
            <div>
              <h2 style={styles.panelTitle}>Inventario del vendedor</h2>
              <p style={styles.panelSubtitle}>Stock actual asignado al vendedor seleccionado.</p>
            </div>
            <Package size={25} color="#2563eb" />
          </div>

          {inventoryRows.length === 0 ? <EmptyState text="Sin inventario para el vendedor seleccionado." /> : (
            <div style={styles.list}>
              {inventoryRows.slice(0, 10).map((row) => (
                <article key={row.productId} style={styles.stockRow}>
                  <div>
                    <h3 style={styles.rowTitle}>{row.productName}</h3>
                    <p style={styles.rowMeta}>Disponible para ruta</p>
                  </div>
                  <strong style={styles.stockValue}>{row.quantity}</strong>
                </article>
              ))}
            </div>
          )}
        </section>
      </section>

      <section style={styles.panel}>
        <div style={styles.panelHeader}>
          <div>
            <h2 style={styles.panelTitle}>Cargas registradas</h2>
            <p style={styles.panelSubtitle}>Pendientes y recibidas del vendedor seleccionado.</p>
          </div>
          <Route size={25} color="#2563eb" />
        </div>

        {loadRows.length === 0 ? <EmptyState text="Sin cargas registradas para este vendedor." /> : (
          <div style={styles.list}>
            {loadRows.slice(0, 10).map((row) => {
              const received = Boolean(row.inventory_applied_at) || String(row.status ?? '').toLowerCase() === 'received';
              return (
                <article key={String(row.id ?? row.local_id)} style={styles.loadCard}>
                  <div>
                    <div style={styles.loadTop}>
                      <h3 style={styles.rowTitle}>{String(row.load_number ?? row.id ?? row.local_id)}</h3>
                      <span style={received ? styles.greenPill : styles.amberPill}>{received ? 'Recibida' : 'Pendiente'}</span>
                    </div>
                    <p style={styles.rowMeta}>
                      {received ? `Aplicada: ${formatDate(row.inventory_applied_at)}` : 'Esperando confirmacion del vendedor o supervisor'}
                    </p>
                  </div>
                  <button type="button" style={received ? styles.disabledButton : styles.primaryButton} disabled={saving || received} onClick={() => void handleReceiveRouteLoad(String(row.id ?? row.local_id))}>
                    {received ? 'Recibida' : 'Marcar recibida'}
                  </button>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section style={styles.panel}>
        <div style={styles.panelHeader}>
          <div>
            <h2 style={styles.panelTitle}>Historial por producto</h2>
            <p style={styles.panelSubtitle}>Movimientos del vendedor y producto seleccionado.</p>
          </div>
          <History size={25} color="#2563eb" />
        </div>

        <label style={{ ...styles.field, maxWidth: 460 }}>
          <span style={styles.label}>Producto</span>
          <select style={styles.input} value={historyProductId} onChange={(event) => setHistoryProductId(event.target.value)}>
            <option value="">Selecciona producto</option>
            {inventoryRows.map((row) => (
              <option key={row.productId} value={row.productId}>
                {row.productName}
              </option>
            ))}
          </select>
        </label>

        {movementRows.length === 0 ? <EmptyState text="Sin movimientos para el filtro actual." /> : (
          <div style={styles.list}>
            {movementRows.slice(0, 8).map((row) => (
              <article key={row.id} style={styles.historyRow}>
                <div>
                  <h3 style={styles.rowTitle}>{row.reason || 'Movimiento'}</h3>
                  <p style={styles.rowMeta}>{row.createdAt} · {row.origin}</p>
                </div>
                <strong style={row.quantity >= 0 ? styles.positiveQty : styles.negativeQty}>{row.quantity}</strong>
              </article>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}

function Metric({ icon, label, value, tone = 'blue' }: { icon: React.ReactNode; label: string; value: string | number; tone?: 'blue' | 'green' | 'amber' }) {
  return (
    <article style={styles.metricCard}>
      <div style={{ ...styles.metricIcon, ...metricTone[tone] }}>{icon}</div>
      <div>
        <p style={styles.metricLabel}>{label}</p>
        <strong style={styles.metricValue}>{value}</strong>
      </div>
    </article>
  );
}

function EmptyState({ text }: { text: string }) {
  return <div style={styles.emptyState}>{text}</div>;
}

function formatDate(value: unknown) {
  if (!value) return '-';
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return '-';
  return new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

const metricTone: Record<'blue' | 'green' | 'amber', React.CSSProperties> = {
  blue: { background: '#eff6ff', color: '#2563eb' },
  green: { background: '#ecfdf3', color: '#16a34a' },
  amber: { background: '#fffbeb', color: '#d97706' },
};

const styles: Record<string, React.CSSProperties> = {
  page: { display: 'grid', gap: 22, padding: '28px 32px 44px' },
  header: { alignItems: 'flex-start', borderBottom: '1px solid #d8e0ea', display: 'flex', gap: 20, justifyContent: 'space-between', paddingBottom: 22 },
  kicker: { color: '#5ee7a8', fontSize: 14, fontWeight: 900, letterSpacing: 0, margin: '0 0 6px', textTransform: 'uppercase' },
  title: { color: '#06162c', fontSize: 42, lineHeight: 1.08, margin: 0 },
  subtitle: { color: '#526783', fontSize: 21, lineHeight: 1.35, margin: '8px 0 0' },
  hero: { alignItems: 'center', background: 'linear-gradient(135deg, #eefcf5 0%, #eff6ff 100%)', border: '1px solid #bbf7d0', borderRadius: 8, display: 'flex', gap: 18, padding: 24 },
  heroIcon: { alignItems: 'center', background: '#ffffff', borderRadius: 8, color: '#17365f', display: 'flex', height: 64, justifyContent: 'center', width: 64 },
  heroTitle: { color: '#06162c', fontSize: 38, lineHeight: 1.05, margin: 0 },
  heroText: { color: '#526783', fontSize: 19, margin: '7px 0 0' },
  metricGrid: { display: 'grid', gap: 14, gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' },
  metricCard: { alignItems: 'center', background: '#ffffff', border: '1px solid #d8e0ea', borderRadius: 8, display: 'flex', gap: 14, minHeight: 92, padding: 18 },
  metricIcon: { alignItems: 'center', borderRadius: 8, display: 'flex', height: 44, justifyContent: 'center', width: 44 },
  metricLabel: { color: '#526783', fontSize: 15, fontWeight: 700, margin: '0 0 5px' },
  metricValue: { color: '#06162c', fontSize: 23, lineHeight: 1.1 },
  contentGrid: { display: 'grid', gap: 18, gridTemplateColumns: 'minmax(0, 1.1fr) minmax(360px, 0.9fr)' },
  panel: { background: '#ffffff', border: '1px solid #d8e0ea', borderRadius: 8, padding: 20 },
  panelHeader: { alignItems: 'flex-start', display: 'flex', gap: 14, justifyContent: 'space-between', marginBottom: 16 },
  panelTitle: { color: '#06162c', fontSize: 24, lineHeight: 1.1, margin: 0 },
  panelSubtitle: { color: '#526783', fontSize: 16, lineHeight: 1.35, margin: '5px 0 0' },
  countPill: { alignItems: 'center', background: '#facc15', borderRadius: 999, color: '#06162c', display: 'inline-flex', fontSize: 18, fontWeight: 900, height: 36, justifyContent: 'center', minWidth: 36, padding: '0 10px' },
  form: { display: 'grid', gap: 16 },
  field: { display: 'grid', gap: 7 },
  label: { color: '#526783', fontSize: 15, fontWeight: 800 },
  input: { background: '#ffffff', border: '1px solid #cbd6e5', borderRadius: 8, color: '#06162c', fontSize: 18, minHeight: 50, padding: '0 13px', width: '100%' },
  loadLines: { display: 'grid', gap: 10 },
  loadLine: { alignItems: 'end', border: '1px solid #e3eaf3', borderRadius: 8, display: 'grid', gap: 12, gridTemplateColumns: 'minmax(0, 1fr) 150px', padding: 14 },
  lineProductField: { display: 'grid', gap: 7 },
  lineQtyField: { display: 'grid', gap: 7 },
  formActions: { display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'space-between' },
  primaryButton: { alignItems: 'center', background: '#2563eb', border: '1px solid #2563eb', borderRadius: 8, color: '#ffffff', cursor: 'pointer', display: 'inline-flex', fontSize: 17, fontWeight: 900, gap: 9, justifyContent: 'center', minHeight: 48, padding: '0 16px' },
  secondaryButton: { alignItems: 'center', background: '#ffffff', border: '1px solid #cbd6e5', borderRadius: 8, color: '#06162c', cursor: 'pointer', display: 'inline-flex', fontSize: 17, fontWeight: 900, gap: 9, justifyContent: 'center', minHeight: 48, padding: '0 16px' },
  disabledButton: { alignItems: 'center', background: '#f1f5f9', border: '1px solid #d8e0ea', borderRadius: 8, color: '#64748b', display: 'inline-flex', fontSize: 17, fontWeight: 900, justifyContent: 'center', minHeight: 48, padding: '0 16px' },
  successBox: { background: '#ecfdf5', border: '1px solid #86efac', borderRadius: 8, color: '#166534', fontSize: 18, fontWeight: 800, padding: 18 },
  errorBox: { background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, color: '#991b1b', fontSize: 18, fontWeight: 800, padding: 18 },
  list: { display: 'grid', gap: 10 },
  stockRow: { alignItems: 'center', border: '1px solid #e3eaf3', borderRadius: 8, display: 'flex', gap: 14, justifyContent: 'space-between', padding: 15 },
  stockValue: { color: '#06162c', fontSize: 26 },
  loadCard: { alignItems: 'center', border: '1px solid #e3eaf3', borderRadius: 8, display: 'grid', gap: 14, gridTemplateColumns: 'minmax(0, 1fr) auto', padding: 16 },
  loadTop: { alignItems: 'center', display: 'flex', flexWrap: 'wrap', gap: 10 },
  historyRow: { alignItems: 'center', border: '1px solid #e3eaf3', borderRadius: 8, display: 'flex', gap: 14, justifyContent: 'space-between', padding: 15 },
  rowTitle: { color: '#06162c', fontSize: 20, fontWeight: 900, lineHeight: 1.15, margin: 0 },
  rowMeta: { color: '#526783', fontSize: 16, margin: '5px 0 0' },
  greenPill: { background: '#dcfce7', borderRadius: 999, color: '#15803d', fontSize: 13, fontWeight: 900, padding: '6px 10px', textTransform: 'uppercase' },
  amberPill: { background: '#fef3c7', borderRadius: 999, color: '#b45309', fontSize: 13, fontWeight: 900, padding: '6px 10px', textTransform: 'uppercase' },
  positiveQty: { color: '#15803d', fontSize: 24 },
  negativeQty: { color: '#b91c1c', fontSize: 24 },
  emptyState: { alignItems: 'center', border: '1px dashed #cbd6e5', borderRadius: 8, color: '#526783', display: 'flex', fontSize: 18, justifyContent: 'center', minHeight: 130, padding: 20, textAlign: 'center' },
};

export async function fetchSellerOptions(operatorId: string | null): Promise<SellerOption[]> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return [];
  }

  if (!operatorId) return [];

  const { data: userRoles, error: userRolesError } = await supabase
    .from('user_roles')
    .select('user_id, roles(name)')
    .is('deleted_at', null);

  if (userRolesError) {
    throw userRolesError;
  }

  const sellerIds = [...new Set((userRoles ?? [])
    .filter((row) => {
      const relation = row.roles as { name?: string } | Array<{ name?: string }> | null;
      const assignedRoles = Array.isArray(relation) ? relation : relation ? [relation] : [];
      return assignedRoles.some((role) => role.name === 'Vendedor' || role.name === 'Prospector');
    })
    .map((row) => String(row.user_id ?? ''))
    .filter(Boolean))];

  if (sellerIds.length === 0) return [];

  const { data: memberships, error: membershipsError } = await supabase
    .from('user_operator_memberships')
    .select('user_id')
    .eq('operator_id', operatorId)
    .eq('active', true)
    .in('user_id', sellerIds);

  if (membershipsError) {
    throw membershipsError;
  }

  const scopedSellerIds = [...new Set((memberships ?? []).map((membership) => String(membership.user_id ?? '')).filter(Boolean))];
  if (scopedSellerIds.length === 0) return [];

  const { data: profiles, error: profilesError } = await supabase
    .from('user_profiles')
    .select('user_id, full_name, display_name, email')
    .in('user_id', scopedSellerIds)
    .eq('is_active', true)
    .is('deleted_at', null)
    .order('full_name', { ascending: true });

  if (profilesError) {
    throw profilesError;
  }

  return (profiles ?? []).map((profile) => ({
    id: String(profile.user_id),
    label: String(profile.display_name ?? profile.full_name ?? profile.email ?? profile.user_id),
  }));
}
