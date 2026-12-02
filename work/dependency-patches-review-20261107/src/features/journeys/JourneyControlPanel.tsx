import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Clock3, LockKeyhole, Route, ShieldCheck } from 'lucide-react';
import { businessDateKey, type JourneyPeriod } from '@/domain/seller-operation/journeyPeriod';
import { journeyCommand, readJourneyControl, startAuthorizedJourney, type JourneyControl } from './journeyControlApi';
import './journey-lifecycle.css';

export function JourneyControlPanel({sellerId,operatorId,journey,onChanged,onStart,onFinish}: {
 sellerId:string;operatorId?:string|null;journey?:JourneyPeriod|null;onChanged?:()=>void;onStart?:()=>Promise<boolean|void>;onFinish?:()=>Promise<boolean|void>;
}) {
 const [snapshot,setSnapshot]=useState<JourneyControl|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [dialog,setDialog]=useState<'request'|'start'|'annul'|null>(null),[reason,setReason]=useState('');
 const [routeId,setRouteId]=useState(''),[note,setNote]=useState(''),[message,setMessage]=useState('');
 const changed=useRef(onChanged);changed.current=onChanged;
 const currentSeller=useRef(sellerId);currentSeller.current=sellerId;
 const refresh=useCallback(async()=>{try{const next=await readJourneyControl(sellerId);if(currentSeller.current!==sellerId)return;
  setSnapshot(next);setError('');if(next.cacheChanged)changed.current?.();
 }catch(e){if(currentSeller.current===sellerId)setError(e instanceof Error?e.message:'No se pudieron consultar jornadas.');}},[sellerId]);
 useEffect(()=>{setSnapshot(null);setError('');setDialog(null);setRouteId('');setNote('');setMessage('');void refresh();
 const visible=()=>{if(document.visibilityState==='visible')void refresh();};
 window.addEventListener('focus',visible);window.addEventListener('online',visible);document.addEventListener('visibilitychange',visible);
 const timer=window.setInterval(visible,30000);
 return()=>{window.removeEventListener('focus',visible);window.removeEventListener('online',visible);document.removeEventListener('visibilitychange',visible);window.clearInterval(timer);};},[refresh]);
 async function perform(action:()=>Promise<unknown>,success:string){if(busy)return;setBusy(true);setError('');try{const result=await action();if(currentSeller.current!==sellerId)return;if(result===false){setMessage('No se realizaron cambios.');return;}setDialog(null);setMessage(success);await refresh();changed.current?.();}catch(e){setError(e instanceof Error?e.message:'No se confirmó la operación. Actualiza antes de reintentar.');await refresh();}finally{setBusy(false);}}
 const today=snapshot?.today??businessDateKey();
 const closedToday=journey?.status==='completed'&&businessDateKey(journey.started_at)===today;
 const active=journey?.status==='active';
 const request=snapshot?.requests.find(r=>r.work_date===today&&['pending','approved'].includes(r.status));
 const rejected=snapshot?.requests.find(r=>r.work_date===today&&r.status==='rejected');
 const manager=Boolean(snapshot?.manager), live=snapshot?.journeys.find(j=>!j.deleted_at&&j.status==='active');
 const eligibleRoutes=snapshot?.routes.filter(r=>r.operator_id===(request?.operator_id??operatorId))??[];
 const title=active?(journey?.additional_request_id?'Jornada adicional en curso':'Jornada en curso'):closedToday?'Jornada finalizada':'Comienza un nuevo día';
 return <section className="journey-control-live journey-review" aria-label="Control de jornada">
  <div className="journey-person"><span>{manager?<ShieldCheck size={20}/>:active?<Clock3 size={20}/>:<CheckCircle2 size={20}/>}</span><div><strong>{manager?'Autorización de jornadas':title}</strong><small>{manager?'Solo recorridos asignados de hoy':closedToday?'Tu resumen se conserva. No se abre otra jornada automáticamente.':active?(journey?.route_id?'Recorrido vinculado a esta jornada':'Sin ruta seleccionada; no se reutiliza la ruta anterior.'):'La jornada anterior permanece en el historial.'}</small></div></div>
  {error&&<div role="alert" className="journey-empty-warning">{error} <button type="button" className="journey-text-button" disabled={busy} onClick={()=>void refresh()}>Actualizar jornadas</button></div>}
  {manager ? <>
   {request?.status==='pending'?<div className="journey-approval-form"><div className="journey-request-state"><ShieldCheck size={20}/><div><strong>Solicitud de jornada adicional</strong><p>{request.reason}</p></div></div>
    <label>Recorrido autorizado · solo pendientes de hoy<select value={routeId} onChange={e=>setRouteId(e.target.value)}><option value="">Selecciona una ruta</option>{eligibleRoutes.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
    {!eligibleRoutes.length&&<p>Sin rutas asignadas para hoy. Revisa la asignación antes de autorizar.</p>}
    <label>Indicaciones o motivo de rechazo<textarea maxLength={240} value={note} onChange={e=>setNote(e.target.value)}/></label>
    <div className="journey-card-actions"><button type="button" className="journey-primary" disabled={busy||!routeId} onClick={()=>void perform(()=>journeyCommand('approve',{request_id:request.id,route_id:routeId,note}),'Jornada adicional autorizada. El prospectista debe confirmar su inicio.')}>Autorizar jornada adicional</button><button type="button" className="journey-secondary" disabled={busy||note.trim().length<3} onClick={()=>void perform(()=>journeyCommand('reject',{request_id:request.id,note}),'Solicitud no autorizada; el prospectista verá el motivo.')}>No autorizar</button></div></div>
    :<p className="journey-card-intro">{request?.status==='approved'?'Hay una jornada adicional autorizada, pendiente de inicio.':'Sin solicitudes pendientes de hoy.'}</p>}
   {live&&!live.route_id&&<div className="journey-empty-warning"><strong>Jornada activa sin ruta seleccionada</strong><p>Se verificará que no tenga visitas, ventas, cobros, cambios ni movimientos antes de permitir anularla.</p><button type="button" className="journey-secondary" disabled={busy} onClick={()=>{setReason('');setDialog('annul');}}>Revisar y anular inicio vacío</button></div>}
  </> : <>
   {active&&journey?.route_id&&<div className="journey-route-box"><Route size={18}/><strong>{snapshot?.routes.find(r=>r.id===journey.route_id)?.name??'Ruta vinculada a la jornada en curso'}</strong></div>}
   {active&&!journey?.route_id&&<div className="journey-empty-warning"><Route size={17}/> Sin ruta seleccionada. Solicita a Administración que revise este inicio.</div>}
   {closedToday&&<p className="journey-card-intro"><LockKeyhole size={14}/> Jornada cerrada. Consulta el resumen de arriba; sus ventas, cobros y cambios permanecen guardados.</p>}
   {request?.status==='pending'&&<div className="journey-request-state"><Clock3 size={20}/><div><strong>Solicitud pendiente de autorización</strong><p>Puedes consultar tu jornada terminada mientras se revisa.</p></div></div>}
   {request?.status==='approved'&&<div className="journey-request-state approved"><ShieldCheck size={20}/><div><strong>Jornada adicional autorizada</strong><p>{snapshot?.routes.find(r=>r.id===request.route_id)?.name??'Recorrido asignado'} · solo pendientes de hoy</p></div></div>}
   {!request&&rejected&&<div className="journey-empty-warning"><strong>Solicitud no autorizada</strong><p>{rejected.review_note}</p></div>}
   <div className="journey-card-actions">
    {active&&onFinish&&<button type="button" disabled={busy} className="journey-secondary" onClick={()=>void perform(onFinish,'Jornada finalizada. Se conserva el resumen.')}>Terminar jornada</button>}
    {!active&&!closedToday&&onStart&&<button type="button" disabled={busy} className="journey-primary" onClick={()=>void perform(onStart,'Jornada iniciada.')}>Iniciar jornada</button>}
    {closedToday&&!request&&<button type="button" disabled={busy||!snapshot||!operatorId} className="journey-secondary" onClick={()=>{setReason('');setDialog('request');}}>Solicitar jornada adicional</button>}
    {closedToday&&request?.status==='approved'&&<button type="button" disabled={busy} className="journey-primary" onClick={()=>setDialog('start')}>Iniciar jornada adicional autorizada</button>}
   </div>
  </>}
  {snapshot?.journeys.some(j=>j.deleted_at)&&<details className="journey-annulled-history"><summary>Inicios anulados · historial conservado</summary>{snapshot.journeys.filter(j=>j.deleted_at).slice(0,5).map(j=><p key={j.id}>Inicio anulado · {businessDateKey(j.started_at)} · {j.void_reason}</p>)}</details>}
  {message&&<p role="status" className="journey-feedback">{message}</p>}
  {dialog&&<div className="journey-modal-backdrop"><section role="dialog" aria-modal="true" aria-label={dialog==='start'?'Confirmar jornada adicional':dialog==='annul'?'Anular jornada vacía':'Solicitar jornada adicional'} className="journey-modal">
   <h2>{dialog==='start'?'Iniciar otra jornada autorizada':dialog==='annul'?'Anular únicamente el inicio vacío':'¿Necesitas volver a trabajar hoy?'}</h2>
   <p>{dialog==='start'?'El nuevo resumen comenzará en cero. La jornada terminada y sus movimientos permanecerán intactos. Solo atenderás las paradas pendientes del recorrido autorizado.':dialog==='annul'?'El servidor comprobará que no existe actividad. La anulación conserva el registro y su motivo.':'No se reabre la jornada terminada. Administración o un supervisor del operador debe autorizar el recorrido.'}</p>
   {dialog!=='start'&&<label>Motivo<textarea autoFocus maxLength={240} value={reason} onChange={e=>setReason(e.target.value)}/></label>}
   <div className="journey-card-actions"><button type="button" className="journey-primary" disabled={busy||(dialog!=='start'&&reason.trim().length<3)} onClick={()=>void perform(()=>dialog==='start'&&request?startAuthorizedJourney(request.id):dialog==='annul'&&live?journeyCommand('annul',{journey_id:live.id,reason}):journeyCommand('request',{operator_id:operatorId,reason}),dialog==='start'?'Jornada adicional iniciada.':dialog==='annul'?'Inicio vacío anulado con registro de auditoría.':'Solicitud enviada para autorización.')}>{busy?'Confirmando…':dialog==='start'?'Confirmar inicio adicional':dialog==='annul'?'Anular inicio vacío':'Enviar solicitud'}</button><button type="button" disabled={busy} className="journey-secondary" onClick={()=>setDialog(null)}>Volver</button></div>
  </section></div>}
 </section>;
}
