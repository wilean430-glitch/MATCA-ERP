import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import { getSyncIdentity, assertSyncIdentity } from '@/lib/offline/syncIdentity';
import { closeOldVisit, readVisitReviews, visitReviewTotals, type VisitReviewRow, type VisitReviewSnapshot } from './visitReviewApi';
import './visit-review.css';

const date=(v: unknown)=>v?new Date(String(v)).toLocaleString('es-MX',{timeZone:'America/Mexico_City'}):'Sin fecha';
const money=(n: number)=>n.toLocaleString('es-MX',{style:'currency',currency:'MXN'});
export function VisitReviewPanel({sellerId,visitId,expanded=false}: {sellerId?: string;visitId?: string;expanded?: boolean}) {
  const {primaryRole,user}=useAuth();
  const [open,setOpen]=useState(expanded),[snapshot,setSnapshot]=useState<VisitReviewSnapshot|null>(null);
  const [selected,setSelected]=useState<VisitReviewRow|null>(null),[reason,setReason]=useState(''),[confirmed,setConfirmed]=useState(false);
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const generation=useRef(0),lock=useRef<number|null>(null);
  const allowed=['Administrador','Supervisor'].includes(primaryRole??'');
  async function load() {
    if (lock.current === generation.current) return;
    const token=++generation.current,identity=getSyncIdentity();setBusy(true);setMessage('');
    try {const data=await readVisitReviews(sellerId,visitId);assertSyncIdentity(identity);if(token===generation.current){setSnapshot(data);setSelected(null);}}
    catch(error){if(token===generation.current)setMessage((error as Error).message);}
    finally{if(token===generation.current)setBusy(false);}
  }
  useEffect(()=>{generation.current++;setSnapshot(null);setSelected(null);setReason('');setConfirmed(false);
    if(open&&allowed)void load();return()=>{generation.current++;};
    // Requests are scoped by seller and role; stale responses never replace another profile.
  },[sellerId,visitId,open,allowed,user?.id]);
  if(!allowed)return null;
  if(snapshot && snapshot.actor_id!==user?.id)return <section className="visit-review"><p role="status">Actualizando el perfil de revisión…</p></section>;
  const totals=selected?visitReviewTotals(selected.evidence):null;
  async function close() {
    if(lock.current===generation.current||busy||!selected)return;
    const row=selected,identity=getSyncIdentity(),token=++generation.current;lock.current=token;setBusy(true);setMessage('');
    try {const result=await closeOldVisit(row,reason,confirmed);assertSyncIdentity(identity);
      if(token!==generation.current)return;
      setSnapshot(old=>old?{...old,rows:old.rows.filter(v=>v.visit.id!==result.visit_id),history:[{...result,store_name:row.store_name},...old.history.filter(a=>a.visit_id!==result.visit_id)]}:old);
      setSelected(null);setReason('');setConfirmed(false);setMessage('Visita antigua cerrada. Sus ventas, cobros y movimientos quedaron iguales.');
    }catch(error){if(token===generation.current)setMessage((error as Error).message);}
    finally{if(lock.current===token)lock.current=null;if(token===generation.current)setBusy(false);}
  }
  return <section className="visit-review"><details open={open} onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary onClick={e=>{if(busy)e.preventDefault();}}>Visitas antiguas pendientes · Revisar y cerrar</summary>
    {open&&<><p>Revisa una visita antigua sin reabrir sus ventas. No se cambiarán cobros ni inventario.</p>
      <button type="button" disabled={busy} onClick={()=>void load()}>{busy?'Consultando…':'Actualizar revisión'}</button>
      {message&&<p role="status" className="visit-review-warning">{message}</p>}
      {!snapshot&&!busy&&!message&&<p>Abre la revisión para consultar las visitas.</p>}
      {snapshot&&<><div className="visit-review-list">{snapshot.rows.map(row=><article className="visit-review-row" key={row.visit.id}>
        <h3>{row.store_name||'Tienda'}</h3><small>Visita iniciada: {date(row.visit.arrival_at??row.visit.created_at)}</small>
        <button type="button" disabled={busy} onClick={()=>{setSelected(row);setReason('');setConfirmed(false);setMessage('');}}>Revisar visita</button>
      </article>)}</div>{snapshot.rows.length===0&&<p>No hay visitas antiguas pendientes para esta consulta.</p>}</>}
      {selected&&totals&&<section className="visit-review-row" aria-label="Revisión de visita antigua"><h3>{selected.store_name}</h3>
        <p>Inicio original: {date(selected.visit.arrival_at??selected.visit.created_at)}</p>
        <dl className="visit-review-facts"><div><dt>Ventas registradas</dt><dd>{totals.sales} · {money(totals.total)}</dd></div>
          <div><dt>Cobros registrados</dt><dd>{money(totals.payments)}</dd></div><div><dt>Cambios</dt><dd>{totals.changes}</dd></div><div><dt>Movimientos de producto</dt><dd>{totals.movements}</dd></div></dl>
        <p className="visit-review-warning">Se cerrará como «Visita antigua regularizada», sin inventar una venta ni descontar mercancía.</p>
        <label>Motivo del cierre<textarea value={reason} disabled={busy} minLength={10} maxLength={500} onChange={e=>setReason(e.target.value)} placeholder="Explica por qué quedó abierta y qué revisaste"/></label>
        <label className="visit-review-check"><input type="checkbox" disabled={busy} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/><span>Confirmé con el trabajador que su celular ya sincronizó y no tiene datos pendientes de esta visita.</span></label>
        <div className="visit-review-actions"><button className="visit-review-primary" type="button" disabled={busy||!confirmed||reason.trim().length<10} onClick={()=>void close()}>{busy?'Confirmando…':'Confirmar cierre antiguo'}</button>
          <button type="button" disabled={busy} onClick={()=>setSelected(null)}>Volver sin cerrar</button></div>
      </section>}
      {snapshot&&snapshot.history.length>0&&<section><h3>Historial de cierres administrativos</h3>{snapshot.history.map(a=><article className="visit-review-history" key={a.id}>
        <strong>{a.store_name||'Tienda'} · Visita antigua regularizada</strong><p>{date(a.closed_at)} · {a.closed_by_name||'Administración o supervisión'}</p><p>{a.reason}</p>
        <details><summary>Responsable y registro conservado</summary><p>Responsable: {a.closed_by}</p><p>Registro: {a.id}</p></details>
      </article>)}</section>}
    </>}
  </details></section>;
}
export function VisitReviewsPage(){const [params]=useSearchParams();return <main className="page"><p className="section-kicker">Operación comercial</p><h1>Revisión de visitas antiguas</h1>
  <VisitReviewPanel sellerId={params.get('sellerId')||undefined} visitId={params.get('visitId')||undefined} expanded/></main>;}
