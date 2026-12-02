import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from './compiled-browser-fixture.mjs';
export const stage=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
export const artifacts=path.join(stage,'scripts/two-journeys-review-artifacts');
const main=`import React,{useState,useEffect} from 'react';import {createRoot} from 'react-dom/client';import {BrowserRouter} from 'react-router-dom';
import {RecoveredJourneyReceipt} from '@/features/liquidations/RecoveredJourneyReceipt';
import {JourneyControlPanel} from '@/features/journeys/JourneyControlPanel';
import packet from '../scripts/cicero-two-journeys-review.json';
import '@/styles/globals.css';import '@/styles/mobile-workspace.css';import '../scripts/historical-review.css';import '../scripts/two-journeys-review.css';
const money=n=>n.toLocaleString('es-MX',{style:'currency',currency:'MXN'});
function App(){const[index,setIndex]=useState(0),[after,setAfter]=useState(false),row=packet.rows[index];
const recovery={...row,routeName:row.administrativeFinish?'Jornada sin ruta fija':row.routeName,contract:'journey-historical-recovery-v1',recordedAt:null,recordedBy:null,administrativeFinishedAt:null,attestation:packet.attestation,batchId:packet.batchId};
window.recoveryDemo=after?recovery:null;
useEffect(()=>{window.dispatchEvent(new Event('offline-data-refreshed'));},[after,index]);
return <><header className="hr-brand"><span>MATCA</span><strong>ERP Operativo</strong></header><main className="hr-main tr-main">
<p className="hr-preview">Revisión local · Datos reales consultados · No aplicado ni publicado</p>
<p className="section-kicker">ADMINISTRACIÓN / LIQUIDACIONES</p><h1>Recuperar las dos jornadas</h1><p>Completar el historial de entregas que ya recibiste, conservando los recibos originales.</p>
<nav className="hr-controls" aria-label="Elegir jornada"><button aria-pressed={index===0} onClick={()=>setIndex(0)}>Roble · 18–23 nov</button><button aria-pressed={index===1} onClick={()=>setIndex(1)}>La Conchita · 25 nov</button></nav>
<div className="hr-controls" role="group" aria-label="Comparar estados"><button aria-pressed={!after} onClick={()=>setAfter(false)}>Como está ahora</button><button aria-pressed={after} onClick={()=>setAfter(true)}>Ver cómo quedaría</button></div>
<div aria-live="polite">{after?<RecoveredJourneyReceipt recovery={recovery} preview/>:<section className="hr-before"><p className="section-kicker">ESTADO ACTUAL</p><h2>{row.administrativeFinish?'Tendejón La Conchita':row.routeName}</h2><strong>{row.administrativeFinish?'Visita finalizada · jornada abierta':'Jornada terminada · sin resumen de liquidación'}</strong>
<div className="historical-facts"><div><span>Ventas guardadas</span><strong>{money(row.totalSold)}</strong></div><div><span>Cobros guardados</span><strong>{money(row.totalCollected)}</strong></div></div>
<p>{row.piecesSold} piezas vendidas y descontadas.</p><p>{row.administrativeFinish?'La venta y el cobro ya existen. Falta documentar el cierre de la jornada.':'8 visitas finalizadas y un inicio vacío todavía abierto en Las palmeras. La venta real de esa tienda está guardada y cobrada.'}</p></section>}</div>
<section className="tr-worker" aria-label="Mi día de Cicero"><h2>{after?'Así quedaría en Mi día de Cicero':'Ahora en Mi día de Cicero'}</h2><JourneyControlPanel sellerId={row.sellerId} operatorId={row.operatorId} journey={{id:row.journeyId,seller_id:row.sellerId,operator_id:row.operatorId,status:after?'completed':row.status,started_at:row.startedAt,finished_at:row.originalFinishedAt}}/></section>
<section className="hr-excluded"><h2>Qué quedaría igual</h2><p>Ventas, cobros, cambios, bodega e inventario del vehículo.</p><p>Las 13 constancias históricas y las 3 liquidaciones confirmadas anteriormente.</p><p>La visita original de Las palmeras y la fecha de cierre original de Roble.</p></section>
<footer>Esta pantalla solo compara. No tiene un botón para aplicar cambios. La fecha del cierre administrativo se guardaría únicamente al autorizar la aplicación.</footer></main></>;
}createRoot(document.getElementById('root')).render(<BrowserRouter><App/></BrowserRouter>);`;
export async function startTwoJourneyReview(port=0){
process.chdir(stage);const server=await createServer({cacheDir:artifacts,resolve:{alias:{'@':path.join(stage,'src')}},plugins:[{name:'two-journeys-review',enforce:'pre',transform(code,id){
const f=id.replaceAll('\\','/').split('?')[0];if(f.endsWith('/src/main.tsx'))return main;
if(f.endsWith('/features/liquidations/recoveredJourneys.ts'))return `export const readRecoveredJourneys=async()=>window.recoveryDemo?[window.recoveryDemo]:[];`;
if(f.endsWith('/lib/offline/db.ts'))return `export const offlineDb={routeClosures:{toArray:async()=>[]},routeReceptions:{toArray:async()=>[]}};`;
if(f.endsWith('/features/journeys/journeyControlApi.ts'))return `export const readJourneyControl=async()=>({today:'2026-11-30',manager:false,requests:[],journeys:[],routes:[]});export const journeyCommand=async()=>{throw Error('Solo revisión local');};export const startAuthorizedJourney=journeyCommand;`;
if(f.endsWith('/lib/supabase/client.ts'))return `throw Error('Servicios reales deshabilitados en esta vista');`;return null;
}}]});
await new Promise((resolve,reject)=>{server.httpServer.once('error',reject);server.httpServer.listen(port,'127.0.0.1',resolve);});return server;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
const server=await startTwoJourneyReview(4450);console.log('Revisión local: http://127.0.0.1:4450/revision/recuperar-jornadas');
process.on('SIGINT',()=>{server.httpServer.closeAllConnections();void server.close();});}
