import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Check, CheckCircle2, ClipboardList, Factory, History, Play, Plus, RefreshCw } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { getSyncIdentity } from '@/lib/offline/syncIdentity';
import { staffDate } from '../staffApi';
import { connectedCommand, loadConnectedProduction } from './api';
import { availableRemainder, compatibleRemainder, n, resultDelta, validateResult,
  type BatchResult, type ConnectedOrder, type ConnectedSnapshot, type ProductionJob } from './model';
import './connected-production.css';

const PlanningComposer = lazy(() => import('./ConnectedPlanning').then(m => ({ default: m.PlanningComposer })));
const StaffAdmin = lazy(() => import('../StaffAdmin').then(m => ({ default: m.StaffAdmin })));
const StaffWorkspace = lazy(() => import('../StaffWorkspace').then(m => ({ default: m.StaffWorkspace })));
const labels = { pending: 'Pendiente', active: 'En producción', completed: 'Terminada', cancelled: 'Cancelada' };
function useConnected() {
  const { user, roles, currentOperator } = useAuth();
  const scope = JSON.stringify([user?.id, roles, currentOperator?.id]);
  const active = useRef(scope); active.current = scope;
  const seq = useRef(0); const mounted = useRef(false); const lock = useRef(false);
  const [snapshot, setSnapshot] = useState<{ scope: string; data: ConnectedSnapshot } | null>(null);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    const request = ++seq.current; const identity = getSyncIdentity();
    const current = () => mounted.current && active.current === scope && request === seq.current && getSyncIdentity().generation === identity.generation;
    if (!user?.id) return;
    setLoading(true);
    try { const data = await loadConnectedProduction(); if (current()) { setSnapshot({ scope, data }); setError(''); } }
    catch (e) { if (current()) { const code = String((e as { code?: string })?.code ?? ''); if (code === '42501' || code.startsWith('PGRST30')) setSnapshot(null); setError(e instanceof Error ? e.message : 'No se pudieron consultar los pedidos.'); } }
    finally { if (current()) setLoading(false); }
  }, [scope, user?.id]);
  useEffect(() => {
    mounted.current = true; setSnapshot(null); setError(''); setBusy(false); lock.current = false; void refresh();
    const update = () => { if (document.visibilityState !== 'hidden' && !lock.current) void refresh(); };
    window.addEventListener('focus', update); window.addEventListener('online', update); document.addEventListener('visibilitychange', update);
    return () => { mounted.current = false; seq.current++; window.removeEventListener('focus', update); window.removeEventListener('online', update); document.removeEventListener('visibilitychange', update); };
  }, [refresh]);
  const run = async (command: Record<string, unknown>, done?: (id: string) => void) => {
    if (lock.current || !mounted.current) return;
    lock.current = true; setBusy(true); setError(''); seq.current++;
    const identity = getSyncIdentity();
    const current = () => mounted.current && active.current === scope && getSyncIdentity().generation === identity.generation;
    try {
      const receipt = await connectedCommand(command);
      if (current()) { done?.(receipt.order_id); await refresh(); window.dispatchEvent(new Event('matca:production-staff-confirmed')); }
    } catch (e) { if (current()) setError(e instanceof Error ? e.message : 'No se pudo confirmar. Reintenta la misma solicitud.'); }
    finally { if (current()) { lock.current = false; setBusy(false); } }
  };
  return { data: snapshot?.scope === scope ? snapshot.data : null, error, loading, busy, refresh, run, scope };
}
export type Workspace = ReturnType<typeof useConnected>;
export function ConnectedProductionPage({ planning = false, view = 'orders' }: { planning?: boolean; view?: 'orders' | 'stock' | 'history' }) {
  const workspace = useConnected(); const { data, busy } = workspace;
  const { id } = useParams(); const { currentOperator } = useAuth();
  const [showLegacy, setShowLegacy] = useState(false);
  const person = data?.staff.find(s => s.user_id === data.actor_id);
  const order = data?.orders.find(o => o.id === id);
  if (data && !data.manager && person?.area !== 'pack') return <Suspense fallback={<p>Abriendo mi área…</p>}><StaffWorkspace view={view === 'orders' ? 'today' : view} /></Suspense>;
  const orders = data?.orders.filter(o => !data.manager || !currentOperator?.id || o.operator_id === currentOperator.id) ?? [];
  return <main className="page cp-page" key={workspace.scope} aria-busy={busy}>
    <header className="cp-heading"><div><p className="section-kicker">PRODUCCIÓN Y ALMACÉN</p><h1>{planning ? 'Planeación' : view === 'stock' ? 'Mis insumos' : view === 'history' ? 'Mi historial' : id ? 'Detalle del pedido' : data?.manager ? 'Órdenes de producción' : `Mi producción${person ? ` · ${person.name.split(' ')[0]}` : ''}`}</h1><p>{planning ? 'Qué preparar y cuánto material necesitas.' : 'Una botana a la vez, con cantidades claras.'}</p></div>
      <button className="button-secondary" aria-label="Actualizar pedidos" disabled={busy || workspace.loading} onClick={() => void workspace.refresh()}><RefreshCw size={18}/></button></header>
    {workspace.error && <div className="cp-warning" role="alert">{workspace.error}<button className="button-secondary" disabled={busy} onClick={() => void workspace.refresh()}>Reintentar consulta</button></div>}
    {workspace.loading && !data && <p role="status">Consultando pedidos…</p>}
    {data && (planning ? <Suspense fallback={<p>Abriendo Planeación…</p>}><PlanningComposer key={workspace.scope} workspace={workspace}/></Suspense> : id ? order ? <OrderDetail key={id} order={order} workspace={workspace}/> : <p>El pedido no está disponible para tu área.</p> : view !== 'orders' ? <>
      <Link className="cp-back" to="/produccion"><ArrowLeft size={17}/> Volver a mis pedidos</Link>
      {view === 'stock' ? <ConnectedStock data={data} orders={orders}/> : <section className="cp-order-grid">{data.jobs.filter(j => orders.some(o => o.id === j.order_id) && ['completed', 'cancelled'].includes(j.status)).map(j => <article className="cp-card" key={j.id}><span className="cp-badge">{labels[j.status]}{j.kind === 'extra' ? ' · Extra' : ''}</span><h2>{data.products.find(p => p.id === j.product_id)?.name ?? 'Botana'}</h2><p>{n(j.result?.actual ?? 0)} bolsas · {staffDate(j.completed_at ?? j.created_at)}</p><Link className="button-secondary" to={`/produccion/pedido/${j.order_id}`}>Ver pedido e historial</Link></article>)}</section>}
      <details className="cp-card" onToggle={e => setShowLegacy(e.currentTarget.open)}><summary>Consultar órdenes anteriores</summary>{showLegacy && <Suspense fallback={<p>Abriendo anteriores…</p>}><StaffWorkspace view={view}/></Suspense>}</details>
    </> : <>
      {data.manager && <div className="cp-toolbar"><Link className="button-primary" to="/planeacion"><Plus size={17}/> Preparar pedido</Link><span className="cp-muted">Planeación y pedidos manuales llegan a esta misma lista.</span></div>}
      <section className="cp-order-grid">{orders.map(o => {
        const jobs = data.jobs.filter(j => j.order_id === o.id); const done = jobs.filter(j => j.status === 'completed').length; const terminal = jobs.every(j => ['completed', 'cancelled'].includes(j.status));
        return <article className="cp-card" key={o.id}><div className="cp-between"><span className="cp-badge">{terminal ? done === jobs.length ? 'Terminado' : 'Concluido con cancelaciones' : jobs.some(j => j.status === 'active') ? 'En producción' : 'Pendiente'}</span><small>{staffDate(o.due_date)}</small></div>
          <h2>Pedido {o.id.slice(0, 6).toUpperCase()}</h2><p>{data.staff.find(s => s.user_id === o.worker_id)?.name ?? 'Producción'} · {done} de {jobs.length} botanas listas</p>
          <p className="cp-muted">{n(jobs.reduce((s, j) => s + Number(j.result?.actual ?? 0), 0))} bolsas registradas</p><Link className="button-primary" to={`/produccion/pedido/${o.id}`}><ClipboardList size={17}/> {terminal ? 'Ver resultados' : 'Abrir pedido'}</Link></article>;
      })}</section>{!orders.length && <p className="cp-card">No hay pedidos nuevos. Los anteriores siguen disponibles abajo.</p>}
      <details className="cp-card" onToggle={e => setShowLegacy(e.currentTarget.open)}><summary>Fritura, Etiquetado y órdenes anteriores</summary><p className="cp-muted">Se conservan sus registros y funcionamiento.</p>{data.admin && <Link className="button-secondary" to="/produccion/anteriores">Consultar archivo de producción</Link>}{showLegacy && <Suspense fallback={<p>Abriendo órdenes anteriores…</p>}>{data.manager ? <StaffAdmin mode="orders" excludePackCreation/> : <StaffWorkspace/>}</Suspense>}</details>
    </>)}
  </main>;
}

