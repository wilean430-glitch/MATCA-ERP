import { useEffect, useState } from 'react';
import { ProspectorDayMap } from '@/features/prospector/ProspectorDayMap';
import type { RouteStoreStop } from '@/domain/routes/types';
declare global { interface Window { itineraryReview: { role: string; kind: string; route: string; seller: string; operator: string; day: string } } }
export function ItineraryReview() {
  const cfg = window.itineraryReview;
  const [stops, setStops] = useState<RouteStoreStop[]>([]), [notice, setNotice] = useState('');
  async function load() { const result = await fetch('/qa/data', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-MATCA-LOCAL-REVIEW': '1' }, body: JSON.stringify(cfg) }); const data = await result.json(); setStops(data.stops); }
  useEffect(() => { void load(); }, []);
  async function fault(value: string) { await fetch('/qa/fault', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-MATCA-LOCAL-REVIEW': '1' }, body: JSON.stringify({ value }) }); setNotice(value === 'none' ? 'Conexión de ejemplo restablecida.' : 'El siguiente guardado perderá su respuesta.'); }
  return <><header style={{background:'#202c35',color:'white',padding:'18px 24px'}}><strong style={{color:'#7de3bc'}}>MATCA</strong><div>ERP Operativo</div></header><main style={{maxWidth:820,margin:'20px auto',padding:'0 16px'}}>
    <div style={{padding:16,borderRadius:14,background:'#e9f7f1',color:'#175d50'}}>REVISIÓN LOCAL · Datos de ejemplo · Calles simuladas · Sin conexión a Supabase.</div>
    <h2>{cfg.role === 'seller' ? 'Cicero' : 'Otro prospectista'} · {cfg.kind === 'combined' ? 'Rutas combinadas' : 'Ruta normal'}</h2>
    <nav style={{display:'flex',gap:16,flexWrap:'wrap',marginBottom:18}}><a href='/?kind=normal&qa_role=seller'>Ruta normal</a><a href='/?kind=combined&qa_role=seller'>Combinación</a><a href='/?kind=combined&qa_role=seller2'>Otro prospectista</a></nav>
    <details style={{padding:12,border:'1px solid #d4e2de',borderRadius:12,marginBottom:16}}><summary>Probar una conexión interrumpida</summary><p>Solo afecta a los datos de ejemplo de esta pantalla.</p><button onClick={() => void fault('unknown')}>Perder respuesta al guardar</button>{' '}<button onClick={() => void fault('none')}>Restablecer conexión</button><p role='status'>{notice}</p></details>
    {stops.length > 0 ? <ProspectorDayMap stops={stops} routeId={cfg.route} sellerId={cfg.seller} operatorId={cfg.operator} workDate={cfg.day} started visits={[]} onConfirmed={setStops} onRefresh={() => void load()}/> : <p>Cargando recorrido de ejemplo…</p>}
  </main></>;
}
