import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import { getSyncIdentity, assertSyncIdentity } from '@/lib/offline/syncIdentity';
import { closeOldVisit, readVisitReviews, readHistoricalJourneys, endHistoricalJourney, type HistoricalJourneyRow, visitReviewTotals, type VisitReviewRow, type VisitReviewSnapshot } from './visitReviewApi';
import './visit-review.css';

const date=(v: unknown)=>v?new Date(String(v)).toLocaleString('es-MX',{timeZone:'America/Mexico_City'}):'Sin fecha';
const money=(n: number)=>n.toLocaleString('es-MX',{style:'currency',currency:'MXN'});
export function VisitReviewPanel({sellerId,visitId,expanded=false}: {sellerId?: string;visitId?: string;expanded?: boolean}) {
  const {primaryRole,user}=useAuth();
  const [open,setOpen]=useState(expanded),[snapshot,setSnapshot]=useState<VisitReviewSnapshot|null>(null);
  const [selected,setSelected]=useState<VisitReviewRow|null>(null),[reason,setReason]=useState(''),[confirmed,setConfirmed]=useState(false);
  const [historicalGapConfirmed,setHistoricalGapConfirmed]=useState(false);
  const [stockGapConfirmed,setStockGapConfirmed]=useState(false),[journeys,setJourneys]=useState<HistoricalJourneyRow[]>([]);
  const [journeySelection,setJourneySelection]=useState<HistoricalJourneyRow|null>(null);
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const generation=useRef(0),lock=useRef<number|null>(null);
  const allowed=['Administrador','Supervisor'].includes(primaryRole??'');
  async function load() {
    if (lock.current === generation.current) return;
    const token=++generation.current,identity=getSyncIdentity();setHistoricalGapConfirmed(false);setBusy(true);setMessage('');
    try {const [data,oldJourneys]=await Promise.all([readVisitReviews(sellerId,visitId),readHistoricalJourneys(sellerId)]);assertSyncIdentity(identity);if(token===generation.current){setSnapshot(data);setJourneys(oldJourneys);setSelected(null);setJourneySelection(null);}}
    catch(error){if(token===generation.current)setMessage((error as Error).message);}
    finally{if(token===generation.current)setBusy(false);}
  }
  useEffect(()=>{generation.current++;setHistoricalGapConfirmed(false);setSnapshot(null);setJourneys([]);setJourneySelection(null);setSelected(null);setReason('');setConfirmed(false);
    if(open&&allowed)void load();return()=>{generation.current++;};
    // Requests are scoped by seller and role; stale responses never replace another profile.
  },[sellerId,visitId,open,allowed,user?.id]);
  if(!allowed)return null;
  if(snapshot && snapshot.actor_id!==user?.id)return <section className="visit-review"><p role="status">Actualizando el perfil de revisión…</p></section>;
  const totals=selected?visitReviewTotals(selected.evidence):null;
  async function close() {
    if(lock.current===generation.current||busy||!selected)return;
    const row=selected,identity=getSyncIdentity(),token=++generation.current;lock.current=token;setBusy(true);setMessage('');
    try {const result=await closeOldVisit(row,reason,confirmed,stockGapConfirmed,historicalGapConfirmed);assertSyncIdentity(identity);
      if(token!==generation.current)return;
      const refreshedJourneys=await readHistoricalJourneys(sellerId);assertSyncIdentity(identity);if(token!==generation.current)return;
      setSnapshot(old=>old?{...old,rows:old.rows.filter(v=>v.visit.id!==result.visit_id),history:[{...result,store_name:row.store_name},...old.history.filter(a=>a.visit_id!==result.visit_id)]}:old);
      setSelected(null);setReason('');setConfirmed(false);setStockGapConfirmed(false);setHistoricalGapConfirmed(false);setJourneys(refreshedJourneys);setMessage('Visita antigua cerrada. Sus ventas, cobros y movimientos quedaron iguales.');
    }catch(error){if(token===generation.current)setMessage((error as Error).message);}
    finally{if(lock.current===token)lock.current=null;if(token===generation.current)setBusy(false);}
  }
  async function endJourney(){
    if(busy||!journeySelection||lock.current===generation.current)return;
    const row=journeySelection,identity=getSyncIdentity(),token=++generation.current;lock.current=token;setBusy(true);setMessage('');
    try{await endHistoricalJourney(row,reason,confirmed);assertSyncIdentity(identity);if(token!==generation.current)return;
      setJourneys(old=>old.filter(j=>j.journey.id!==row.journey.id));setJourneySelection(null);setReason('');setConfirmed(false);setMessage('Jornada anterior terminada administrativamente. La conciliación sigue pendiente. Vuelve a la tienda y actualiza para iniciar la jornada de hoy.');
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
        <h3>{row.store_name||'Tienda'}</h3>{!row.visit.operator_id&&<p>Sin operador identificado · Solo consulta. Este registro no impide revisar los demás.</p>}<small>Visita iniciada: {date(row.visit.arrival_at??row.visit.created_at)}</small>
        <button type="button" disabled={busy} onClick={()=>{setJourneySelection(null);setSelected(row);setReason('');setConfirmed(false);setStockGapConfirmed(false);setHistoricalGapConfirmed(false);setMessage('');}}>Revisar visita</button>
      </article>)}</div>{snapshot.rows.length===0&&<p>No hay visitas antiguas pendientes para esta consulta.</p>}</>}
      {selected&&totals&&<section className="visit-review-row" aria-label="Revisión de visita antigua"><h3>{selected.store_name}</h3>
        <p>Inicio original: {date(selected.visit.arrival_at??selected.visit.created_at)}</p>
        <dl className="visit-review-facts"><div><dt>Ventas registradas</dt><dd>{totals.sales} · {money(totals.total)}</dd></div>
          <div><dt>Cobros registrados</dt><dd>{money(totals.payments)}</dd></div><div><dt>Cambios</dt><dd>{totals.changes}</dd></div><div><dt>Movimientos de producto</dt><dd>{totals.movements}</dd></div></dl>
        {selected.historical_review?.code==='historical_gaps'&&<><p role="status" className="visit-review-warning">Faltan cobros registrados: {money(Number(selected.historical_review.missing_payment??0))}. {selected.historical_review.missing_sale_movements?'También faltan salidas de producto. ':''}Cerrar la visita no la da por pagada ni confirma entrega o inventario conciliado.</p>{Number(selected.historical_review.missing_sale_items_amount??0)>0&&<p className="visit-review-warning">Diferencia de detalle pendiente: {money(Number(selected.historical_review.missing_sale_items_amount))}. El detalle solo suma {money(Number(selected.historical_review.recorded_items_total))}; no se añadirán productos para completarlo.</p>}<label className="visit-review-check"><input type="checkbox" disabled={busy} checked={historicalGapConfirmed} onChange={e=>setHistoricalGapConfirmed(e.target.checked)}/><span>Entiendo que los cobros, el detalle y las salidas faltantes seguirán pendientes y quedarán en el historial, sin crear registros.</span></label></>}
        {!selected.visit.operator_id&&<p className="visit-review-warning">Este registro solo puede consultarse. Requiere identificar su operador antes de cualquier cierre.</p>}
        {selected.stock_review?.code==='missing_sale_movements'&&<><p role="status" className="visit-review-warning">Faltan salidas antiguas de producto. El cierre dejará este faltante pendiente de revisión; no creará movimientos ni ajustará inventario.</p>
        <label className="visit-review-check"><input type="checkbox" disabled={busy} checked={stockGapConfirmed} onChange={e=>setStockGapConfirmed(e.target.checked)}/><span>Entiendo que el faltante de salidas quedará registrado y no significa que el inventario esté conciliado.</span></label></>}
        <p className="visit-review-warning">{!selected.visit.operator_id?'Solo consulta: no se intentará cerrar este registro.':selected.historical_review?.code==='historical_gaps'?'Se registrará un cierre administrativo con pendientes. No confirma pago, entrega ni inventario conciliado.':'Se cerrará como «Visita antigua regularizada», sin inventar una venta ni descontar mercancía.'}</p>
        <label>Motivo del cierre<textarea value={reason} disabled={busy} minLength={10} maxLength={500} onChange={e=>setReason(e.target.value)} placeholder="Explica por qué quedó abierta y qué revisaste"/></label>
        <label className="visit-review-check"><input type="checkbox" disabled={busy} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/><span>Confirmé con el trabajador que su celular ya sincronizó y no tiene datos pendientes de esta visita.</span></label>
        <div className="visit-review-actions"><button className="visit-review-primary" type="button" disabled={busy||!selected.visit.operator_id||!confirmed||reason.trim().length<10||selected.historical_review?.code==='historical_gaps'&&!historicalGapConfirmed||selected.stock_review?.code==='missing_sale_movements'&&!stockGapConfirmed} onClick={()=>void close()}>{busy?'Confirmando…':'Confirmar cierre antiguo'}</button>
          <button type="button" disabled={busy} onClick={()=>setSelected(null)}>Volver sin cerrar</button></div>
      </section>}

      {journeys.length>0&&<section><h3>Jornada anterior · Paso siguiente</h3><p>Primero revisa sus visitas pendientes. Después podrás terminar la jornada sin marcarla como liquidada.</p>
        {journeys.map(row=><article className="visit-review-row" key={row.journey.id}><p>Inicio: {date(row.journey.started_at)}</p><button disabled={busy} type="button" onClick={()=>{setSelected(null);setJourneySelection(row);setReason('');setConfirmed(false);setMessage('');}}>Revisar fin de jornada anterior</button></article>)}
      </section>}
      {journeySelection&&<section className="visit-review-row" aria-label="Revisión de jornada anterior"><h3>Terminar jornada anterior</h3><p className="visit-review-warning">Solo se cerrará el período de trabajo. Las ventas, cobros y productos se conservan. La entrega y la conciliación seguirán pendientes; esto no es una liquidación.</p>
       <label>Motivo del fin de jornada<textarea disabled={busy} maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
       <label className="visit-review-check"><input type="checkbox" disabled={busy} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/><span>Confirmé que el celular de origen terminó de sincronizar y entiendo que la conciliación sigue pendiente.</span></label>
       <button type="button" className="visit-review-primary" disabled={busy||!confirmed||reason.trim().length<10} onClick={()=>void endJourney()}>Terminar jornada sin liquidar</button>
      </section>}
      {snapshot&&snapshot.history.length>0&&<section><h3>Historial de cierres administrativos</h3>{snapshot.history.map(a=><article className="visit-review-history" key={a.id}>
        <strong>{a.store_name||'Tienda'} · Visita antigua regularizada</strong><p>{date(a.closed_at)} · {a.closed_by_name||'Administración o supervisión'}</p><p>{a.reason}</p>{a.evidence.historical_review?.code==='historical_gaps'&&<p className="visit-review-warning">Cobros registrados faltantes: {money(Number(a.evidence.historical_review.missing_payment??0))}. El cierre no confirma pago ni inventario conciliado. {Number(a.evidence.historical_review.missing_sale_items_amount??0)>0?`Diferencia de detalle pendiente: ${money(Number(a.evidence.historical_review.missing_sale_items_amount))}.`:null}</p>}{a.evidence.stock_review&&<p className="visit-review-warning">Salidas antiguas pendientes de revisión. Este cierre no concilió inventario.</p>}
        <details><summary>Responsable y registro conservado</summary><p>Responsable: {a.closed_by}</p><p>Registro: {a.id}</p></details>
      </article>)}</section>}
    </>}
  </details></section>;
}
export function VisitReviewsPage(){const [params]=useSearchParams();return <main className="page"><p className="section-kicker">Operación comercial</p><h1>Revisión de visitas antiguas</h1>
  <VisitReviewPanel sellerId={params.get('sellerId')||undefined} visitId={params.get('visitId')||undefined} expanded/></main>;}
