import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarClock, RefreshCw, Check, X } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { businessDateKey } from '@/domain/seller-operation/journeyPeriod';
import { addCalendarDays } from '@/features/prospector/prospectTrial';
import { RECOVERIES_CHANGED, readRecoverySnapshot, proposeRecovery, reviewRecovery } from './recoveryApi';
import { recoveryReasons, recoveryStatuses, type RecoveryRequest, type RecoverySnapshot } from './recoveryModel';
import { ReviewNotice } from '@/features/review/ReviewChanges';
import './recovery.css';
import { RecoveryDateChoice } from './RecoveryDateChoice';
import { RecoveryApprovalGroup } from './RecoveryApprovalGroup';
import { groupPendingRecoveries, recoveryRouteChoice } from './recoveryGroups';

export function RecoveryProposal({ source, name, onSent }: {
  source: Pick<RecoveryRequest,'seller_id'|'operator_id'|'store_id'|'source_route_id'|'source_date'|'source_visit_id'|'reason'>;
  name: string; onSent?: () => void;
}) {
  const [open, setOpen] = useState(false), [date, setDate] = useState(addCalendarDays(source.source_date > businessDateKey() ? source.source_date : businessDateKey(),1));
  const [note, setNote] = useState(''), [message, setMessage] = useState(''), [busy, setBusy] = useState(false);
  const lock = useRef(false);
  async function send() {
    if (lock.current) return; lock.current = true; setBusy(true); setMessage('');
    try { const result=await proposeRecovery({ ...source, proposed_date: date, note }); setOpen(false); setMessage(result.status==='approved'?`Esta visita ya tiene regreso autorizado para el ${result.target_date}.`:'Propuesta enviada. Aparecerá otro día cuando administración o supervisión la autoricen.'); onSent?.(); }
    catch (e) { setMessage((e as {message?:string}).message ?? 'No se envió la propuesta. El intento original se conserva.'); }
    finally { lock.current = false; setBusy(false); }
  }
  return <div className="recovery-proposal">
    <button type="button" className="recovery-secondary" aria-expanded={open} onClick={() => setOpen(!open)}><CalendarClock size={16}/> Proponer regreso</button>
    {open && <div className="recovery-form"><strong>{name}</strong><span>{recoveryReasons[source.reason]}</span>
      <RecoveryDateChoice date={date} onChange={setDate} disabled={busy} min={addCalendarDays(source.source_date,1) > businessDateKey() ? addCalendarDays(source.source_date,1) : businessDateKey()}/>
      <details><summary>Agregar nota opcional</summary><label>Nota<textarea maxLength={1000} value={note} onChange={e => setNote(e.target.value)} placeholder="Por ejemplo: mañana vuelve a abrir." /></label></details>
      <button type="button" className="recovery-primary" disabled={busy || !date} onClick={() => void send()}>{busy ? 'Enviando…' : 'Enviar propuesta'}</button>
    </div>}{message && <p role="status">{message}</p>}
  </div>;
}

