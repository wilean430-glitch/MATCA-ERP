import { useState } from 'react';
import { ROUTE_VISIT_DAYS } from '@/domain/routes/fixedRoutePlanning';
import { supabase } from '@/lib/supabase/client';

type Route = { is_active:boolean|null; id:string; name:string; visit_day?:string|null; owner_operator_id?:string|null; max_stores?:number|null };
type Stop = { route_id:string; store_id:string; stores:{name:string}|null };

export function PermanentRoutes({routes, stops, reload}:{
  routes: Route[]; stops: Stop[]; reload:()=>Promise<void>;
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
  const problem = new Set([...from,...before]).size!==from.length+before.length
    ? 'Hay tiendas repetidas. Revisa las rutas.'
    : target?.max_stores && total>target.max_stores ? 'La ruta admite '+target.max_stores+' tiendas. Amplía su capacidad primero.' : '';
  function choose(next:string[]) {
    setIds(next); setSelected([]); setMode(null); setDay(''); setNotice('');
  }
  async function save(){
    if(invalid || !source || !target || !mode || busy || problem || !moved.length || !day) return;
    setBusy(true); setNotice('');
    try {
      const {data,error} = await supabase.rpc(reactivate ? 'reactivate_and_merge_fixed_stops' : 'transfer_fixed_stops',{
        p_from:source.id,p_to:target.id,p_move:moved,p_day:day,p_merge:merge,
        p_source:from,p_target:before,p_old_day:target.visit_day??null,p_source_day:source.visit_day??null,
      });
      if(error){
        if(error.message.includes('dos rutas activas')){
          choose([]);
          await reload();
          setNotice('Revisa si '+target.name+' y '+source.name+' siguen activas y si tienes permiso para ambas. Vuelve a seleccionarlas.');
          return;
        }
        setNotice(error.code==='P0001' ? error.message : 'No se pudo confirmar. Actualiza las rutas antes de volver a intentar.');
        return;
      }
      choose([]);
      setNotice(data===total ? 'Cambio guardado. '+target.name+' queda con '+total+' tiendas.' : 'Actualiza para comprobar el resultado.');
      await reload();
    } catch {
      setNotice('Revisa la conexión y actualiza las rutas para verificar el resultado antes de repetir.');
    } finally { setBusy(false); }
  }
  return <details style={{background:'white',padding:16,borderRadius:14,marginBottom:16}}>
    <summary style={{cursor:'pointer',fontWeight:700}}>Unir rutas o mover tiendas · Permanente</summary>
    <fieldset disabled={busy} style={{display:'grid',gap:10,border:0,minWidth:0,padding:0}}>
      <p>Marca primero la ruta que se conserva y después la que entrega tiendas.</p>
      <div style={{maxHeight:240,overflowY:'auto'}}>
        {available.map(r=><label key={r.id} style={{display:'block',padding:8}}>
          <input type="checkbox" checked={ids.includes(r.id)}
            disabled={!ids.includes(r.id) && (ids.length===2 || (ids.length>0 && !r.is_active) || Boolean(target && target.owner_operator_id!==r.owner_operator_id))}
            onChange={e=>choose(e.target.checked?[...ids,r.id]:ids.filter(id=>id!==r.id))}/>
          {' '}{r.name} · {r.visit_day} {!r.is_active?' · Inactiva (solo destino)':''} {target && target.owner_operator_id!==r.owner_operator_id?' · Otro operador':''} {r===target?' · Destino':r===source?' · Origen':''}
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
          <strong>Resumen permanente · {day}</strong>
          {reactivate && <strong>{target.name} está inactiva y se reactivará al confirmar.</strong>}
          <div>{target.name} conserva su responsable y tendrá {before.length} + {moved.length} = {total} tiendas.</div>
          <div>{merge?'Se archivará '+source.name+' con su historial.':source.name+' seguirá activa con '+(from.length-moved.length)+' tiendas.'}</div>
          {problem && <div role="alert">{problem}</div>}
          <button type="button" className="route-button route-button-primary" disabled={!!problem} onClick={save}>{busy?'Guardando…':reactivate?'Reactivar destino y unir rutas':'Confirmar cambio permanente'}</button>
        </>}
      </>}
      {ids.length>0 && <button type="button" className="route-button" onClick={()=>choose([])}>Cancelar</button>}
    </fieldset>
    {notice && <p role="status">{notice}</p>}
  </details>;
}
