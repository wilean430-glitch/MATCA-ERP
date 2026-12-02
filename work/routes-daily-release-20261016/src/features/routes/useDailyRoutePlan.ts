import { useEffect, useRef, useState } from 'react';
import { businessDateKey } from '@/domain/seller-operation/journeyPeriod';
import { getCurrentPosition } from '@/lib/gps/location';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { readDailyRouteOrder, saveDailyRouteOrder } from './dailyRouteOrders';
import { proposeNearbyOrder, type DailyRouteOrder } from './dailyRouteOrderModel';
import type { RouteMapStop } from './routeMapModel';

type Draft={stops:RouteMapStop[];origin:[number,number];revision:number;source:string;date:string};
export function useDailyRoutePlan(routeId:string,sellerId:string,operatorId:string,viewerId:string,stops:RouteMapStop[]) {
  const [date,setDate]=useState(businessDateKey);
  const [order,setOrder]=useState<DailyRouteOrder|null>(null);
  const [draft,setDraft]=useState<Draft|null>(null);
  const [busy,setBusy]=useState<'locating'|'saving'|null>(null);
  const [message,setMessage]=useState('');
  const epoch=useRef(0),locked=useRef(false);
  const source=JSON.stringify([viewerId,routeId,sellerId,operatorId,date,stops]);
  const current=useRef(source);current.current=source;
  useEffect(()=>{
    epoch.current++;setOrder(null);setDraft(null);setMessage('');setBusy(null);locked.current=false;
    let mounted=true;
    const refresh=async()=>{
      if(locked.current || !viewerId) return;
      const token=++epoch.current;
      try {const result=await readDailyRouteOrder(routeId,sellerId,date);
        if(mounted && token===epoch.current) setOrder(result?.operator_id===operatorId?result:null);
      } catch(error) {if(mounted && token===epoch.current) setMessage(error instanceof Error?error.message:'No fue posible actualizar el orden.');}
    };
    const update=()=>{const today=businessDateKey();if(today!==date){setDate(today);return;}void refresh();};
    void refresh();
    const timer=window.setInterval(update,60000);
    window.addEventListener('offline-data-refreshed',update);window.addEventListener('online',update);window.addEventListener('focus',update);
    return ()=>{mounted=false;epoch.current++;window.clearInterval(timer);window.removeEventListener('offline-data-refreshed',update);window.removeEventListener('online',update);window.removeEventListener('focus',update);};
  },[source,routeId,sellerId,operatorId,viewerId,date]);

  const cancel=()=>{if(busy==='saving')return;epoch.current++;locked.current=false;setBusy(null);setDraft(null);setMessage('');};
  const propose=async()=>{
    if(locked.current)return;
    if(!viewerId || !sellerId){setMessage('Asigna un responsable fijo antes de ordenar.');return;}
    if(!navigator.geolocation){setMessage('Este equipo no tiene ubicacion GPS disponible.');return;}
    const identity=getSyncIdentity(),token=++epoch.current,signature=current.current;
    locked.current=true;setBusy('locating');setMessage('');
    try {
      const position=await getCurrentPosition();assertSyncIdentity(identity);
      if(token!==epoch.current || signature!==current.current)return;
      if(date!==businessDateKey())throw new Error('Cambio el dia. Solicita una ubicacion nueva.');
      if(position.accuracy!=null && (!Number.isFinite(position.accuracy)||position.accuracy>200))throw new Error('La precision GPS es insuficiente. Intenta de nuevo al aire libre.');
      const origin:[number,number]=[position.latitude,position.longitude];
      setDraft({stops:proposeNearbyOrder(stops,origin),origin,revision:order?.revision??0,source:signature,date});
    } catch(error) {
      if(token===epoch.current) {
        const code=(error as {code?:number})?.code;
        setMessage(code===1?'Permiso de ubicacion denegado. La ruta no cambio.':code===3?'El GPS tardo demasiado. La ruta no cambio.':error instanceof Error?error.message:'No fue posible obtener la ubicacion. La ruta no cambio.');
      }
    } finally {if(token===epoch.current){locked.current=false;setBusy(null);}}
  };
  const confirm=async(reset=false)=>{
    if(locked.current)return;
    if(!reset && (!draft || draft.source!==current.current || draft.date!==businessDateKey())) {setMessage('La propuesta cambio o vencio. Calcula otra antes de confirmar.');return;}
    const token=++epoch.current,signature=current.current;
    locked.current=true;setBusy('saving');setMessage('');
    try {
      const result=await saveDailyRouteOrder({routeId,sellerId,operatorId,date,
        ids:reset?stops.map(stop=>stop.id):draft!.stops.map(stop=>stop.id),enabled:!reset,
        revision:reset?order?.revision??0:draft!.revision});
      if(token===epoch.current && signature===current.current){setOrder(result);setDraft(null);setMessage(reset?'Orden fijo restablecido para hoy.':'Orden de hoy confirmado en servidor.');}
    } catch(error){if(token===epoch.current)setMessage(error instanceof Error?error.message:'No se confirmo el orden. La ruta fija no cambio.');}
    finally{if(token===epoch.current){locked.current=false;setBusy(null);}}
  };
  const active=order?.enabled && order.work_date===date && order.stop_ids.length===stops.length
    && stops.every(stop=>order.stop_ids.includes(stop.id));
  const rank=active?new Map(order.stop_ids.map((id,index)=>[id,index])):null;
  const applied=rank?[...stops].sort((a,b)=>rank.get(a.id)!-rank.get(b.id)!).map((stop,index)=>({...stop,number:index+1})):stops;
  return {stops:draft?.source===source?draft.stops:applied,origin:draft?.source===source?draft.origin:null,
    date,busy,message,preview:Boolean(draft),active:Boolean(active),propose,cancel,confirm,
    disabled:!sellerId || !viewerId || !stops.some(stop=>stop.position)};
}