function RecoveryDecision({ request, snapshot, onSaved }: { request: RecoveryRequest; snapshot: RecoverySnapshot; onSaved: () => void }) {
  const [date, setDate] = useState(request.target_date ?? (request.proposed_date < businessDateKey() ? businessDateKey() : request.proposed_date));
  const [route, setRoute] = useState(request.target_route_id ?? ''), [note,setNote] = useState('');
  const [busy,setBusy] = useState(false), [error,setError] = useState(''); const lock = useRef(false);
  const {options,chosen,existing} = recoveryRouteChoice(snapshot,request,date,route);
  const save = async (decision: 'approved'|'cancelled') => {
    if (lock.current) return; lock.current = true; setBusy(true); setError('');
    try { await reviewRecovery(request, decision, date, chosen, note); onSaved(); }
    catch(e) { setError((e as {message?:string}).message ?? 'No se guardó la decisión.'); }
    finally { lock.current = false; setBusy(false); }
  };
  return <div className="recovery-form"><label>Fecha autorizada<input type="date" min={businessDateKey()} value={date} onChange={e => setDate(e.target.value)}/></label>
    {options.length>1&&!existing?<label>Incorporar al recorrido<select value={chosen} onChange={e => setRoute(e.target.value)}><option value="">Elige la ruta de ese día</option>{options.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>:chosen?<p>Ruta: {options.find(r=>r.id===chosen)?.name}</p>:null}
    {!options.length && <p role="status">No hay una ruta asignada a esta persona para ese día. Elige otra fecha o revisa sus asignaciones.</p>}
    <label>Nota de revisión<textarea maxLength={1000} value={note} onChange={e => setNote(e.target.value)}/></label>
    <div className="recovery-actions"><button className="recovery-primary" type="button" disabled={busy || !chosen} onClick={() => void save('approved')}><Check size={16}/> {request.status === 'approved' ? 'Actualizar autorización' : 'Autorizar visita'}</button>
      <button className="recovery-secondary" type="button" disabled={busy} onClick={() => void save('cancelled')}><X size={16}/> Cancelar solicitud</button></div>
    {error && <p role="alert">{error}</p>}
  </div>;
}

export function RecoveryBoard({ sellerId, compact = false, onSnapshot }: { sellerId?: string; compact?: boolean; onSnapshot?: (snapshot: RecoverySnapshot) => void }) {
  const { user, roles } = useAuth();
  const manager = roles.some(r => ['Administrador','Supervisor'].includes(r));
  const [snapshot,setSnapshot] = useState<RecoverySnapshot|null>(null), [error,setError] = useState(''), [busy,setBusy] = useState(false), [history,setHistory] = useState(false);
  const [message,setMessage] = useState('');
  const loadId = useRef(0), callback = useRef(onSnapshot); callback.current = onSnapshot;
  const refresh = useCallback(async () => {
    const id = ++loadId.current; setBusy(true);
    try { const result = await readRecoverySnapshot(); if (id !== loadId.current) return; setSnapshot(result); setError(navigator.onLine ? '' : 'Sin conexión: se muestra la última consulta guardada.'); if(result) callback.current?.(result); }
    catch(e) { if(id===loadId.current) {setError((e as {message?:string}).message ?? 'No se pudo consultar las reprogramaciones.');if(['42501','PGRST301','PGRST302'].includes(String((e as {code?:string}).code)))setSnapshot(null);} }
    finally { if(id===loadId.current) setBusy(false); }
  }, []);
  useEffect(() => {
    setSnapshot(null); void refresh();
    const visible=()=>{if(document.visibilityState!=='hidden') void refresh();};
    window.addEventListener('online',visible); window.addEventListener('focus',visible); window.addEventListener(RECOVERIES_CHANGED,visible);
    const timer=window.setInterval(visible,30000);
    return()=>{loadId.current++; clearInterval(timer);window.removeEventListener('online',visible);window.removeEventListener('focus',visible);window.removeEventListener(RECOVERIES_CHANGED,visible);};
  },[refresh,user?.id]);
  const current = snapshot?.actor_id === user?.id ? snapshot : null;
  const rows = current?.requests.filter(r => (!sellerId || r.seller_id === sellerId) && (history || r.status !== 'cancelled' && !r.completed_visit_id && !r.continued_by_id)) ?? [];
  const requestCard = (r:RecoveryRequest) => <article key={r.id} data-kind={r.prospect_id ? 'prospect' : 'route'}>
      <div className="recovery-row-heading"><div><span className="recovery-kind">{r.prospect_id ? 'Prospecto en prueba' : 'Tienda de ruta'}</span><h3>{r.store?.name ?? 'Tienda'}</h3><small>{r.seller_name ?? 'Prospectista'} · Pendiente del {r.source_date}</small></div><span className={`recovery-badge ${r.status}`}>{r.completed_visit_id ? 'Atendida' : r.continued_by_id ? 'Reprogramada nuevamente' : recoveryStatuses[r.status]}</span></div>
      <p>{recoveryReasons[r.reason]} · Propuesta: {r.proposed_date}</p>{r.note && <p>{r.note}</p>}
      {r.status==='approved' && <p className="recovery-authorized"><strong>Regreso: {r.target_date}</strong> · {current?.routes.find(rt=>rt.id===r.target_route_id&&rt.seller_id===r.seller_id)?.name ?? 'Ruta autorizada'}{!r.completed_visit_id && r.target_date! < businessDateKey() && <span> · Fecha vencida, requiere revisión</span>}</p>}
      {r.review_note && <small>Revisión: {r.review_note}</small>}
      {manager && current && r.status!=='cancelled' && !r.completed_visit_id && !r.continued_by_id && <details><summary>{r.status==='pending' ? 'Revisar propuesta' : 'Cambiar fecha o cancelar'}</summary><RecoveryDecision key={`${r.id}:${r.revision}`} request={r} snapshot={current} onSaved={()=>void refresh()}/></details>}
      {!manager && r.status==='approved' && !r.completed_visit_id && r.target_date===businessDateKey() && <Link to="/ruta" className="recovery-primary">Ver en mi ruta de hoy</Link>}
    </article>;
  const groups=groupPendingRecoveries(rows), otherRows=rows.filter(r=>r.status!=='pending'||r.completed_visit_id||r.continued_by_id);
  return <section className="recovery-board" aria-label="Reprogramaciones">
    {!compact && <ReviewNotice section="recoveries"/>}
    <header><div><h2><CalendarClock size={22}/> {manager ? 'Reprogramaciones' : 'Pendientes por recuperar'}</h2></div><button type="button" className="recovery-secondary" aria-label="Actualizar reprogramaciones" disabled={busy} onClick={() => void refresh()}><RefreshCw size={16}/></button></header>
    <p>{manager?'Revisa las propuestas y autoriza por persona.':'Aquí verás cuándo se autorice tu regreso.'}</p>
    {compact && <Link to="/reprogramaciones">Abrir todos los pendientes</Link>}
    {message&&<p role="status" className="recovery-authorized">{message}</p>}
    {error && <p role="alert" className="recovery-warning">{error}{current ? ' Se conserva la consulta anterior.' : ''}</p>}
    {!current && busy && <p role="status">Consultando pendientes…</p>}
    {current && !rows.length && <p className="recovery-empty">No hay pendientes en esta consulta.</p>}
    <div className="recovery-list">{current && (manager?groups.map(group=><RecoveryApprovalGroup key={group.key} requests={group.requests} snapshot={current} onSaved={()=>void refresh()} onMessage={setMessage}><div className="recovery-list">{group.requests.map(requestCard)}</div></RecoveryApprovalGroup>):rows.map(requestCard))}</div>
    {manager&&otherRows.length>0&&<details className="recovery-programmed"><summary>Programadas e historial · {otherRows.length}</summary><div className="recovery-list">{otherRows.map(requestCard)}</div></details>}
    <details className="recovery-more"><summary>Más opciones</summary><label className="recovery-history"><input type="checkbox" checked={history} onChange={e=>setHistory(e.target.checked)}/> Mostrar atendidas y canceladas</label>{current&&<small>Última consulta: {new Date(current.snapshot_at).toLocaleString('es-MX',{timeZone:'America/Mexico_City'})}</small>}<p>Las visitas conservan su día habitual. Solo se agrega el regreso autorizado.</p></details>
  </section>;
}

export function RecoveriesPage(){return <div className="page"><RecoveryBoard/></div>;}
