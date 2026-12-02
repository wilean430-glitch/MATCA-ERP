import { useEffect, useMemo, useState } from 'react';
import { ArrowRightLeft, PackagePlus } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { getProducts } from '@/domain/products/productsApi';
import type { Product } from '@/domain/products/types';
import {
  getOperatorContext,
  getOperatorInventoryStock,
  getInventoryTransferTargets,
  registerFinishedGoodsEntry,
  registerOperatorTransfer,
} from '@/domain/operators/operatorsApi';
import type { Operator, OperatorContext, OperatorInventoryStock } from '@/domain/operators/types';
import { PartnerDashboardPage } from '@/pages/PartnerDashboardPage';

export function PartnerInventoryPage() {
  const { user, operatorContext: authOperatorContext } = useAuth();
  const [context, setContext] = useState<OperatorContext | null>(null);
  const [operators, setOperators] = useState<Pick<Operator,'id'|'code'|'name'|'active'>[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [stock, setStock] = useState<OperatorInventoryStock[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [entry, setEntry] = useState({ productId: '', quantity: 0, notes: '' });
  const [transfer, setTransfer] = useState({ productId: '', targetOperatorId: '', quantity: 0, notes: '' });

  async function load() {
    if (!user?.id) return;
    setLoading(true);
    try {
    const [operatorContext, allProducts] = await Promise.all([getOperatorContext(user.id), getProducts()]);
    const operatorId = operatorContext.primaryOperator?.id;
    setContext(operatorContext);
    setOperators(operatorId ? await getInventoryTransferTargets(operatorId) : []);
    setProducts(allProducts.filter((product) => product.owner_operator_id===operatorId && product.is_sellable !== false && product.is_raw_material !== true));
    setStock(operatorId ? await getOperatorInventoryStock(operatorId) : []);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No fue posible actualizar el inventario.');
    } finally {
    setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [user?.id]);

  const currentOperator = context?.primaryOperator ?? null;
  const stockByProduct = useMemo(() => new Map(stock.map((row) => [row.product_id, row])), [stock]);

  if (authOperatorContext.status !== 'ready') {
    return <PartnerDashboardPage />;
  }

  async function saveEntry() {
    if (!user?.id || !currentOperator?.id || !entry.productId) return;
    setMessage('');
    try {
      await registerFinishedGoodsEntry({
        operatorId: currentOperator.id,
        productId: entry.productId,
        quantity: Number(entry.quantity),
        actorUserId: user.id,
        notes: entry.notes,
      });
      setMessage('Entrada registrada localmente. Se sincronizara cuando sea posible.');
      setEntry({ productId: '', quantity: 0, notes: '' });
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No fue posible registrar la entrada.');
    }
  }

  async function saveTransfer() {
    if (!user?.id || !currentOperator?.id || !transfer.productId || !transfer.targetOperatorId) return;
    setMessage('');
    try {
      await registerOperatorTransfer({
        productId: transfer.productId,
        ownerOperatorId: currentOperator.id,
        sourceOperatorId: currentOperator.id,
        targetOperatorId: transfer.targetOperatorId,
        quantity: Number(transfer.quantity),
        actorUserId: user.id,
        notes: transfer.notes,
      });
      setMessage('Transferencia registrada localmente. Se sincronizara cuando sea posible.');
      setTransfer({ productId: '', targetOperatorId: '', quantity: 0, notes: '' });
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No fue posible registrar la transferencia.');
    }
  }

  if (loading) return <div className="page"><p>Cargando inventario...</p></div>;

  return (
    <div className="page">
      <p className="section-kicker">Socio comercial</p>
      <h2>Inventario</h2>
      <p className="page-description">Entradas de producto terminado y transferencias sin usar Produccion MATCA.</p>

      {!currentOperator ? (
        <section style={panelStyle}><p>Tu usuario no tiene operador asociado.</p></section>
      ) : (
        <>
          <section style={panelStyle}>
            <h3><PackagePlus size={18} /> Registrar entrada</h3>
            <div style={gridStyle}>
              <select value={entry.productId} onChange={(event) => setEntry((current) => ({ ...current, productId: event.target.value }))}>
                <option value="">Producto</option>
                {products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}
              </select>
              <input type="number" min="0" value={entry.quantity || ''} onChange={(event) => setEntry((current) => ({ ...current, quantity: Number(event.target.value) }))} placeholder="Cantidad" />
              <input value={entry.notes} onChange={(event) => setEntry((current) => ({ ...current, notes: event.target.value }))} placeholder="Observacion" />
            </div>
            <button type="button" style={primaryButtonStyle} onClick={() => void saveEntry()}>Confirmar entrada</button>
          </section>

          <section style={panelStyle}>
            <h3><ArrowRightLeft size={18} /> Transferir producto</h3>
            <div style={gridStyle}>
              <select value={transfer.productId} onChange={(event) => setTransfer((current) => ({ ...current, productId: event.target.value }))}>
                <option value="">Producto</option>
                {stock.map((row) => <option key={row.product_id} value={row.product_id}>{row.products?.name ?? row.product_id}</option>)}
              </select>
              <select value={transfer.targetOperatorId} onChange={(event) => setTransfer((current) => ({ ...current, targetOperatorId: event.target.value }))}>
                <option value="">Destino</option>
                {operators.filter((operator) => operator.id !== currentOperator.id).map((operator) => <option key={operator.id} value={operator.id}>{operator.name}</option>)}
              </select>
              <input type="number" min="0" value={transfer.quantity || ''} onChange={(event) => setTransfer((current) => ({ ...current, quantity: Number(event.target.value) }))} placeholder="Cantidad" />
              <input value={transfer.notes} onChange={(event) => setTransfer((current) => ({ ...current, notes: event.target.value }))} placeholder="Observacion" />
            </div>
            <button type="button" style={primaryButtonStyle} onClick={() => void saveTransfer()}>Confirmar transferencia</button>
          </section>

          {message ? <p style={{ fontWeight: 800 }}>{message}</p> : null}

          <section style={panelStyle}>
            <h3>Existencias</h3>
            {stock.length === 0 ? <p>No tienes producto disponible. Registra tu primera entrada.</p> : null}
            {stock.map((row) => (
              <div key={row.id ?? row.product_id} style={rowStyle}>
                <strong>{row.products?.name ?? row.product_id}</strong>
                <span>{Number(stockByProduct.get(row.product_id)?.quantity ?? row.quantity ?? 0)} piezas</span>
              </div>
            ))}
          </section>
        </>
      )}
    </div>
  );
}

const panelStyle = { background: '#fff', border: '1px solid #e2e8f0', borderRadius: 10, padding: 18, marginTop: 16 } satisfies React.CSSProperties;
const gridStyle = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: 10 } satisfies React.CSSProperties;
const primaryButtonStyle = { marginTop: 12, border: 'none', borderRadius: 8, padding: '12px 14px', background: '#17202a', color: '#fff', fontWeight: 900 } satisfies React.CSSProperties;
const rowStyle = { display: 'flex', justifyContent: 'space-between', borderTop: '1px solid #e2e8f0', padding: '10px 0' } satisfies React.CSSProperties;
