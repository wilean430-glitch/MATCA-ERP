import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { getCurrentOperationOperatorId, filterProductsForOperator } from '@/domain/operators/operationScope';
import { getOperatorProducts } from '@/domain/operators/operatorsApi';
import { getProducts } from '@/domain/products/productsApi';
import type { Product } from '@/domain/products/types';
import { isProductInType } from '@/features/products/productTypes';
import { getLocalInventoryForSeller } from '@/lib/offline/localInventoryRepository';
import { rebuildSellerInventoryFromMovements } from '@/lib/offline/initialDataSync';
import { fetchSellerOptions } from '@/pages/RouteLoadPlanningPage';
import { deliveryAction, prepareDeliveryRequest, validateDeliveryLines, type Delivery, type DeliveryLine } from './deliveryApi';
import { DeliveryCard } from './DeliveryCard';
import './deliveries.css';

export function DeliveryPlanningPage() {
  const auth = useAuth();
  const operatorId = getCurrentOperationOperatorId(auth);
  const [people, setPeople] = useState<Array<{ id: string; label: string }>>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [sellerId, setSellerId] = useState('');
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [stock, setStock] = useState<Record<string, number>>({}); const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [reviewing, setReviewing] = useState(false); const [correcting, setCorrecting] = useState<Delivery | null>(null);
  const [busy, setBusy] = useState(false); const [loading, setLoading] = useState(true); const [error, setError] = useState('');
  const [notice, setNotice] = useState(''); const lock = useRef(false);
  // Preserve the exact request UUID and item UUIDs after a timeout. Retrying
  // must query the same delivery, not create a second pending load.
  const request = useRef<ReturnType<typeof prepareDeliveryRequest> | null>(null);
  const readVersion = useRef(0); const inventorySignature = useRef('');
  const scope = useRef(''); scope.current = `${operatorId}:${sellerId}`;
  const allowed = auth.roles.includes('Administrador') || auth.roles.includes('Supervisor');
  useEffect(() => {
    let active = true;
    setLoading(true); setError('');
    if (!operatorId || !allowed) { setLoading(false); return; }
    Promise.all([getProducts(), getOperatorProducts(operatorId), fetchSellerOptions(operatorId)])
      .then(([all, opProducts, sellers]) => {
        if (!active) return;
        setProducts(filterProductsForOperator({ products: all as unknown as Record<string, unknown>[], operatorId,
          operatorProducts: opProducts as Record<string, unknown>[], ability: 'can_load' })
          .filter(p => p.is_active !== false && isProductInType(p as Product, 'PRODUCTO_TERMINADO') && p.is_sellable !== false) as unknown as Product[]);
        setPeople(sellers); setSellerId(current => current || sellers[0]?.id || '');
      }).catch(e => { if (active) setError(e.message ?? 'No se pudieron cargar los datos.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [operatorId, allowed]);
  const refresh = useCallback(async () => {
    if (!operatorId || !sellerId) return;
    const expected = `${operatorId}:${sellerId}`;
    const read = ++readVersion.current;
    const rows = await deliveryAction('list', { operatorId, sellerId });
    const signature = expected + rows.filter(row => row.received_at).map(row => `${row.id}:${row.received_at}:${row.vehicle_settlement_id??''}`).sort().join('|');
    if (scope.current !== expected || read !== readVersion.current) return;
    if (signature !== inventorySignature.current) {
      const [, latestProducts] = await Promise.all([rebuildSellerInventoryFromMovements(), getProducts()]);
      if (scope.current !== expected || read !== readVersion.current) return;
      inventorySignature.current = signature;
      const warehouse = new Map(latestProducts.map(p => [String(p.id), p.current_stock]));
      setProducts(current => current.map(p => ({ ...p, current_stock: warehouse.get(String(p.id)) ?? p.current_stock })));
    }
    const inventory = await getLocalInventoryForSeller(sellerId, operatorId);
    if (scope.current !== expected || read !== readVersion.current) return;
    setDeliveries(rows); setStock(Object.fromEntries(inventory.map(row => [String(row.product_id), Number(row.quantity ?? 0)])));
  }, [operatorId, sellerId]);
  useEffect(() => {
    setDeliveries([]); setStock({}); setReviewing(false); setCorrecting(null); setQuantities({}); request.current = null;
    const run = () => { if (document.visibilityState === 'visible' && !lock.current) void refresh().catch(e => setError(e.message)); };
    run(); const timer = window.setInterval(run, 30000); window.addEventListener('online', run);
    return () => { window.clearInterval(timer); window.removeEventListener('online', run); };
  }, [refresh]);
  const selected = useMemo<DeliveryLine[]>(() => Object.entries(quantities).map(([productId, qty]) => ({ productId, quantity: Number(qty) })).filter(x => x.quantity !== 0), [quantities]);
  const total = selected.reduce((sum, line) => sum + (Number.isFinite(line.quantity) ? line.quantity : 0), 0);
  const totalStock = Object.values(stock).reduce((sum, quantity) => sum + quantity, 0);
  function review() {
    try { validateDeliveryLines(selected); if (!sellerId) throw new Error('Selecciona a quién le entregas.'); setReviewing(true); setError(''); }
    catch (e) { setError((e as Error).message); }
  }
  async function send() {
    if (lock.current || !operatorId) return; lock.current = true; setBusy(true); setError('');
    readVersion.current++;
    try {
      let rows: Delivery[];
      if (correcting) rows = await deliveryAction('correct', { id: correcting.id, revision: correcting.delivery_review?.revision, items: validateDeliveryLines(selected) });
      else {
        request.current ??= prepareDeliveryRequest(sellerId, operatorId, selected);
        rows = await deliveryAction('prepare', request.current);
      }
      setDeliveries(rows); setQuantities({}); setCorrecting(null); setReviewing(false); request.current = null;
      setNotice('Entrega enviada para revisión. El inventario cambia cuando se confirma la recepción.');
    } catch (e) { setError((e as Error).message); }
    finally { lock.current = false; setBusy(false); }
  }
  async function act(action: string, d: Delivery, extra = {}) {
    if (lock.current) throw new Error('Espera a que termine la operación actual.');
    lock.current = true; setBusy(true);
    readVersion.current++;
    try { setDeliveries(await deliveryAction(action, { id: d.id, revision: d.delivery_review?.revision, ...extra })); await refresh(); }
    finally { lock.current = false; setBusy(false); }
  }
  if (!allowed) return <main className="deliveries-page"><p role="alert">Solo administración y supervisión preparan entregas.</p></main>;
  return <main className="deliveries-page">
    <header className="delivery-heading"><div><p className="delivery-kicker">OPERACIÓN COMERCIAL · CARGAS</p><h1>Entregar mercancía</h1><p>Preparas la entrega. Quien la recibe confirma las cantidades.</p></div>
      <button className="delivery-secondary" disabled={busy} onClick={() => void refresh().catch(e => setError(e.message))}><RefreshCw size={18} />Actualizar</button></header>
    {error ? <p className="delivery-error" role="alert">{error}</p> : null}{notice ? <p className="delivery-success" role="status">{notice}</p> : null}
    {loading ? <p>Cargando productos y responsables…</p> : <section className="delivery-card">
      <div className="delivery-fields"><label>¿A quién le entregas?<select disabled={busy || reviewing || !!correcting || !!request.current} value={sellerId} onChange={e => setSellerId(e.target.value)}><option value="">Selecciona responsable</option>{people.map(person => <option key={person.id} value={person.id}>{person.label}</option>)}</select></label>
        <p>La carga inicial y las recargas se reúnen en Liquidaciones. No cambian su ruta asignada.</p></div>
      <div className="delivery-total"><span>En su vehículo ahora</span><strong>{totalStock} piezas</strong></div>
      <h2>{correcting ? 'Corregir cantidades' : reviewing ? 'Revisar entrega' : '¿Qué le vas a entregar?'}</h2>
      {reviewing ? <table className="delivery-table"><thead><tr><th>Producto</th><th>Tiene</th><th>Agregar</th><th>Quedaría</th></tr></thead><tbody>{selected.map(line => <tr key={line.productId}><td>{products.find(p => p.id === line.productId)?.name ?? line.productId}</td><td>{stock[line.productId] ?? 0}</td><td>{line.quantity}</td><td>{(stock[line.productId] ?? 0) + line.quantity}</td></tr>)}</tbody></table>
        : <div>{products.map(p => <label className="delivery-product-row" key={p.id}><span>{p.name}<br /><small className="delivery-stock">Tiene {stock[String(p.id)] ?? 0} · Bodega {p.current_stock ?? 0}</small></span>
          <input className="delivery-quantity" aria-label={p.name} type="number" min="0" step="1" disabled={busy || !!request.current} value={quantities[String(p.id)] ?? ''} placeholder="0" onChange={e => setQuantities(q => ({ ...q, [String(p.id)]: e.target.value }))} /></label>)}</div>}
      <div className="delivery-total"><span>Por entregar</span><strong>{total} piezas</strong></div>
      <div className="delivery-actions">{reviewing ? <><button className="delivery-secondary" disabled={busy || !!request.current} onClick={() => setReviewing(false)}>Editar cantidades</button><button className="delivery-primary" disabled={busy} onClick={() => void send()}>{busy ? 'Enviando…' : request.current ? 'Comprobar / reintentar envío' : 'Enviar para revisión'}</button></>
        : <button className="delivery-primary" disabled={busy || !products.length} onClick={review}>Revisar entrega</button>}</div>
    </section>}
    <section className="delivery-fields" aria-label="Entregas del responsable"><h2>Entregas</h2>{deliveries.length === 0 ? <p className="delivery-muted">Sin entregas para mostrar.</p> : deliveries.map(d => <DeliveryCard key={`${d.id}:${d.delivery_review?.revision}`} delivery={d} admin stock={stock} onAction={act} onCorrect={load => {
      if (lock.current) return;
      setCorrecting(load); setQuantities(Object.fromEntries(load.items.map(item => [item.product_id, String(item.expected_quantity)]))); setReviewing(false); setError(''); request.current = null;
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }} />)}</section>
  </main>;
}
