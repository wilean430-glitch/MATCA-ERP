import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ListPagination, useListPage } from '@/components/navigation/ListPagination';
import { ArrowLeft, Check, CheckCircle2, ClipboardList, LoaderCircle, Play, RefreshCw, Send, Wallet } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import { loadStaffWorkspace, productionAreas, staffCommand, staffDate, staffMoney, STAFF_WORKSPACE_CHANGED, type StaffSnapshot, type StaffTask, type StaffReadView } from './staffApi';
import './staff-workspace.css';
import { getSyncIdentity } from '@/lib/offline/syncIdentity';

export function useStaffWorkspace(view: StaffReadView = 'full', taskId?: string, workerId?: string) {
  const { user, roles, currentOperator, currentMembership } = useAuth();
  const scope = JSON.stringify([user?.id, roles, currentOperator?.id, currentMembership?.operator_id, view, taskId ?? null, workerId ?? null]);
  const activeScope = useRef(scope);
  activeScope.current = scope;
  const mounted = useRef(false);
  const sequence = useRef(0);
  const pending = useRef<{ scope: string; promise: Promise<void> } | null>(null);
  const commandScope = useRef<string | null>(null);
  const [snapshot, setSnapshot] = useState<{ scope: string; data: StaffSnapshot } | null>(null);
  const data = snapshot?.scope === scope ? snapshot.data : null;
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const refresh = useCallback((force = false): Promise<void> => {
    if (!mounted.current || activeScope.current !== scope || !user?.id) return Promise.resolve();
    if (!force && pending.current?.scope === scope) return pending.current.promise;
    const request = ++sequence.current;
    const identity = getSyncIdentity();
    const current = () => mounted.current && activeScope.current === scope
      && sequence.current === request && getSyncIdentity().generation === identity.generation;
    setLoading(true); setError('');
    const promise = (async () => {
      try {
        const result = await loadStaffWorkspace(view, taskId, workerId);
        if (!current()) return;
        if (result.actor_id !== user.id) throw new Error('La sesión cambió. Vuelve a abrir Producción.');
        setSnapshot({ scope, data: result });
      } catch (e) {
        if (!current()) return;
        const code = String((e as { code?: string })?.code ?? '');
        if (code === '42501' || code.startsWith('PGRST30')) setSnapshot(null);
        setError(e instanceof Error ? e.message : 'No fue posible consultar Producción.');
      } finally {
        if (current()) setLoading(false);
      }
    })();
    pending.current = { scope, promise };
    void promise.finally(() => { if (pending.current?.promise === promise) pending.current = null; });
    return promise;
  }, [scope, user?.id]);
  useEffect(() => {
    mounted.current = true;
    setSnapshot(null); setError(''); setMessage(''); setBusy(false);
    void refresh();
    const update = () => { if (document.visibilityState !== 'hidden') void refresh(); };
    window.addEventListener('focus', update);
    window.addEventListener('online', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      mounted.current = false; sequence.current += 1; pending.current = null;
      window.removeEventListener('focus', update); window.removeEventListener('online', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, [refresh]);
  const run = async (command: Record<string, unknown>, done?: () => void) => {
    if (commandScope.current === scope || !mounted.current || !user?.id) return;
    const identity = getSyncIdentity();
    const current = () => mounted.current && activeScope.current === scope
      && getSyncIdentity().generation === identity.generation;
    commandScope.current = scope;
    setBusy(true); setError(''); setMessage('');
    try {
      await staffCommand(command);
      if (!current()) return;
      setMessage('Operación confirmada.'); done?.();
      window.dispatchEvent(new Event(STAFF_WORKSPACE_CHANGED));
      // A pre-command read must never replace the confirmed command's newer snapshot.
      await refresh(true);
    } catch (e) {
      if (current()) setError(e instanceof Error ? e.message : 'No se pudo confirmar. Reintenta la misma operación.');
    } finally {
      if (commandScope.current === scope) commandScope.current = null;
      if (current()) setBusy(false);
    }
  };
  return { data: data?.actor_id === user?.id ? data : null, error, message, loading, busy, refresh, run };
}

export function StaffFeedback({ workspace }: { workspace: ReturnType<typeof useStaffWorkspace> }) {
  return <>{workspace.message && <p className="staff-success" role="status">{workspace.message}</p>}{workspace.error && <div className="staff-error" role="alert">{workspace.error}<button className="button-secondary" onClick={() => void workspace.refresh()}><RefreshCw size={16} /> Reintentar consulta</button></div>}
    {workspace.loading && !workspace.data && <p className="staff-loading" role="status"><LoaderCircle className="spinner" size={18} /> Consultando información…</p>}</>;
}

const labels = { pending: 'Pendiente', active: 'En preparación', completed: 'Terminada', cancelled: 'Cancelada' };
export function StaffWorkspace({ view = 'today' }: { view?: 'today' | 'stock' | 'history' | 'pay' | 'detail' }) {
  const { id } = useParams();
  const workspace = useStaffWorkspace(view === 'today' ? 'work' : view, view === 'detail' ? id : undefined);
  const { data, busy, run } = workspace;
  const navigate = useNavigate();
  const person = data?.staff.find(s => s.user_id === data.actor_id);
  const ownTasks = useMemo(() => data?.tasks.filter(t => t.worker_id === data.actor_id) ?? [], [data?.tasks, data?.actor_id]);
  const tasks = ownTasks.filter(t => t.due_date <= (data?.today ?? '') && ['pending', 'active'].includes(t.status));
  const task = ownTasks.find(t => t.id === id);
  const [request, setRequest] = useState(false);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const ownWeeks = useMemo(() => data?.weeks.filter(w => w.worker_id === data.actor_id) ?? [], [data?.weeks, data?.actor_id]);
  const ownPayments = useMemo(() => data?.payments.filter(p => p.worker_id === data.actor_id) ?? [], [data?.payments, data?.actor_id]);
  const paymentPage = useListPage(ownPayments, JSON.stringify([data?.actor_id, view]));
  const weekPage = useListPage(ownWeeks, JSON.stringify([data?.actor_id, view]));
  const currentWeek = ownWeeks.find(w => w.week === data?.week);
  const totalPending = ownWeeks.reduce((n, w) => n + Number(w.pending), 0);
  const pendingRequest = data?.requests.find(r => r.worker_id === data.actor_id && r.week === data.week && r.status === 'pending');
  function submitAdvance(e: FormEvent) {
    e.preventDefault();
    void run({ action: 'request', amount: Number(amount), note }, () => { setRequest(false); setAmount(''); setNote(''); });
  }
  return <div className="page staff-workspace">
    <header className="staff-heading"><div><p className="section-kicker">{person?.area ? productionAreas[person.area] : 'PRODUCCIÓN'}</p>
      <h1>{view === 'today' ? `Buen día${person ? `, ${person.name.split(' ')[0]}` : ''}` : view === 'pay' ? 'Mi pago' : view === 'history' ? 'Mi historial' : view === 'stock' ? 'Mis insumos' : 'Mi orden'}</h1>
      {data && <p className="staff-muted">{staffDate(data.today)}{person?.area ? ` · ${productionAreas[person.area]}` : ''}</p>}</div>
      <button className="staff-icon-button" title="Actualizar información" aria-label="Actualizar información" disabled={busy || workspace.loading} onClick={() => void workspace.refresh()}><RefreshCw size={18} /></button>
    </header>
    <StaffFeedback workspace={workspace} />
    {data && !person?.area && <div className="staff-notice">Tu área todavía no está asignada. Administración debe confirmar si trabajas en Fritura, Producción o Etiquetado.</div>}
    {data && view === 'today' && <>
      <div className="staff-counts"><span><strong>{tasks.filter(t => t.status === 'pending').length}</strong>Pendientes</span><span><strong>{tasks.filter(t => t.status === 'active').length}</strong>En proceso</span><span><strong>{ownTasks.filter(t => t.completed_at && new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date(t.completed_at)) === data.today).length}</strong>Terminadas</span></div>
      <h2>Trabajo por realizar</h2>
      {!tasks.length && <p className="staff-empty">No tienes órdenes pendientes para hoy.</p>}
      <div className="staff-orders">{tasks.map(t => <article className="staff-order" key={t.id}>
        <div className="staff-between"><span className="staff-muted">{staffDate(t.due_date)} · {t.id.slice(0, 8).toUpperCase()}</span><span className={`staff-status ${t.status}`}>{labels[t.status]}</span></div>
        <h3>{t.product_name}</h3><p className="staff-quantity">{t.target} <span>{t.unit}</span></p>
        <Link className="button-primary" to={`/produccion/orden/${t.id}`}>{t.status === 'active' ? <Play size={16} /> : <ClipboardList size={16} />}{t.status === 'active' ? 'Continuar orden' : 'Preparar orden'}</Link>
      </article>)}</div>
    </>}
    {data && view === 'detail' && (task ? <StaffTaskDetail key={task.id} task={task} workspace={workspace} /> : <p className="staff-empty">La orden no está disponible para tu área.</p>)}
    {data && view === 'stock' && <><h2>Insumos de tus órdenes abiertas</h2>{(() => {
      const ids = new Set(ownTasks.filter(t => ['pending', 'active'].includes(t.status)).flatMap(t => t.inputs.map(i => i.product_id)));
      const rows = data.products.filter(p => ids.has(p.id));
      return rows.length ? rows.map(p => <div className="staff-line" key={p.id}><div>{p.name}<small>{p.sku}</small></div><strong>{p.stock} {p.unit}</strong></div>) : <p className="staff-empty">No hay insumos asociados a órdenes abiertas.</p>;
    })()}</>}
    {data && view === 'history' && <>{ownTasks.filter(t => ['completed', 'cancelled'].includes(t.status)).reverse().map(t => <Link className="staff-history" key={t.id} to={`/produccion/orden/${t.id}`}><div className="staff-between"><h3>{t.product_name}</h3><span className={`staff-status ${t.status}`}>{labels[t.status]}</span></div><p>{t.actual ?? '—'} de {t.target} {t.unit}</p><small>{staffDate(t.completed_at ?? t.due_date)} · {t.reason || 'Sin diferencias registradas'}</small></Link>)}
      {!ownTasks.some(t => ['completed', 'cancelled'].includes(t.status)) && <p className="staff-empty">Todavía no tienes órdenes terminadas.</p>}</>}
    {data && view === 'pay' && <>
      <p className="staff-muted">Semana del {staffDate(data.week)}</p>
      {currentWeek ? <>
        <div className="staff-pay-total"><small>Pendiente de esta semana</small><strong>{staffMoney(Number(currentWeek.pending))}</strong></div>
        <div className="staff-line"><span>Sueldo semanal</span><strong>{staffMoney(Number(currentWeek.salary))}</strong></div>
        <div className="staff-line"><span>Pagos y adelantos recibidos</span><strong>− {staffMoney(Number(currentWeek.paid))}</strong></div>
      </> : <p className="staff-notice">Tu sueldo semanal aún no está configurado. No se ha calculado un saldo.</p>}
      {totalPending > Number(currentWeek?.pending ?? 0) && <div className="staff-notice">Semanas anteriores pendientes: {staffMoney(totalPending - Number(currentWeek?.pending ?? 0))}</div>}
      {pendingRequest ? <p className="staff-notice">Adelanto solicitado: {staffMoney(Number(pendingRequest.amount))} · Pendiente de autorización. Aún no descontado.</p> : currentWeek && Number(currentWeek.pending) > 0 && !request && <button className="button-primary" onClick={() => setRequest(true)}><Wallet size={16} /> Solicitar adelanto</button>}
      {request && <form className="staff-form" onSubmit={submitAdvance}><h2>Solicitar adelanto</h2><label>Importe (MXN)<input required type="number" step="0.01" min="0.01" max={Number(currentWeek?.pending ?? 0)} value={amount} onChange={e => setAmount(e.target.value)} /></label><label>Nota<textarea maxLength={1000} value={note} onChange={e => setNote(e.target.value)} /></label><p className="staff-muted">El saldo cambia cuando Administración registra la entrega del dinero.</p><div className="staff-actions"><button type="button" className="button-secondary" disabled={busy} onClick={() => setRequest(false)}>Cancelar</button><button className="button-primary" disabled={busy}><Send size={16} /> Enviar solicitud</button></div></form>}
      <section className="staff-section"><h2>Movimientos de pago</h2>{paymentPage.visible.map(p => <div className="staff-line" key={p.id}><div>{p.kind === 'advance' ? 'Adelanto recibido' : 'Pago recibido'}<small>{staffDate(p.created_at)} · Semana del {staffDate(p.week)}{p.note && ` · ${p.note}`}</small></div><strong>{staffMoney(Number(p.amount))}</strong></div>)}{!ownPayments.length && <p className="staff-empty">Sin pagos registrados.</p>}<ListPagination pagination={paymentPage} label="Paginación de mis pagos"/></section>
      <section className="staff-section"><h2>Historial por semana</h2>{weekPage.visible.map(w => <div className="staff-line" key={w.week}><div>Semana del {staffDate(w.week)}<small>{Number(w.pending) === 0 ? 'Liquidada' : 'Pendiente'} · Sueldo: {staffMoney(Number(w.salary))}</small></div><strong>{staffMoney(Number(w.pending))}</strong></div>)}<ListPagination pagination={weekPage} label="Paginación de mis semanas"/></section>
    </>}
    {view === 'detail' && <button className="button-secondary" onClick={() => navigate('/produccion')}><ArrowLeft size={16} /> Volver a mi día</button>}
  </div>;
}

function StaffTaskDetail({ task, workspace }: { task: StaffTask; workspace: ReturnType<typeof useStaffWorkspace> }) {
  const { data, run, busy } = workspace;
  const [closing, setClosing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [actual, setActual] = useState(String(task.target));
  const [reason, setReason] = useState('');
  const [consumed, setConsumed] = useState(task.inputs);
  const [validation, setValidation] = useState('');
  const difference = Number(task.target) - Number(actual);
  function review(e: FormEvent) {
    e.preventDefault();
    if (difference !== 0 && !reason.trim()) { setValidation('Indica el motivo de la diferencia.'); return; }
    setValidation(''); setConfirm(true);
  }
  return <section className="staff-detail">
    <div className="staff-between"><span className="staff-muted">{task.id.slice(0, 8).toUpperCase()} · {staffDate(task.due_date)}</span><span className={`staff-status ${task.status}`}>{labels[task.status]}</span></div>
    <h2>{task.product_name}</h2><p className="staff-quantity">{task.status === 'completed' ? `${task.actual} de ` : ''}{task.target} <span>{task.unit}</span></p>
    {task.instructions && <p className="staff-instructions">{task.instructions}</p>}
    <section className="staff-section"><h3>Insumos {task.status === 'completed' ? 'utilizados' : 'para esta orden'}</h3>{(task.consumed ?? task.inputs).map(i => {
      const p = data?.products.find(p => p.id === i.product_id);
      return <div className="staff-line" key={i.product_id}><div>{p?.name ?? i.product_id}<small>{p && `Disponible: ${p.stock} ${p.unit ?? ''}`}</small></div><strong>{i.quantity} {p?.unit}</strong></div>;
    })}</section>
    {task.status === 'pending' && <button className="button-primary" disabled={busy} onClick={() => void run({ action: 'start', task_id: task.id })}><Play size={16} /> Iniciar trabajo</button>}
    {task.status === 'active' && !closing && <button className="button-primary" disabled={busy} onClick={() => setClosing(true)}><CheckCircle2 size={16} /> Registrar resultado</button>}
    {task.status === 'completed' && <div className="staff-notice">Entrega registrada: {task.actual} {task.unit}.{task.reason && ` ${task.reason}`}</div>}
    {closing && task.status === 'active' && <form className="staff-form" onSubmit={review}>
      <h3>{confirm ? 'Confirmar entrega' : 'Resultado del trabajo'}</h3>
      <label>Cantidad lista ({task.unit})<input type="number" min="0" max={task.target} step="0.001" required disabled={confirm} value={actual} onChange={e => setActual(e.target.value)} /></label>
      <label>Motivo / observaciones<textarea maxLength={2000} required={difference !== 0} disabled={confirm} value={reason} onChange={e => setReason(e.target.value)} /></label>
      <h3>Consumo real de insumos</h3>{consumed.map((i, index) => <label key={i.product_id}>{data?.products.find(p => p.id === i.product_id)?.name ?? 'Insumo'}<input type="number" min="0" max="999999" step="0.001" required disabled={confirm} value={i.quantity} onChange={e => setConsumed(rows => rows.map((r, n) => n === index ? { ...r, quantity: Number(e.target.value) } : r))} /></label>)}
      {validation && <p className="staff-error" role="alert">{validation}</p>}
      {confirm && <p className="staff-notice">Se entregarán {actual} {task.unit}. Diferencia: {difference.toFixed(3).replace(/\.?0+$/, '') || '0'}. Se descontarán los insumos capturados.</p>}
      <div className="staff-actions"><button className="button-secondary" type="button" disabled={busy} onClick={() => confirm ? setConfirm(false) : setClosing(false)}>{confirm ? 'Corregir' : 'Cancelar'}</button>
        {confirm ? <button className="button-primary" type="button" disabled={busy} onClick={() => void run({ action: 'complete', task_id: task.id, actual: Number(actual), reason, consumed }, () => { setClosing(false); setConfirm(false); })}><Check size={16} /> Confirmar y terminar</button> : <button className="button-primary" disabled={busy}>Revisar cierre</button>}</div>
    </form>}
  </section>;
}
