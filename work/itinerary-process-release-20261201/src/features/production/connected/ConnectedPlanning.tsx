import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Check, Plus } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { getActiveRecipeByProductId } from '@/features/recipes/recipesRepository';
import { loadPlanningDashboardData, type PlanningDashboardData } from '@/features/planning/planningService';
import { listSmartProductionOrders, type SmartProductionOrder } from '@/features/planning/productionPlanningService';
import { staffDate } from '../staffApi';
import { n, pendingUnits, type BotanaSpec, type ConnectedProduct } from './model';
import type { Workspace } from './ConnectedProduction';
function initialSpec(p: ConnectedProduct, products: ConnectedProduct[]): BotanaSpec {
  const recipe = getActiveRecipeByProductId(p.id);
  const kg = recipe?.ingredients.filter(i => products.some(x => x.id === i.rawMaterialId && ['kg', 'kilo', 'kilos', 'kilogramo', 'kilogramos'].includes((x.unit ?? '').toLowerCase()))) ?? [];
  // A single kg ingredient is a suggested principal ingredient, never assumed to be fried.
  const base = kg.length === 1 ? kg[0] : undefined;
  return { product_id: p.id, weight_grams: Number(p.weight_grams ?? 0), base_id: base?.rawMaterialId ?? '', base_per_bag: Number(base?.quantity ?? 0),
    family: '', ready_base: false, inputs: (recipe?.ingredients ?? []).filter(i => i.rawMaterialId !== base?.rawMaterialId).map(i => ({ product_id: i.rawMaterialId, per_bag: Number(i.quantity) })) };
}
export function PlanningComposer({ workspace }: { workspace: Workspace }) {
  const { data, busy, run } = workspace; const navigate = useNavigate(); const { currentOperator } = useAuth();
  const [planning, setPlanning] = useState<PlanningDashboardData | null>(null); const [planError, setPlanError] = useState('');
  const [worker, setWorker] = useState(''); const [due, setDue] = useState(data?.today ?? ''); const [note, setNote] = useState('');
  const [quantities, setQuantities] = useState<Record<string, number>>({}); const [specs, setSpecs] = useState<Record<string, BotanaSpec>>({}); const [review, setReview] = useState(false); const [validation, setValidation] = useState('');
  const [extraProducts, setExtraProducts] = useState<string[]>([]);
  const [previous, setPrevious] = useState<SmartProductionOrder[] | null>(null);
  useEffect(() => { let active = true; void loadPlanningDashboardData().then(v => { if (active) { setPlanning(v); setPlanError(''); } }).catch(() => { if (active) setPlanError('No se pudo calcular la sugerencia. Puedes preparar cantidades manuales; no se inventó demanda.'); }); return () => { active = false; }; }, [data]);
  useEffect(() => { let active = true; void listSmartProductionOrders().then(v => { if (active) setPrevious(v); }).catch(() => { if (active) setPlanError('No se pudo verificar los pedidos anteriores. Actualiza antes de enviar un pedido.'); }); return () => { active = false; }; }, []);
  if (!data?.manager) return <p>Planeación está disponible para Administración y Supervisión.</p>;
  const people = data.staff.filter(s => s.area === 'pack' && (!currentOperator?.id || s.operator_id === currentOperator.id));
  const chosen = people.find(s => s.user_id === worker); const op = chosen?.operator_id ?? currentOperator?.id;
  const products = data.products.filter(p => p.operator_id === op); const finished = products.filter(p => p.sellable);
  const getSpec = (p: ConnectedProduct) => specs[p.id] ?? initialSpec(p, products);
  const previousOrders = [...new Map([...(previous ?? []).filter(o => o.items.some(i => products.some(p => p.id === i.productId))), ...data.legacy_orders.filter(o => o.operator_id === op)].map(o => [o.id, o])).values()];
  const pending = (id: string) => pendingUnits(data.jobs, id) + data.legacy_pending.filter(t => t.product_id === id).reduce((s, t) => s + Number(t.target), 0) + previousOrders.filter(o => ['pending', 'in_progress'].includes(o.status)).flatMap(o => o.items).filter(i => i.productId === id).reduce((s, i) => s + Math.max(0, Number(i.suggestedQuantity) - Number(i.producedQuantity ?? 0)), 0);
  const suggested = (id: string) => Math.max(0, Math.ceil((planning?.productionSuggestions.find(r => r.productId === id)?.suggestedProduction ?? 0) - Number(products.find(p => p.id === id)?.stock ?? 0) - pending(id)));
  const qty = (id: string) => quantities[id] ?? suggested(id);
  const selected = finished.filter(p => qty(p.id) > 0);
  const configured = finished.filter(p => qty(p.id) > 0 || extraProducts.includes(p.id));
  function check() {
    if (finished.some(p => !Number.isFinite(qty(p.id)) || qty(p.id) < 0 || !Number.isInteger(qty(p.id)))) { setValidation('Usa cantidades enteras, desde cero, para cada botana.'); return; }
    if (!chosen || !due || !selected.length || previous === null) { setValidation('Selecciona responsable, fecha y cantidades. Espera la verificación de pedidos anteriores.'); return; }
    for (const p of configured) {
      const s = getSpec(p);
      if (!Number.isInteger(qty(p.id)) || qty(p.id) > 999999 || !s.family || s.weight_grams <= 0 || !s.base_id || s.base_per_bag <= 0 || !s.inputs.length || s.inputs.some(i => !i.product_id || i.per_bag <= 0) || new Set([s.base_id, ...s.inputs.map(i => i.product_id)]).size !== s.inputs.length + 1) { setValidation(`Revisa cantidades e insumos de ${p.name}. No se pueden adivinar kilos ni empaques.`); return; }
    }
    // Freeze reviewed quantities/recipe inputs; a background refresh cannot silently change the order.
    setQuantities(Object.fromEntries(finished.map(p => [p.id, qty(p.id)])));
    setSpecs(Object.fromEntries(configured.map(p => [p.id, structuredClone(getSpec(p))])));
    setValidation(''); setReview(true);
  }
  const material = new Map<string, number>();
  for (const p of selected) { const s = getSpec(p); material.set(s.base_id, (material.get(s.base_id) ?? 0) + s.base_per_bag * qty(p.id)); for (const i of s.inputs) material.set(i.product_id, (material.get(i.product_id) ?? 0) + i.per_bag * qty(p.id)); }
  return <>
    <nav className="cp-tabs"><span className="cp-tab-active">Preparar producción</span><Link to="/produccion">Ver pedidos</Link></nav>
    {planError && <p className="cp-warning">{planError}</p>}
    {!planning && !planError && <p role="status">Calculando sugerencias con tus ventas…</p>}
    <p className="cp-muted">La sugerencia considera ventas, bodega y pedidos pendientes. Tú revisas las cantidades antes de enviarlas.</p>
    {!review ? <>
      <div className="cp-form-grid cp-card"><label>¿Quién lo preparará?<select value={worker} onChange={e => { setWorker(e.target.value); setQuantities({}); setSpecs({}); setExtraProducts([]); }}><option value="">Seleccionar persona</option>{people.map(s => <option value={s.user_id} key={s.user_id}>{s.name}</option>)}</select></label><label>¿Para cuándo?<input type="date" value={due} onChange={e => setDue(e.target.value)}/></label></div>
      <div className="cp-table-wrap cp-card"><table><thead><tr><th>Botana</th><th>Demanda estimada</th><th>En bodega</th><th>Ya pedido</th><th>Preparar (bolsas)</th></tr></thead><tbody>{finished.map(p => <tr key={p.id}><th>{p.name}</th><td>{planning ? n(planning.productionSuggestions.find(r => r.productId === p.id)?.suggestedProduction ?? 0) : '—'}</td><td>{n(p.stock)}</td><td>{n(pending(p.id))}</td><td><input aria-label={`Preparar ${p.name}`} type="number" min="0" max="999999" step="1" value={qty(p.id)} onChange={e => setQuantities({ ...quantities, [p.id]: Number(e.target.value) })}/></td></tr>)}</tbody></table></div>
      <section className="cp-card"><h2>Qué pesarán por botana</h2><p className="cp-muted">Revisa la receta. Los kilos de materia cruda y de material frito no son lo mismo.</p>{configured.map(p => <SpecEditor key={p.id} product={p} products={products} spec={getSpec(p)} quantity={qty(p.id)} onChange={s => setSpecs({ ...specs, [p.id]: s })}/>)}
        <details className="cp-spec"><summary>Permitir otras botanas si queda sobrante</summary><p className="cp-muted">Opcional: revisa sus insumos para que puedan elegirlas en una tanda extra. No agrega bolsas al pedido inicial.</p>{finished.filter(p => qty(p.id) === 0).map(p => <label className="cp-check" key={p.id}><input type="checkbox" checked={extraProducts.includes(p.id)} onChange={e => setExtraProducts(e.target.checked ? [...extraProducts, p.id] : extraProducts.filter(id => id !== p.id))}/>{p.name}</label>)}</details>
      </section>
      <label className="cp-card">Indicaciones para Producción<textarea value={note} maxLength={3000} onChange={e => setNote(e.target.value)}/></label>
      <div className="cp-toolbar"><strong>{n(selected.reduce((s, p) => s + qty(p.id), 0))} bolsas por preparar</strong><button className="button-primary" disabled={busy} onClick={check}>Revisar pedido <Check size={17}/></button></div>
    </> : <section className="cp-card"><p className="section-kicker">REVISAR ANTES DE ENVIAR</p><h2>Pedido para {chosen?.name}</h2><p>Entrega: {staffDate(due)} · {selected.length} botanas</p>{selected.map(p => <div className="cp-line" key={p.id}><strong>{p.name}</strong><span>{n(qty(p.id))} bolsas · {n(qty(p.id) * getSpec(p).base_per_bag)} kg de {products.find(x => x.id === getSpec(p).base_id)?.name}</span></div>)}
      <h3>Material total para este pedido</h3>{[...material].map(([id, q]) => <div className="cp-line" key={id}><span>{products.find(p => p.id === id)?.name}</span><strong>{n(q)} {products.find(p => p.id === id)?.unit}</strong></div>)}<p className="cp-muted">Enviar el pedido no descuenta inventario. El movimiento se registra al confirmar cada resultado.</p>
      {configured.length > selected.length && <p>También podrán preparar como extra: {configured.filter(p => qty(p.id) === 0).map(p => p.name).join(', ')}.</p>}
      <div className="cp-toolbar"><button className="button-secondary" disabled={busy} onClick={() => setReview(false)}>Volver a editar</button><button className="button-primary" disabled={busy} onClick={() => void run({ action: 'create', worker_id: worker, due_date: due, instructions: note, specs: configured.map(getSpec), lines: selected.map(p => ({ product_id: p.id, target: qty(p.id) })) }, id => navigate(`/produccion/pedido/${id}`))}><Check size={17}/> Enviar a Producción</button></div>
    </section>}
    {validation && <p role="alert" className="cp-warning">{validation}</p>}
    <details className="cp-card"><summary>Pedidos anteriores de Planeación</summary><p className="cp-muted">Solo consulta. Se conservan sin volver a descontar sus insumos.</p>{previousOrders.map(o => <div className="cp-line" key={o.id}><span>{o.orderNumber} · {o.responsible}</span><span>{o.status} · {n(o.items.reduce((s, i) => s + i.suggestedQuantity, 0))} piezas</span></div>)}</details>
  </>;
}

