import type { RouteStoreStop, RouteVisit } from '@/domain/routes/types';
import { businessDateKey } from '@/domain/seller-operation/journeyPeriod';
import { RecoveryDateChoice } from './RecoveryDateChoice';
import { useEffect, useRef, useState } from 'react';
import { addCalendarDays } from '@/features/prospector/prospectTrial';
import { proposeRecovery } from './recoveryApi';
import { loadCachedProspectorDayPlan } from '@/features/prospector/loadProspectorDayStops';
import { offlineDb } from '@/lib/offline/db';
import { getSyncIdentity, assertSyncIdentity } from '@/lib/offline/syncIdentity';
import { withLocalReadDeadline } from '@/lib/offline/localReadDeadline';
import { recoveryReasons } from './recoveryModel';
export function RouteRecoveryPanel({ sellerId, operatorId, routeId, sourceDate, stops, visits }: {
  sellerId:string; operatorId:string; routeId:string; sourceDate:string; stops:RouteStoreStop[]; visits:RouteVisit[];
}) {
  const [selected,setSelected]=useState<string[]>([]),[date,setDate]=useState(addCalendarDays(sourceDate>businessDateKey()?sourceDate:businessDateKey(),1));
  const [message,setMessage]=useState(''),[busy,setBusy]=useState(false);const lock=useRef(false);
  const pending=stops.flatMap(stop=>{
    const v=visits.filter(v=>!v.deleted_at&&v.seller_id===sellerId&&v.store_id===stop.store_id
      &&businessDateKey(v.arrival_at??v.created_at)===sourceDate).sort((a,b)=>String(b.arrival_at??b.created_at).localeCompare(String(a.arrival_at??a.created_at)))[0];
    const outcome=String((v as unknown as Record<string,unknown>)?.final_outcome);
    const failed=v&&v.departure_at&&['TIENDA_CERRADA','TENDERO_AUSENTE','NO_ESTABA_TENDERO'].includes(outcome);
    const untouched=v?.status==='pendiente'&&!v.arrival_at;
    return !v||untouched||failed?[{stop,visit:untouched?undefined:v,reason:failed?(outcome==='TIENDA_CERRADA'?'temporarily_closed' as const:'shopkeeper_absent' as const):'not_reached' as const}]:[];
  });
  async function sendBatch(){
    if(lock.current)return;const identity=getSyncIdentity();lock.current=true;setBusy(true);let sent=0;const failures:string[]=[];
    for(const {stop,visit,reason} of pending.filter(p=>selected.includes(p.stop.store_id))){
      try{assertSyncIdentity(identity);await proposeRecovery({seller_id:sellerId,operator_id:operatorId,store_id:stop.store_id,source_route_id:routeId,source_date:sourceDate,source_visit_id:visit?.id??null,reason,proposed_date:date,note:'Propuesta agrupada de pendientes de jornada.'});sent++;}
      catch(e){failures.push(`${stop.stores?.name??'Tienda'}: ${(e as {message?:string}).message??'No se envió'}`);if((e as {code?:string}).code==='SYNC_SESSION_CHANGED')break;}
    }
    setMessage(`${sent} propuestas confirmadas.${failures.length?' '+failures.join(' · '):' Administración o supervisión deben autorizarlas.'}`);setBusy(false);lock.current=false;
  }
  if(!pending.length)return null;
  const count=selected.filter(id=>pending.some(p=>p.stop.store_id===id)).length;
  return <section className="recovery-board recovery-field-picker"><h3>¿Qué tiendas dejamos para otro día?</h3>
    <div className="recovery-pick-list">{pending.map(({stop,reason})=><label key={stop.store_id}>
      <input type="checkbox" disabled={busy} aria-label={`Seleccionar ${stop.stores?.name??'Tienda'}`} checked={selected.includes(stop.store_id)} onChange={e=>setSelected(ids=>e.target.checked?[...ids,stop.store_id]:ids.filter(id=>id!==stop.store_id))}/>
      <span><strong>{stop.stores?.name??'Tienda'}</strong><small>{stop.stop_kind==='prospect'?'Prospecto':'Tienda'} · {recoveryReasons[reason]}</small></span>
    </label>)}</div>
    <div className="recovery-form"><RecoveryDateChoice date={date} onChange={setDate} disabled={busy} min={sourceDate>=businessDateKey()?addCalendarDays(sourceDate,1):businessDateKey()}/>
      <button className="recovery-primary" disabled={busy||!count||!date} type="button" onClick={()=>void sendBatch()}>{busy?'Enviando…':`Enviar propuesta${count?` · ${count} ${count===1?'tienda':'tiendas'}`:''}`}</button></div>
    {message?<p role="status">{message}</p>:<small>Administración o supervisión confirmarán tu regreso.</small>}
  </section>;
}

export function JourneyRecoveryPanel({sellerId,operatorId,routeId,sourceDate}:{sellerId:string;operatorId:string;routeId:string;sourceDate:string}){
  const [plan,setPlan]=useState<{stops:RouteStoreStop[];visits:RouteVisit[]}|null>(null),[error,setError]=useState('');
  useEffect(()=>{let alive=true;setPlan(null);setError('');void(async()=>{try{
    const [stops,visits]=await withLocalReadDeadline(Promise.all([offlineDb.routeStops.where('route_id').equals(routeId).toArray(),offlineDb.visits.where('seller_id').equals(sellerId).toArray()]));
    const value=await loadCachedProspectorDayPlan(sellerId,routeId,stops as unknown as RouteStoreStop[],visits as unknown as RouteVisit[],new Date(sourceDate+'T12:00:00-06:00'));
    if(alive)setPlan(value);
  }catch{if(alive)setError('No se pudieron consultar los pendientes. Puedes revisarlos en Ruta antes de terminar.');}})();return()=>{alive=false;};},[sellerId,operatorId,routeId,sourceDate]);
  return error?<p role="alert">{error}</p>:plan?<RouteRecoveryPanel key={`${routeId}:${sourceDate}`} sellerId={sellerId} operatorId={operatorId} routeId={routeId} sourceDate={sourceDate} stops={plan.stops} visits={plan.visits}/>:<p role="status">Consultando pendientes de la jornada…</p>;
}