function ConnectedStock({ data, orders }: { data: ConnectedSnapshot; orders: ConnectedOrder[] }) {
  const needed = new Map<string, number>();
  const add = (id: string, q: number) => needed.set(id, (needed.get(id) ?? 0) + q);
  for (const j of data.jobs.filter(j => orders.some(o => o.id === j.order_id) && ['pending', 'active'].includes(j.status))) {
    if (!j.source_id) add(j.spec.base_id, j.target * j.spec.base_per_bag);
    for (const i of j.spec.inputs) add(i.product_id, j.target * i.per_bag);
  }
  return <section className="cp-card"><h2>Insumos de mis botanas pendientes</h2><p className="cp-muted">Las tandas que usan sobrante no vuelven a pedir ese alimento a bodega.</p>{[...needed].map(([id, q]) => { const p = data.products.find(p => p.id === id); return <div className="cp-line" key={id}><strong>{p?.name ?? 'Insumo'}</strong><span>Disponible: {n(p?.stock ?? 0)} {p?.unit}<br/>Por utilizar: {n(q)} {p?.unit}</span></div>; })}{!needed.size && <p>No tienes insumos pendientes en los pedidos nuevos.</p>}</section>;
}

function OrderDetail({ order, workspace }: { order: ConnectedOrder; workspace: Workspace }) {
  const { data, busy, run } = workspace; const [selected, setSelected] = useState<string | null>(null); const [extra, setExtra] = useState(false); const [correct, setCorrect] = useState(false);
  if (!data) return null;
  const jobs = data.jobs.filter(j => j.order_id === order.id); const task = jobs.find(j => j.id === selected); const worker = data.staff.find(s => s.user_id === order.worker_id);
  const name = (id: string) => data.products.find(p => p.id === id)?.name ?? 'Producto';
  return <>
    <Link className="cp-back" to="/produccion"><ArrowLeft size={17}/> Volver a los pedidos</Link><section className="cp-card"><div className="cp-between"><div><p className="section-kicker">PEDIDO {order.id.slice(0, 6).toUpperCase()}</p><h2>{worker?.name ?? 'Producción'}</h2><p>{staffDate(order.due_date)} · {jobs.filter(j => j.status === 'completed').length} de {jobs.length} botanas listas</p></div><Factory size={28}/></div>{order.instructions && <p>{order.instructions}</p>}</section>
    {task ? <>
      <button className="cp-back" disabled={busy} onClick={() => { setSelected(null); setCorrect(false); }}><ArrowLeft size={17}/> Volver al pedido</button>
      {task.status === 'cancelled' ? <section className="cp-card"><h2>Tanda cancelada</h2><p>Un encargado canceló esta tanda. No registres otro resultado aquí.</p><button className="button-primary" onClick={() => setSelected(null)}>Volver al pedido</button></section> : task.status === 'completed' && !correct ? <section className="cp-card"><p className="section-kicker">RESULTADO REGISTRADO</p><h2>{name(task.product_id)}</h2><p className="cp-big">{n(task.result?.actual ?? 0)} <small>bolsas listas</small></p><p>{n(task.result?.withdraw ?? 0)} kg utilizados · {n(task.result?.leftover ?? 0)} kg de sobrante</p>
        <HistoryList job={task} data={data}/><div className="cp-toolbar"><button className="button-primary" onClick={() => setSelected(null)}><ArrowLeft size={17}/> Volver al pedido</button><button className="button-secondary" onClick={() => { setSelected(null); setExtra(true); }}><Plus size={17}/> Agregar producción extra</button>{data.admin && <button className="button-secondary" onClick={() => setCorrect(true)}>Corregir captura</button>}</div></section>
        : <ResultForm key={`${task.id}:${task.version}:${correct}`} job={task} correcting={correct} workspace={workspace} onBack={() => { setSelected(null); setCorrect(false); }} onDone={() => setCorrect(false)}/>}
    </> : <>
      {extra ? <ExtraForm order={order} workspace={workspace} onBack={() => setExtra(false)} onDone={() => setExtra(false)}/> : <><section className="cp-order-grid">{jobs.map(j => <article className="cp-card" key={j.id}><div className="cp-between"><span className={`cp-badge ${j.status}`}>{labels[j.status]}</span>{j.kind === 'extra' && <small>Tanda extra</small>}</div><h2>{name(j.product_id)}</h2><p className="cp-big">{n(j.target)} <small>bolsas</small></p><p>Pesar <strong>{n(j.target * j.spec.base_per_bag)} kg</strong> de {name(j.spec.base_id)}</p><p className="cp-muted">{j.source_id ? 'Usa sobrante ya registrado; no se vuelve a descontar de bodega.' : 'Material de bodega.'}</p>
        <details><summary>Ver insumos de esta botana</summary>{j.spec.inputs.map(i => <div className="cp-line" key={i.product_id}><span>{name(i.product_id)}</span><strong>{n(i.per_bag * j.target)} {data.products.find(p => p.id === i.product_id)?.unit}</strong></div>)}</details>
        {j.status === 'pending' ? <button className="button-primary" disabled={busy} onClick={() => void run({ action: 'start', order_id: order.id, job_id: j.id }, () => setSelected(j.id))}><Play size={17}/> Iniciar producción</button> : j.status !== 'cancelled' && <button className={j.status === 'active' ? 'button-primary' : 'button-secondary'} disabled={busy} onClick={() => setSelected(j.id)}>{j.status === 'active' ? 'Registrar resultado' : 'Ver resultados'}</button>}
        {data.manager && ['pending', 'active'].includes(j.status) && <details className="cp-cancel"><summary>Cancelar esta tanda</summary><p>No se moverá inventario; se liberará el sobrante reservado.</p><button className="button-secondary" disabled={busy} onClick={() => void run({ action: 'cancel', order_id: order.id, job_id: j.id })}>Confirmar cancelación</button></details>}
      </article>)}</section>{jobs.some(j => j.status === 'completed') && <button className="button-secondary" onClick={() => setExtra(true)}><Plus size={17}/> Agregar producción extra</button>}</>}
    </>}
  </>;
}

