import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from './compiled-browser-fixture.mjs';
export const stage=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
export const artifacts=path.join(stage,'scripts/historical-review-artifacts');
const main=`import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';import {BrowserRouter} from 'react-router-dom';
import {HistoricalLiquidationReceipt} from '@/features/liquidations/HistoricalLiquidationReceipt';
import packet from './scripts/cicero-historical-review.json';
import '@/styles/globals.css';import '@/styles/mobile-workspace.css';
import './scripts/historical-review.css';
const date=s=>new Intl.DateTimeFormat('es-MX',{timeZone:'America/Mexico_City',day:'2-digit',month:'short'}).format(new Date(s));
function App(){const[after,setAfter]=useState(false),[selected,setSelected]=useState(packet.rows[0].id);const row=packet.rows.find(r=>r.id===selected);
 const receipt={closureId:row.id,sellerId:packet.sellerId,operatorId:packet.operatorId,recordedBy:'',recordedAt:'2026-11-30T18:00:00Z',attestation:packet.attestation,batchId:packet.batchId,contract:'historical-reconciliation-v1'};
 return <><header className="hr-brand"><span>MATCA</span><strong>ERP Operativo</strong></header><main className="hr-main">
 <p className="hr-preview">Vista previa local · Datos reales consultados el 30 de noviembre · Sin aplicar</p>
 <p className="section-kicker">ADMINISTRACIÓN / LIQUIDACIONES</p><h1>Entregas históricas de Cicero</h1>
 <p>Ya recibiste y revisaste estas entregas. Falta dejar la constancia en la app.</p>
 <div className="hr-controls" role="group" aria-label="Comparar estados"><button aria-pressed={!after} onClick={()=>setAfter(false)}>Como está ahora</button><button aria-pressed={after} onClick={()=>setAfter(true)}>Ver cómo quedaría</button></div>
 <div className="hr-summary" aria-live="polite"><strong>{after?'13 entregas en Historial · conciliadas':'13 liquidaciones pendientes'}</strong><span>{after?'Sin repetir cobros ni devoluciones':'La entrega física ya fue confirmada por Administración'}</span></div>
 <div className="hr-layout"><section className="hr-list" aria-label="Los 13 cierres incluidos">{packet.rows.map(r=><button key={r.id} aria-pressed={selected===r.id} onClick={()=>setSelected(r.id)}><span>{date(r.started_at)} — {date(r.closed_at)}</span><strong>{r.route_name}</strong><small>{after?'Conciliada · histórica':'Pendiente en la app'}</small></button>)}</section>
 <div aria-live="polite">{after?<HistoricalLiquidationReceipt receipt={receipt} routeName={row.route_name} sellerName="Cicero" finishedAt={row.closed_at} totalSold={Number(row.total_sold)} totalCollected={Number(row.total_collected)} preview/>:<section className="hr-before"><p className="section-kicker">ESTADO ACTUAL</p><h2>{row.route_name}</h2><strong>Pendiente de liquidación en la app</strong><p>Su entrega ya fue confirmada por ti. El cierre normal sigue bloqueado por los registros antiguos.</p><p>Elige «Ver cómo quedaría» para revisar la constancia propuesta.</p></section>}</div></div>
 <section className="hr-excluded"><h2>Se revisan por separado</h2><p>Roble, del 18 al 23 de noviembre: jornada terminada sin liquidación creada ($1,316 de ventas registradas).</p><p>Jornada abierta desde el 25 de noviembre: conserva una venta y cobro de $112.</p><p>Las 3 liquidaciones ya confirmadas se conservan. No se modifica el saldo actual del vehículo.</p></section>
 <footer>Esta vista no aplica cambios. La fecha de la constancia se guardaría al aprobar la regularización; no se inventa la fecha de cada entrega física.</footer></main></>;
}createRoot(document.getElementById('root')).render(<BrowserRouter><App/></BrowserRouter>);`;
export async function startHistoricalReview(port=0){
 process.chdir(stage);
 const server=await createServer({cacheDir:artifacts,resolve:{alias:{'@':path.join(stage,'src')}},plugins:[{name:'historical-review-only',enforce:'pre',transform(code,id){
  const f=id.replaceAll('\\','/').split('?')[0];
  if(f.endsWith('/src/main.tsx'))return main.replaceAll("'./scripts/","'../scripts/");
  if(f.endsWith('/lib/supabase/client.ts'))return `throw Error('Servicios reales deshabilitados en la revisión');`;
  return null;
 }}]});
 await new Promise((resolve,reject)=>{server.httpServer.once('error',reject);server.httpServer.listen(port,'127.0.0.1',resolve);});return server;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const server=await startHistoricalReview(4442);console.log('Revisión local: http://127.0.0.1:4442/revision/liquidaciones-historicas');
 process.on('SIGINT',()=>{server.httpServer.closeAllConnections();void server.close();});
}
