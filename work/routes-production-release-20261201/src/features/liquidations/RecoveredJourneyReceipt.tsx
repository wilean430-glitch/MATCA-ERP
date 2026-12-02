import {CheckCircle2,FileCheck2,ArrowLeft} from 'lucide-react';
import {Link} from 'react-router-dom';
import type {RecoveredJourney} from '@/domain/routes/recoveredJourney';
import './historical-liquidations.css';
const date=(s:string|null)=>s?new Intl.DateTimeFormat('es-MX',{timeZone:'America/Mexico_City',day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(s)):'No documentada';
const money=(n:number)=>n.toLocaleString('es-MX',{style:'currency',currency:'MXN'});
export function RecoveredJourneyReceipt({recovery:r,preview=false}:{recovery:RecoveredJourney;preview?:boolean}){
 return <section className="historical-receipt" aria-label="Resumen de jornada recuperada">
  {!preview&&<Link to="/liquidaciones" className="historical-back"><ArrowLeft size={18}/>Volver a Liquidaciones</Link>}
  <p className="section-kicker">LIQUIDACIONES · HISTORIAL</p><h2>{r.routeName}</h2><p>{r.sellerName} · Inicio: {date(r.startedAt)}</p>
  <div className="historical-status"><CheckCircle2 size={24}/><div><strong>{preview?'Así quedaría: jornada recuperada y conciliada':'Jornada recuperada y conciliada'}</strong><span>Entrega anterior confirmada por Administración</span></div></div>
  <div className="historical-facts"><div><span>Ventas registradas</span><strong>{money(r.totalSold)}</strong></div><div><span>Cobros registrados</span><strong>{money(r.totalCollected)}</strong></div></div>
  <p>{r.completedVisits} {r.completedVisits===1?'visita finalizada':'visitas finalizadas'} · {r.piecesSold} piezas vendidas. Los cobros y las salidas originales se conservan.</p>
  <section className="historical-note"><FileCheck2 size={20}/><div><h3>Qué se recupera</h3>
   <p>{r.administrativeFinish?'La visita ya terminó; faltaba cerrar la jornada en la app.':'La jornada ya figuraba terminada. Faltaba su resumen de liquidación.'}</p>
   {r.archivedEmptyVisitId&&<p>Las palmeras: se conserva la visita original con venta. El otro inicio vacío queda archivado como posible duplicado, con su evidencia. No se registra una visita “sin venta”.</p>}
   <p>{r.administrativeFinish?'Última actividad guardada: '+date(r.lastActivityAt):'Cierre original conservado: '+date(r.originalFinishedAt)}</p>
   {r.administrativeFinish&&<p>{preview?'Cierre administrativo: se fechará cuando se aplique la recuperación.':'Cierre administrativo: '+date(r.administrativeFinishedAt)} La hora real de término no quedó documentada.</p>}
  </div></section>
  <section className="historical-note"><FileCheck2 size={20}/><div><h3>Entrega ya revisada</h3><p>{r.attestation}</p><p>Conteo físico final: no documentado. No se supone que era cero.</p><p>No se registran cobros ni devoluciones nuevos; el inventario actual queda igual.</p></div></section>
  <details><summary>Ver evidencia y referencias</summary><p>Jornada: {r.journeyId}</p>{r.archivedEmptyVisitId&&<><p>Inicio vacío archivado: {r.archivedEmptyVisitId}</p><p>Visita original conservada: {r.retainedVisitId}</p></>}
  <p>{preview?'Constancia: pendiente de aplicar.':'Constancia registrada: '+date(r.recordedAt)}</p></details>
 </section>;
}