function HistoryList({ job, data }: { job: ProductionJob; data: ConnectedSnapshot }) {
  return <details className="cp-history"><summary><History size={16}/> Historial de esta botana</summary>{data.revisions.filter(r => r.job_id === job.id).map(r => <article key={r.id}><strong>{r.version === 1 ? 'Captura original' : `Corrección ${r.version - 1}`}</strong><p>{r.before_value ? `${n(r.before_value.actual)} → ` : ''}{n(r.after_value.actual)} bolsas · {n(r.after_value.withdraw)} kg · sobrante {n(r.after_value.leftover)} kg</p><small>{staffDate(r.created_at)} · {data.staff.find(s => s.user_id === r.actor_id)?.name ?? (r.actor_id === data.actor_id ? 'Mi usuario' : 'Administración')} · {r.reason || 'Sin diferencias'}</small></article>)}</details>;
}

function ResultForm({ job, correcting, workspace, onBack, onDone }: { job: ProductionJob; correcting: boolean; workspace: Workspace; onBack: () => void; onDone: () => void }) {
  const { data, busy, run } = workspace;
  const [result, setResult] = useState<BatchResult>(job.result ? structuredClone(job.result) : { actual: job.target, withdraw: Number((job.target * job.spec.base_per_bag).toFixed(6)), leftover: 0, leftover_kind: 'plain', consumed: job.spec.inputs.map(i => ({ product_id: i.product_id, quantity: Number((i.per_bag * job.target).toFixed(6)) })), reason: '' });
  const [reason, setReason] = useState(''); const [review, setReview] = useState(false); const [error, setError] = useState('');
  if (!data) return null;
  const name = (id: string) => data.products.find(p => p.id === id)?.name ?? 'Producto';
  const changes = resultDelta(job, job.result, result);
  function check() { const problem = validateResult(job, result) || (correcting && !reason.trim() ? 'Explica por qué corriges la captura.' : null); setError(problem ?? ''); if (!problem) setReview(true); }
  return <section className="cp-card"><p className="section-kicker">{correcting ? 'CORREGIR CAPTURA' : 'REGISTRAR RESULTADO'}</p><h2>{name(job.product_id)}</h2>
    {!review ? <><div className="cp-form-grid"><label>Bolsas listas<input type="number" min="0" max="999999" step="1" value={result.actual} onChange={e => setResult({ ...result, actual: Number(e.target.value) })}/></label><label>Kg utilizados de {name(job.spec.base_id)}<input type="number" step="0.001" min="0" max="999999" value={result.withdraw} onChange={e => setResult({ ...result, withdraw: Number(e.target.value) })}/></label></div>
      {job.spec.ready_base && <div className="cp-form-grid"><label>Sobrante pesado (kg)<input type="number" step="0.001" min="0" max="999999" value={result.leftover} onChange={e => setResult({ ...result, leftover: Number(e.target.value) })}/></label><label>Cómo quedó ese sobrante<select value={result.leftover_kind} onChange={e => setResult({ ...result, leftover_kind: e.target.value as 'plain' | 'same' })}><option value="plain">Sin sazonar</option><option value="same">Ya sazonado de esta botana</option></select></label></div>}
      <h3>Insumos utilizados</h3>{result.consumed.map((i, index) => <label className="cp-line" key={i.product_id}>{name(i.product_id)} ({data.products.find(p => p.id === i.product_id)?.unit})<input type="number" step="0.001" min="0" max="999999" value={i.quantity} onChange={e => setResult({ ...result, consumed: result.consumed.map((x, k) => k === index ? { ...x, quantity: Number(e.target.value) } : x) })}/></label>)}
      <label>¿Qué pasó si hubo diferencia o sobrante?<textarea maxLength={2000} value={result.reason} onChange={e => setResult({ ...result, reason: e.target.value })}/></label>{correcting && <label>Motivo obligatorio de la corrección<textarea value={reason} maxLength={2000} onChange={e => setReason(e.target.value)}/></label>}
      <div className="cp-toolbar"><button className="button-secondary" disabled={busy} onClick={onBack}>Volver al pedido</button><button className="button-primary" disabled={busy} onClick={check}>Revisar resultado</button></div>
    </> : <><p className="cp-big">{n(result.actual)} <small>bolsas listas</small></p><p>{n(result.withdraw)} kg utilizados · {n(result.leftover)} kg sobrantes</p><h3>{correcting ? 'Solo cambia esta diferencia en bodega' : 'Así cambia el inventario'}</h3>{changes.map(i => { const p = data.products.find(p => p.id === i.product_id); return <div className="cp-line" key={i.product_id}><span>{name(i.product_id)}</span><strong>{n(p?.stock ?? 0)} → {n(Number(p?.stock ?? 0) + i.quantity)} {p?.unit}</strong></div>; })}<p className="cp-muted">{job.source_id ? 'El alimento sale del sobrante reservado, sin volver a descontarlo de bodega. Los empaques sí se descuentan.' : 'Cada resultado se registra una sola vez.'} {correcting && 'La captura original seguirá en el historial.'}</p>
      <div className="cp-toolbar"><button className="button-secondary" disabled={busy} onClick={() => setReview(false)}>Volver a editar</button><button className="button-primary" disabled={busy} onClick={() => void run({ action: correcting ? 'correct' : 'complete', order_id: job.order_id, job_id: job.id, ...(correcting ? { expected_version: job.version, reason } : {}), result }, onDone)}><CheckCircle2 size={17}/> {correcting ? 'Confirmar corrección' : 'Confirmar resultado'}</button></div>
    </>}{error && <p role="alert" className="cp-warning">{error}</p>}
  </section>;
}

