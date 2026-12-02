import { CheckCircle2, ArrowLeft, FileCheck2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { HistoricalLiquidation } from './historicalLiquidations';
import './historical-liquidations.css';
const date=(s:string)=>new Intl.DateTimeFormat('es-MX',{timeZone:'America/Mexico_City',day:'2-digit',month:'short',year:'numeric'}).format(new Date(s));
const money=(n:number)=>n.toLocaleString('es-MX',{style:'currency',currency:'MXN'});
export function HistoricalLiquidationReceipt({receipt,routeName,finishedAt,totalSold,totalCollected,sellerName,preview=false}:{
 receipt:HistoricalLiquidation;routeName:string;finishedAt:string;sellerName:string;totalSold:number;totalCollected:number;preview?:boolean;
}){
 return <section className="historical-receipt" aria-label="Comprobante de conciliación histórica">
  {!preview&&<Link to="/liquidaciones" className="historical-back"><ArrowLeft size={18}/>Volver a Liquidaciones</Link>}
  <p className="section-kicker">LIQUIDACIONES · HISTORIAL</p>
  <h2>{routeName}</h2><p>Jornada terminada: {date(finishedAt)} · {sellerName}</p>
  <div className="historical-status"><CheckCircle2 size={24}/><div><strong>{preview?'Así quedaría: entrega histórica conciliada':'Entrega histórica conciliada'}</strong><span>Recibida y revisada por Administración</span></div></div>
  <div className="historical-facts"><div><span>Ventas registradas</span><strong>{money(totalSold)}</strong></div><div><span>Cobros registrados</span><strong>{money(totalCollected)}</strong></div></div>
  <p>Estos importes conservan la operación original. No son nuevos cobros ni una deuda pendiente.</p>
  <section className="historical-note"><FileCheck2 size={20}/><div><h3>Constancia de Administración</h3><p>{receipt.attestation}</p><p>{preview?'Fecha de registro: se guardará al aplicar la regularización.':`Constancia registrada: ${date(receipt.recordedAt)}`}</p><p>Fecha exacta de entrega física: no documentada.</p></div></section>
  <details><summary>Identificación del comprobante</summary><p>Cierre: {receipt.closureId}</p><p>Lote: {receipt.batchId}</p>{!preview&&<p>Registrado por: {receipt.recordedBy}</p>}</details>
 </section>;
}