function SpecEditor({ product, products, spec, quantity, onChange }: { product: ConnectedProduct; products: ConnectedProduct[]; spec: BotanaSpec; quantity: number; onChange: (s: BotanaSpec) => void }) {
  const raws = products.filter(p => !p.sellable); const kg = raws.filter(p => ['kg', 'kilo', 'kilos', 'kilogramo', 'kilogramos'].includes((p.unit ?? '').toLowerCase()));
  return <details className="cp-spec"><summary><strong>{product.name}</strong><span>{spec.base_id ? `${n(quantity * spec.base_per_bag)} kg · ${quantity} bolsas` : 'Falta revisar insumos'}</span></summary><div className="cp-form-grid">
    <label>Peso de cada bolsa (g)<input type="number" min="0.001" step="0.001" value={spec.weight_grams || ''} readOnly={Number(product.weight_grams) > 0} onChange={e => onChange({ ...spec, weight_grams: Number(e.target.value) })}/></label>
    <label>Familia<select value={spec.family} onChange={e => onChange({ ...spec, family: e.target.value as BotanaSpec['family'] })}><option value="">Seleccionar familia</option><option value="potato">Papa</option><option value="plantain">Platanito</option></select></label>
    <label>Material principal a pesar<select value={spec.base_id} onChange={e => onChange({ ...spec, base_id: e.target.value, inputs: spec.inputs.filter(i => i.product_id !== e.target.value) })}><option value="">Seleccionar material en kg</option>{kg.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    <label>Kg de ese material por bolsa<input type="number" min="0.000001" step="0.000001" value={spec.base_per_bag || ''} onChange={e => onChange({ ...spec, base_per_bag: Number(e.target.value) })}/></label></div>
    <label className="cp-check"><input type="checkbox" checked={spec.ready_base} onChange={e => onChange({ ...spec, ready_base: e.target.checked })}/> El material principal ya está frito y sin sazonar, listo para embolsar. Su sobrante se puede reutilizar.</label>
    <p className="cp-muted">Si es papa o plátano crudo, deja esta opción desmarcada: no lo contaremos como sobrante frito.</p><h4>Empaque, sticker y demás insumos por bolsa</h4>
    {spec.inputs.map((i, index) => <div className="cp-input-row" key={index}><select aria-label={`Insumo ${index + 1} de ${product.name}`} value={i.product_id} onChange={e => onChange({ ...spec, inputs: spec.inputs.map((x, k) => k === index ? { ...x, product_id: e.target.value } : x) })}><option value="">Seleccionar insumo</option>{raws.filter(p => p.id !== spec.base_id).map(p => <option key={p.id} value={p.id}>{p.name} ({p.unit})</option>)}</select><input aria-label={`Cantidad de insumo ${index + 1} de ${product.name}`} type="number" step="0.000001" min="0.000001" value={i.per_bag} onChange={e => onChange({ ...spec, inputs: spec.inputs.map((x, k) => k === index ? { ...x, per_bag: Number(e.target.value) } : x) })}/><button type="button" className="button-secondary" onClick={() => onChange({ ...spec, inputs: spec.inputs.filter((_, k) => k !== index) })}>Quitar</button></div>)}
    <button type="button" className="button-secondary" onClick={() => onChange({ ...spec, inputs: [...spec.inputs, { product_id: '', per_bag: 1 }] })}><Plus size={16}/> Añadir insumo</button>
  </details>;
}

