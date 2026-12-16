import { getUnifiedSyncStats } from '@/lib/offline/unifiedSyncStats';
import { getIsUnifiedSyncRunning } from '@/lib/offline/syncCoordinator';
import { useRef, useState } from 'react';
import { ROUTE_VISIT_DAYS } from '@/domain/routes/fixedRoutePlanning';
import { supabase } from '@/lib/supabase/client';

type Route = { is_active:boolean|null; id:string; name:string; visit_day?:string|null; owner_operator_id?:string|null; max_stores?:number|null };
type Stop = { route_id:string; store_id:string; stores:{name:string}|null };

export function PermanentRoutes({routes, stops, reload, operator, archived=[]}:{
  operator?:{id?:string;name?:string|null}|null; archived?:Route[]; routes: Route[]; stops: Stop[]; reload:()=>Promise<void>;
}) {
  const [ids,setIds] = useState<string[]>([]);
  const [selected,setSelected] = useState<string[]>([]);
  const [mode,setMode] = useState<'merge'|'move'|null>(null);
  const [day,setDay] = useState('');
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState('');
  const available = routes.filter(r=>typeof r.is_active==='boolean' && r.owner_operator_id);
  const [target,source] = ids.map(id=>available.find(r=>r.id===id));
  const reactivate = target?.is_active===false;
  const invalid = source?.is_active===false || (reactivate && mode==='move') || ids.some(id=>!available.some(r=>r.id===id))
    || Boolean(source && target && source.owner_operator_id!==target.owner_operator_id);
  const merge = mode==='merge';
  const incoming = stops.filter(s=>s.route_id===source?.id);
  const before = stops.filter(s=>s.route_id===target?.id).map(s=>s.store_id);
  const from = incoming.map(s=>s.store_id);
  const moved = merge ? from : selected;
  const total = before.length + moved.length;
  const [review,setReview]=useState<{key:string;token:string;request:string;blockers:string[];trials:number;assignments:number;weekly:number;fortnightly:number;firstWeek:number;transfers:number;otherSeller:number}|null>(null);
  const running=useRef(false);
  const plan={version:1,source:source?.id,target:target?.id,move:moved,day,merge,reactivate,
    from,before,oldTarget:target?.visit_day??null,oldSource:source?.visit_day??null};
  const key=JSON.stringify(plan);
  const checked=review?.key===key?review:null;
  const problem = new Set([...from,...before]).size!==from.length+before.length
    ? 'Hay tiendas repetidas. Revisa las rutas.'
    : target?.max_stores && total>target.max_stores ? 'La ruta admite '+target.max_stores+' tiendas. Amplía su capacidad primero.' : '';
  function choose(next:string[]) {
    setReview(null); setIds(next); setSelected([]); setMode(null); setDay(''); setNotice('');
  }
  async function save(){
    if(invalid || !source || !target || !mode || running.current || !moved.length || !day) return;
    const confirm=checked && !checked.blockers.length && !problem ? checked : null;
    running.current=true;
    setBusy(true); setNotice('');
    const controller=new AbortController();
    let timer:number|undefined;
    try {
      if(!navigator.onLine){setNotice('Conéctate a internet y sincroniza antes de continuar.');return;}
      const timeout=new Promise<never>((_,reject)=>{
        timer=window.setTimeout(()=>{controller.abort();reject(new Error('timeout'));},20000);
      });
      const queue=await Promise.race([getUnifiedSyncStats(),timeout]);
      if(queue.pending || queue.errors || getIsUnifiedSyncRunning()){
        setNotice('Termina de sincronizar en Sync y vuelve a revisar.');setReview(null);return;
      }
      const {data,error}=await Promise.race([supabase.rpc('review_fixed_routes',{
        p_plan:plan,p_token:confirm?.token??null,p_request:confirm?.request??null
      }).abortSignal(controller.signal),timeout]);
      if(error){
        if(!error.code) throw error;
        setReview(null);
        setNotice(error.code==='P0001'?error.message:error.code==='PGRST202'?'Falta actualizar el servidor. Aún no puedes guardar.':
          'Revisa tus permisos y actualiza las rutas antes de volver a intentar.');
        return;
      }
      if(!data || !Array.isArray(data.blockers) || !data.token) throw new Error('response');
      if(!data.saved){
        setReview({...data,key,request:crypto.randomUUID()});
        return;
      }
      choose([]);
      const message='Cambio guardado. '+target.name+' queda con '+data.total+' tiendas y se conservaron los seguimientos.';
      setNotice(message);
      try {await Promise.race([reload(),timeout]);} catch {setNotice(message+' Actualiza la pantalla para ver la lista.');}
    } catch {
      setNotice(confirm?'No llegó la respuesta. Reintenta con la misma selección para comprobar el resultado sin duplicarlo.':'No se pudo revisar. Verifica tu conexión y vuelve a intentar.');
    } finally {window.clearTimeout(timer); running.current=false; setBusy(false);}
  }
  return <details style={{background:'white',padding:16,borderRadius:14,marginBottom:16}}>
    <summary style={{cursor:'pointer',fontWeight:700}}>Unir rutas o mover tiendas · Permanente</summary>
    <fieldset disabled={busy} style={{display:'grid',gap:10,border:0,minWidth:0,padding:0}}>
      <p>Marca primero la ruta que se conserva y después la que entrega tiendas.</p>
      {reactivate && <small>El destino se reactivará solo si confirmas la unión completa.</small>}
      {archived.length>0 && <details><summary>Archivadas · solo consulta</summary>
        {archived.map(r=><p key={r.id}>{r.name} · {r.visit_day} · Archivada · Solo historial · {operator && operator.id===r.owner_operator_id?operator.name:r.owner_operator_id?.slice(0,8)}</p>)}</details>}
      <div style={{maxHeight:240,overflowY:'auto'}}>
        {available.map(r=><label key={r.id} style={{display:'block',padding:8}}>
          <input type="checkbox" checked={ids.includes(r.id)}
            disabled={!ids.includes(r.id) && (ids.length===2 || (ids.length>0 && !r.is_active) || Boolean(target && target.owner_operator_id!==r.owner_operator_id))}
            onChange={e=>choose(e.target.checked?[...ids,r.id]:ids.filter(id=>id!==r.id))}/>
          {' '}{r.name} · {r.visit_day} · {stops.filter(s=>s.route_id===r.id).length} tiendas · {operator && operator.id===r.owner_operator_id?operator.name:r.owner_operator_id?.slice(0,8)} {r.is_active?' · Activa':''} {!r.is_active?' · Inactiva (solo destino)':''} {target && target.owner_operator_id!==r.owner_operator_id?' · Otro operador':''} {r===target?' · Destino':r===source?' · Origen':''}
        </label>)}
      </div>
      {routes.filter(r=>!available.includes(r)).map(r=><small key={r.id}>
        {r.name} · {!r.owner_operator_id?'Sin operador':'Estado sin confirmar'}
      </small>)}
      {invalid && <p role="alert">Cambió la disponibilidad de las rutas. Cancela la selección y elige de nuevo.</p>}
      {!invalid && source && target && <>
        <strong>De {source.name} a {target.name}</strong>
        {!reactivate && <button type="button" className="route-button" onClick={()=>choose([...ids].reverse())}>Invertir origen y destino</button>}
        <button type="button" className="route-button" onClick={()=>{setMode('merge');setDay('');setNotice('');}}>Unir rutas</button>
        {!reactivate && <button type="button" className="route-button" onClick={()=>{setMode('move');setDay(target.visit_day??'');setNotice('');}}>Mover tiendas</button>}
        {!from.length && <p>La ruta de origen no tiene tiendas.</p>}
        {mode && merge && <label>¿Qué día queda la ruta grande?
          <select value={day} onChange={e=>setDay(e.target.value)} style={{display:'block',width:'100%',padding:12}}>
            <option value="">Elige un día</option>
            {ROUTE_VISIT_DAYS.map(d=><option key={d}>{d}</option>)}
          </select>
        </label>}
        {mode && !merge && incoming.map(s=><label key={s.store_id}>
          <input type="checkbox" checked={selected.includes(s.store_id)} onChange={e=>setSelected(e.target.checked?[...selected,s.store_id]:selected.filter(id=>id!==s.store_id))}/>
          {' '}{s.stores?.name??s.store_id}
        </label>)}
        {mode && !day && !merge && <p>Selecciona una ruta de destino con día asignado.</p>}
        {mode && day && moved.length>0 && <>
          <section style={{padding:14,background:"#f0f9f7",borderRadius:12,display:"grid",gap:8}}><strong>Resumen permanente · {day}</strong>
          {reactivate && <strong>{target.name} está inactiva y se reactivará al confirmar.</strong>}
          <div>{target.name} conserva su responsable y tendrá {before.length} + {moved.length} = {total} tiendas.</div>
          <div>{merge?'Se archivará '+source.name+' con su historial.':source.name+' seguirá activa con '+(from.length-moved.length)+' tiendas.'}</div>
          {problem && <div role="alert">{problem}</div>}
          <small>Confirma que los vendedores hayan sincronizado. El servidor no puede ver lo que siga sin conexión.</small>
          {checked && <>
            <div>{checked.weekly} semanales y {checked.fortnightly} quincenales. De las quincenales, {checked.firstWeek} corresponden a la primera fecha y las demás conservan su calendario.</div>
            <div>{checked.transfers} seguimientos pasan de {source.name} a {target.name}.</div>
            <div>{checked.trials} seguimientos afectados conservan su responsable, primera venta y avances. No se agregan como paradas fijas.</div>
            {checked.otherSeller>0 && <strong>{checked.otherSeller} seguimientos tienen un responsable distinto al del destino. Asígnale el recorrido al prospectista correspondiente para que los vea.</strong>}
            <div>Asignaciones desde hoy que se desactivarán: {checked.assignments}.</div>
            {checked.blockers.length>0 && <ul role="alert">{checked.blockers.map((item,i)=><li key={i}>{item}</li>)}</ul>}
          </>}
          <button type="button" className="route-button route-button-primary" onClick={save}>
            {!checked || checked.blockers.length || problem ? busy?'Revisando…':'Revisar cambio'
              : busy ? merge?'Uniendo…':'Moviendo…' : reactivate?'Reactivar destino y unir rutas':'Confirmar cambio permanente'}
          </button></section>
        </>}
      </>}
      {ids.length>0 && <button type="button" className="route-button" onClick={()=>choose([])}>Cancelar</button>}
    </fieldset>
    {notice && <p role="status">{notice}</p>}
  </details>;
}
