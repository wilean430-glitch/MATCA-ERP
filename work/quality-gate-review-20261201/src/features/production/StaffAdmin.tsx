import { FormEvent, useEffect, useMemo, useState } from 'react';
import { ListPagination, useListPage } from '@/components/navigation/ListPagination';
import { ArrowLeft, Check, Plus, RefreshCw, Trash2, Wallet, X } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import { productionAreas, staffDate, staffMoney, type ProductionArea, type TaskInput } from './staffApi';
import { StaffFeedback, useStaffWorkspace } from './StaffWorkspace';

export function StaffAdmin({ mode = 'orders', worker, section, embedded = false, excludePackCreation = false }: { mode?: 'orders' | 'team'; worker?: string; section?: 'team' | 'payments'; embedded?: boolean; excludePackCreation?: boolean }) {
  const [params, setParams] = useSearchParams();
  const tab = section ?? (mode === 'orders' ? 'tasks' : params.get('tab') === 'payments' ? 'payments' : 'team');
  const workspace = useStaffWorkspace(tab === 'tasks' ? 'orders' : tab === 'payments' ? 'pay' : 'team', undefined, worker);
  const { data: snapshot, busy, run } = workspace;
  const data = useMemo(() => snapshot && worker ? { ...snapshot, staff: snapshot.staff.filter(s=>s.user_id===worker), weeks:snapshot.weeks.filter(w=>w.worker_id===worker), requests:snapshot.requests.filter(r=>r.worker_id===worker), payments:snapshot.payments.filter(p=>p.worker_id===worker) } : snapshot, [snapshot,worker]);
  const { currentOperator } = useAuth();
  function setTab(value: 'team' | 'payments') { const next = new URLSearchParams(params); next.set('tab', value); setParams(next); }
  const [workerId, setWorkerId] = useState(worker ?? params.get('worker') ?? '');
  const [area, setArea] = useState<ProductionArea>('pack');
  const [salary, setSalary] = useState('');
  const [salaryWeek, setSalaryWeek] = useState('');
  const [productId, setProductId] = useState('');
  const [target, setTarget] = useState('');
  const [date, setDate] = useState('');
  const [instructions, setInstructions] = useState('');
  const [inputs, setInputs] = useState<TaskInput[]>([{ product_id: '', quantity: 1 }]);
  const [amount, setAmount] = useState('');
  const [payWeek, setPayWeek] = useState('');
  const [kind, setKind] = useState<'advance' | 'salary'>('advance');
  const [note, setNote] = useState('');
  const [confirmPayment, setConfirmPayment] = useState(false);
  const [newOrder, setNewOrder] = useState(false);
  const peopleById=useMemo(()=>new Map(data?.staff.map(s=>[s.user_id,s])??[]),[data?.staff]);
  const balanceByWorker=useMemo(()=>{const totals=new Map<string,number>();for(const week of data?.weeks??[])totals.set(week.worker_id,(totals.get(week.worker_id)??0)+Number(week.pending));return totals;},[data?.weeks]);
  const pageScope=JSON.stringify([data?.actor_id,tab,workerId]);
  const paymentPage=useListPage(data?.payments??[],pageScope);
  const salaryHistoryPage=useListPage(data?.weeks??[],pageScope);
  const reversedTasks=useMemo(()=>data?.tasks.slice().reverse()??[],[data?.tasks]);
  const taskPage=useListPage(reversedTasks,pageScope);
  const balancePage=useListPage(data?.staff??[],pageScope);
  const [requestStatus,setRequestStatus]=useState('all');
  const requests=useMemo(()=>data?.requests.filter(r=>requestStatus==='all'||r.status===requestStatus)??[],[data?.requests,requestStatus]);
  const requestPage=useListPage(requests,pageScope+requestStatus);
  const selected = peopleById.get(workerId);
  useEffect(() => {
    if (excludePackCreation && selected?.area === 'pack') { setWorkerId(''); setProductId(''); }
  }, [excludePackCreation, selected?.area]);
  useEffect(() => { if (selected?.area) setArea(selected.area); }, [workerId, selected?.area]);
  const operatorId = selected?.operator_id ?? currentOperator?.id ?? data?.default_operator_id ?? '';
  const products = data?.products.filter(p => p.operator_id === operatorId) ?? [];
  const eligibleOutputs = products.filter(p => selected?.area === 'pack' ? p.sellable : !p.sellable);
  const workers = <select required value={workerId} onChange={e => { setWorkerId(e.target.value); setProductId(''); setConfirmPayment(false); }}><option value="">Seleccionar persona</option>{data?.staff.filter(s => !excludePackCreation || s.area !== 'pack').map(s => <option key={s.user_id} value={s.user_id}>{s.name}{s.area ? ` · ${productionAreas[s.area]}` : ' · Sin área'}</option>)}</select>;
  const weekBalance = data?.weeks.find(w => w.worker_id === workerId && w.week === (payWeek || data.week));
  async function create(e: FormEvent) {
    e.preventDefault();
    if (excludePackCreation && selected?.area === 'pack') return;
    await run({ action: 'create', worker_id: workerId, product_id: productId, target: Number(target), due_date: date || data?.today, inputs, instructions }, () => { setNewOrder(false); setTarget(''); setInputs([{ product_id: '', quantity: 1 }]); });
  }
  function submitPayment(e: FormEvent) { e.preventDefault(); setConfirmPayment(true); }
  return <div className="page staff-workspace staff-admin">
    {!embedded && mode === 'team' && <Link className="staff-back-link" to="/equipo"><ArrowLeft size={16} /> Equipo</Link>}
    {!embedded && <header className="staff-heading"><div><p className="section-kicker">{mode === 'team' ? 'EQUIPO' : 'OPERACIÓN'}</p><h1>{mode === 'team' ? 'Equipo de producción' : 'Producción'}</h1><p className="staff-muted">{mode === 'team' ? 'Áreas y pagos' : 'Órdenes de trabajo'}</p></div><button className="staff-icon-button" disabled={busy || workspace.loading} title="Actualizar información" aria-label="Actualizar información" onClick={() => void workspace.refresh()}><RefreshCw size={18} /></button></header>}
    <StaffFeedback workspace={workspace} />
    {!embedded && mode === 'team' && <div className="staff-tabs" role="tablist" aria-label="Equipo de producción">{([['team','Áreas'],['payments','Pagos']] as const).filter(([value]) => value !== 'payments' || data?.payroll_admin).map(([value,label]) => <button key={value} role="tab" aria-selected={tab === value} aria-controls={`staff-admin-${value}`} id={`staff-tab-${value}`} className={tab === value ? 'active' : ''} onClick={() => { setTab(value); setConfirmPayment(false); }}>{label}</button>)}</div>}
    {data && tab === 'tasks' && <section aria-label="Órdenes de producción" id="staff-admin-tasks">
      <div className="staff-heading"><h2>Órdenes por área</h2><button className="button-primary" onClick={() => setNewOrder(v => !v)}><Plus size={16} /> Nueva orden</button></div>
      {newOrder && <form className="staff-form staff-admin-form" onSubmit={create}><h3>Preparar orden de trabajo</h3><label>Responsable{workers}</label>
        {selected && !selected.area && <p className="staff-notice">Asigna su área en Equipo antes de preparar la orden.</p>}
        <label>Producto de salida<select required value={productId} onChange={e => setProductId(e.target.value)}><option value="">Seleccionar producto</option>{eligibleOutputs.map(p => <option value={p.id} key={p.id}>{p.name} · {p.unit || 'pzas'}</option>)}</select></label>
        {selected?.area && !eligibleOutputs.length && <p className="staff-notice">No hay productos de salida configurados para esta área. <Link to="/productos">Revisar catálogo</Link></p>}
        <div className="staff-form-grid"><label>Cantidad solicitada<input type="number" min="0.001" max="999999" step="0.001" required value={target} onChange={e => setTarget(e.target.value)} /></label><label>Día de trabajo<input type="date" required value={date || data.today} onChange={e => setDate(e.target.value)} /></label></div>
        <h3>Insumos para el lote completo</h3>{inputs.map((i,index) => <div className="staff-input-row" key={index}><label>Insumo<select required value={i.product_id} onChange={e => setInputs(rows => rows.map((r,n) => n === index ? { ...r, product_id: e.target.value } : r))}><option value="">Seleccionar insumo</option>{products.filter(p => p.id !== productId).map(p => <option value={p.id} key={p.id}>{p.name} · {p.stock} {p.unit}</option>)}</select></label><label>Cantidad<input required type="number" min="0.001" max="999999" step="0.001" value={i.quantity} onChange={e => setInputs(rows => rows.map((r,n) => n === index ? { ...r, quantity: Number(e.target.value) } : r))} /></label><button type="button" className="staff-icon-button" aria-label={`Quitar insumo ${index + 1}`} title="Quitar insumo" disabled={inputs.length === 1} onClick={() => setInputs(rows => rows.filter((_,n) => n !== index))}><Trash2 size={16} /></button></div>)}
        <button type="button" className="button-secondary" disabled={inputs.length >= 50} onClick={() => setInputs(rows => [...rows, { product_id: '', quantity: 1 }])}><Plus size={16} /> Agregar insumo</button>
        <label>Instrucciones<textarea maxLength={3000} value={instructions} onChange={e => setInstructions(e.target.value)} /></label><div className="staff-actions"><button type="button" className="button-secondary" onClick={() => setNewOrder(false)}>Cancelar</button><button className="button-primary" disabled={busy || !selected?.area}><Check size={16} /> Crear orden</button></div></form>}
      {!data.tasks.length && <p className="staff-empty">No hay órdenes de trabajo por área.</p>}
      <div className="staff-orders">{taskPage.visible.map(t => <article className="staff-order" key={t.id}><div className="staff-between"><span className="staff-status">{productionAreas[t.area]}</span><span className="staff-muted">{staffDate(t.due_date)}</span></div><h3>{t.product_name}</h3><p className="staff-quantity">{t.actual !== null ? `${t.actual} / ` : ''}{t.target} <span>{t.unit}</span></p><p>{peopleById.get(t.worker_id)?.name ?? 'Responsable'} · {t.status === 'pending' ? 'Pendiente' : t.status === 'active' ? 'En proceso' : t.status === 'completed' ? 'Terminada' : 'Cancelada'}</p>{t.reason && <p className="staff-muted">{t.reason}</p>}{['pending','active'].includes(t.status) && <button className="button-secondary" disabled={busy} onClick={() => { if(window.confirm('¿Cancelar esta orden de trabajo? No se generarán movimientos de inventario.')) void run({ action: 'cancel', task_id: t.id }); }}><X size={16} /> Cancelar orden</button>}</article>)}</div>
      <ListPagination pagination={taskPage} label="Paginación de órdenes"/>
      <Link to="/produccion/anteriores" className="staff-muted">Consultar órdenes anteriores de producción</Link>
    </section>}
    {data && tab === 'team' && <section role="tabpanel" aria-labelledby="staff-tab-team" id="staff-admin-team"><h2>Área fija de trabajo</h2>{data.staff.map(s => <div className="staff-line" key={s.user_id}><div>{s.name}<small>{s.area ? productionAreas[s.area] : 'Sin área asignada'}</small></div>{data.payroll_admin && <button className="button-secondary" onClick={() => { setWorkerId(s.user_id); setArea(s.area ?? 'pack'); }}>Configurar</button>}</div>)}
      {data.payroll_admin && <form className="staff-form staff-admin-form" onSubmit={e => { e.preventDefault(); void run({ action: 'assign', worker_id: workerId, operator_id: operatorId, area }); }}><h3>Asignar área</h3><label>Persona{workers}</label><label>Área<select value={area} onChange={e => setArea(e.target.value as ProductionArea)}>{Object.entries(productionAreas).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></label><button className="button-primary" disabled={busy || !workerId}><Check size={16} /> Guardar área</button></form>}
    </section>}
    {data?.payroll_admin && tab === 'payments' && <section role="tabpanel" aria-labelledby="staff-tab-payments" id="staff-admin-payments">
      <h2>Saldo pendiente por persona</h2>{balancePage.visible.map(s => <div className="staff-line" key={s.user_id}><div>{s.name}<small>{balanceByWorker.has(s.user_id) ? 'Semanas pendientes acumuladas' : 'Sueldo sin configurar'}</small></div><strong>{balanceByWorker.has(s.user_id) ? staffMoney(balanceByWorker.get(s.user_id)??0) : '—'}</strong></div>)}
      <ListPagination pagination={balancePage} label="Paginación de saldos"/>
      <form className="staff-form staff-admin-form" onSubmit={e => { e.preventDefault(); void run({ action: 'rate', worker_id: workerId, week: salaryWeek || data.week, amount: Number(salary) }); }}><h3>Sueldo semanal</h3><label>Persona{workers}</label><div className="staff-form-grid"><label>Sueldo (MXN)<input required type="number" min="0" max="999999" step="0.01" value={salary} onChange={e => setSalary(e.target.value)} /></label><label>Vigente desde el lunes<input required type="date" value={salaryWeek || data.week} onChange={e => setSalaryWeek(e.target.value)} /></label></div><button className="button-primary" disabled={busy || !selected?.area}>Guardar sueldo</button></form>
      <form className="staff-form staff-admin-form" onSubmit={submitPayment}><h3>Registrar dinero entregado</h3><label>Persona{workers}</label><label>Semana<select value={payWeek || data.week} onChange={e => { setPayWeek(e.target.value); setConfirmPayment(false); }}><option value={data.week}>{staffDate(data.week)} · Actual</option>{data.weeks.filter(w => w.worker_id === workerId && w.week !== data.week).map(w => <option key={w.week} value={w.week}>{staffDate(w.week)} · Pendiente {staffMoney(Number(w.pending))}</option>)}</select></label><p className="staff-muted">Saldo de esa semana: {weekBalance ? staffMoney(Number(weekBalance.pending)) : 'Sin sueldo configurado'}</p><label>Concepto<select value={kind} onChange={e => { setKind(e.target.value as 'advance' | 'salary'); setConfirmPayment(false); }}><option value="advance">Adelanto</option><option value="salary">Pago de sueldo</option></select></label><label>Importe entregado (MXN)<input required type="number" min="0.01" step="0.01" max={Number(weekBalance?.pending ?? 0)} value={amount} onChange={e => { setAmount(e.target.value); setConfirmPayment(false); }} /></label><label>Referencia / nota<textarea maxLength={1000} value={note} onChange={e => { setNote(e.target.value); setConfirmPayment(false); }} /></label>
        {confirmPayment ? <div className="staff-notice">¿Confirmas que entregaste {staffMoney(Number(amount))} a {selected?.name}?<div className="staff-actions"><button className="button-secondary" type="button" disabled={busy} onClick={() => setConfirmPayment(false)}>Volver</button><button className="button-primary" type="button" disabled={busy} onClick={() => void run({ action: 'payment', worker_id: workerId, week: payWeek || data.week, amount: Number(amount), kind, note }, () => { setConfirmPayment(false); setAmount(''); setNote(''); })}><Check size={16} /> Confirmar entrega</button></div></div> : <button className="button-primary" disabled={busy || !weekBalance}><Wallet size={16} /> Revisar pago</button>}
      </form>
      <section className="staff-section"><h2>Solicitudes de adelanto</h2><label>Mostrar solicitudes<select aria-label="Filtrar solicitudes" value={requestStatus} onChange={e=>setRequestStatus(e.target.value)}><option value="all">Todas</option><option value="pending">Pendientes</option><option value="paid">Entregadas</option><option value="rejected">Rechazadas</option></select></label>{!requests.length && <p className="staff-empty">No hay solicitudes.</p>}{requestPage.visible.map(r => <div className="staff-request" key={r.id}><div className="staff-between"><strong>{peopleById.get(r.worker_id)?.name}</strong><span>{staffMoney(Number(r.amount))}</span></div><p className="staff-muted">Semana del {staffDate(r.week)} · {r.status === 'pending' ? 'Pendiente' : r.status === 'paid' ? 'Entregada' : 'Rechazada'}</p><p>{r.note}</p>{r.status === 'pending' && <div className="staff-actions"><button className="button-secondary" disabled={busy} onClick={() => { if(window.confirm('¿Rechazar esta solicitud?')) void run({ action: 'reject', worker_id: r.worker_id, week: r.week, request_id: r.id }); }}>Rechazar</button><button className="button-primary" disabled={busy} onClick={() => { if(window.confirm(`¿Confirmas que ya entregaste ${staffMoney(Number(r.amount))}?`)) void run({ action: 'payment', worker_id: r.worker_id, week: r.week, request_id: r.id, amount: Number(r.amount), kind: 'advance', note: r.note }); }}>Registrar entrega</button></div>}</div>)}<ListPagination pagination={requestPage} label="Paginación de solicitudes"/></section>
      <section className="staff-section"><h2>Sueldos por semana</h2>{salaryHistoryPage.visible.map(w => <div className="staff-line" key={w.worker_id+':'+w.week}><div>{peopleById.get(w.worker_id)?.name}<small>Semana del {staffDate(w.week)} · Pagado {staffMoney(Number(w.paid))} · Pendiente {staffMoney(Number(w.pending))}</small></div><strong>{staffMoney(Number(w.salary))}</strong></div>)}<ListPagination pagination={salaryHistoryPage} label="Paginación de sueldos por semana"/></section>
      <section className="staff-section"><h2>Historial de pagos</h2>{paymentPage.visible.map(p => <div className="staff-line" key={p.id}><div>{peopleById.get(p.worker_id)?.name}<small>{p.kind === 'advance' ? 'Adelanto' : 'Sueldo'} · {staffDate(p.created_at)} · Semana del {staffDate(p.week)}{p.note && ` · ${p.note}`}</small></div><strong>{staffMoney(Number(p.amount))}</strong></div>)}<ListPagination pagination={paymentPage} label="Paginación de pagos"/></section>
    </section>}
  </div>;
}