function ExtraForm({ order, workspace, onBack, onDone }: { order: ConnectedOrder; workspace: Workspace; onBack: () => void; onDone: () => void }) {
  const { data, busy, run } = workspace; const [product, setProduct] = useState(order.specs[0]?.product_id ?? ''); const [target, setTarget] = useState(20); const [source, setSource] = useState(''); const [review, setReview] = useState(false);
  if (!data) return null;
  const spec = order.specs.find(s => s.product_id === product)!;
  const sources = data.jobs.filter(j => j.order_id === order.id && compatibleRemainder(j, spec) && availableRemainder(j, data.jobs) > 0);
  const chosen = sources.find(j => j.id === source); const needed = target * spec.base_per_bag;
  const valid = Number.isInteger(target) && target > 0 && target <= 999999 && (!source || chosen && availableRemainder(chosen, data.jobs) + 0.000001 >= needed);
  return <section className="cp-card"><p className="section-kicker">NUEVA TANDA</p><h2>Agregar producción extra</h2><p className="cp-muted">No cambia el resultado original. Elige de dónde sale el material.</p>
    {!review ? <><div className="cp-form-grid"><label>Botana<select value={product} onChange={e => { setProduct(e.target.value); setSource(''); }}>{order.specs.map(s => <option key={s.product_id} value={s.product_id}>{data.products.find(p => p.id === s.product_id)?.name}</option>)}</select></label><label>Bolsas a preparar<input type="number" min="1" max="999999" step="1" value={target} onChange={e => setTarget(Number(e.target.value))}/></label></div><label>Origen del material<select value={source} onChange={e => setSource(e.target.value)}><option value="">Material nuevo de bodega</option>{sources.map(j => <option key={j.id} value={j.id}>Sobrante de {data.products.find(p => p.id === j.product_id)?.name}: {n(availableRemainder(j, data.jobs))} kg ({j.result?.leftover_kind === 'plain' ? 'sin sazonar' : 'mismo sabor'})</option>)}</select></label><p>Pesar {n(needed)} kg de {data.products.find(p => p.id === spec.base_id)?.name}.</p><p className="cp-muted">Solo aparecen sobrantes pesados y compatibles. Si no hay botana configurada, Administración debe preparar otro pedido.</p><div className="cp-toolbar"><button className="button-secondary" onClick={onBack}>Volver al pedido</button><button className="button-primary" disabled={!valid || busy} onClick={() => setReview(true)}>Revisar tanda extra</button></div></> : <><p>{target} bolsas · {n(needed)} kg</p><p>{source ? 'Se reservará sobrante ya registrado. No se descuenta otra vez el alimento de bodega.' : 'Se usarán insumos nuevos de bodega al confirmar el resultado.'}</p><p>Los empaques se descuentan una vez al registrar el resultado.</p><div className="cp-toolbar"><button className="button-secondary" disabled={busy} onClick={() => setReview(false)}>Volver a editar</button><button className="button-primary" disabled={!valid || busy} onClick={() => void run({ action: 'extra', order_id: order.id, product_id: product, target, source_id: source || null }, onDone)}><Plus size={17}/> Preparar tanda extra</button></div></>}
  </section>;
}
