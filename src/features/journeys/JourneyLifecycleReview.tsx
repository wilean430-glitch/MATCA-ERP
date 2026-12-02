import { useState } from 'react';
import { CheckCircle2, Clock3, LockKeyhole, Route, Send, ShieldCheck, Sun, Undo2 } from 'lucide-react';
import './journey-lifecycle.css';

type Phase = 'closed' | 'ready' | 'unassigned' | 'active';
type RequestState = 'none' | 'pending' | 'approved' | 'rejected';
const routes = ['Pendientes de Roble · 3 tiendas', 'Pendientes de Mulsay · 2 tiendas', 'Ruta extraordinaria · 4 tiendas'];
const money = (value: number) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(value);

// Review-only simulation: no API, real identifiers, storage writes or journey mutations.
// Kept outside the operational router until the workflow is approved.
export function JourneyLifecycleReview() {
  const [view, setView] = useState<'field' | 'admin'>('field');
  const [phase, setPhase] = useState<Phase>('closed');
  const [request, setRequest] = useState<RequestState>('none');
  const [scenario, setScenario] = useState('closed');
  const [requestOpen, setRequestOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [reviewNote, setReviewNote] = useState('');
  const [selectedRoute, setSelectedRoute] = useState(routes[0]);
  const [assignedRoute, setAssignedRoute] = useState('');
  const [audit, setAudit] = useState<string[]>([]);
  const [feedback, setFeedback] = useState('');
  const [additional, setAdditional] = useState(false);

  function changeScenario(next: string) {
    setScenario(next); setPhase(next === 'next' ? 'ready' : next === 'empty' ? 'unassigned' : 'closed');
    setRequest('none'); setReason(''); setReviewNote(''); setAssignedRoute('');
    setAudit([]); setFeedback(''); setAdditional(false); setRequestOpen(false); setConfirmOpen(false);
  }
  function submitRequest() {
    if (!reason.trim() || request === 'pending') return;
    setRequest('pending'); setRequestOpen(false);
    setAudit(rows => [...rows, 'Cicero solicitó una jornada adicional. Motivo: ' + reason.trim()]);
    setFeedback('Solicitud enviada. Tu jornada terminada y sus resultados se conservan.');
  }
  function approve() {
    if (request !== 'pending' || !selectedRoute) return;
    setAssignedRoute(selectedRoute); setRequest('approved');
    setAudit(rows => [...rows, 'Administración autorizó una jornada adicional: ' + selectedRoute + '.']);
    setFeedback('Autorización lista. Cicero podrá iniciar únicamente el recorrido indicado.');
  }
  function start() {
    if (phase === 'closed' && (request !== 'approved' || !assignedRoute)) return;
    if (phase !== 'ready' && phase !== 'closed') return;
    setAdditional(phase === 'closed'); setPhase('active'); setConfirmOpen(false);
    setAudit(rows => [...rows, phase === 'closed' ? 'Cicero inició la jornada adicional autorizada.' : 'Cicero inició la jornada del nuevo día.']);
    setFeedback('Jornada iniciada. Los movimientos de la jornada anterior permanecen en su resumen.');
  }
  const isNext = scenario === 'next';
  const hasNewActivity = phase === 'active';
  const title = phase === 'closed' ? 'Jornada finalizada' : phase === 'ready' ? 'Todo listo para hoy' : phase === 'unassigned' ? 'Jornada sin ruta seleccionada' : additional ? 'Jornada adicional en curso' : 'Jornada en curso';
  const activeRoute = phase === 'active' ? (additional ? assignedRoute : 'Ruta Jueves · Centro') : '';

  return <div className="journey-review">
    <header className="journey-review-heading"><p className="section-kicker">JORNADAS · POR REVISAR</p><h1>Un cierre claro. Un nuevo inicio con control.</h1><p>Prueba qué verá Cicero al terminar y qué verá Administración si necesita volver a trabajar ese mismo día.</p></header>
    <div className="journey-demo-controls">
      <div role="group" aria-label="Vista de revisión"><button type="button" aria-pressed={view === 'field'} onClick={() => setView('field')}>Prospectista</button><button type="button" aria-pressed={view === 'admin'} onClick={() => setView('admin')}>Administración / supervisor</button></div>
      <label>Situación de ejemplo<select value={scenario} onChange={event => changeScenario(event.target.value)}><option value="closed">Terminó la jornada de hoy</option><option value="next">Ya es el día siguiente</option><option value="empty">Abrió otra jornada por accidente</option></select></label>
    </div>
    <div className="journey-review-grid">
      <section className="journey-phone" aria-label={view === 'field' ? 'Vista del prospectista' : 'Vista de administración'}>
        <div className="journey-person"><span>C</span><div><strong>Cicero</strong><small>Prospectista · MATCA</small></div><span className="journey-example-tag">Ejemplo</span></div>
        {view === 'field' ? <>
          <div className={'journey-status-icon ' + (phase === 'unassigned' ? 'is-warning' : '')}>{phase === 'closed' ? <CheckCircle2 size={27}/> : phase === 'unassigned' ? <Route size={27}/> : <Sun size={27}/>}</div>
          <p className="journey-eyebrow">{isNext ? 'JUEVES 5 DE NOVIEMBRE' : 'MIÉRCOLES 4 DE NOVIEMBRE'}</p><h2>{title}</h2>
          <p className="journey-card-intro">{phase === 'closed' ? 'Buen trabajo. El resumen de tu jornada permanece disponible; no se reinicia al cerrar.' : phase === 'unassigned' ? 'Esta jornada está vacía. No se mostrará la ruta anterior como si fuera una ruta activa.' : phase === 'ready' ? 'Comienza con la ruta asignada para este nuevo día.' : 'Este resumen corresponde únicamente a la jornada que acabas de iniciar.'}</p>
          {phase === 'closed' && <div className="journey-summary"><div><span>Vendido en la jornada</span><strong>{money(1625)}</strong></div><div className="journey-summary-grid"><div><span>Ventas registradas</span><b>9</b></div><div><span>Hora de cierre</span><b>10:33 p. m.</b></div></div><p><LockKeyhole size={14}/> Historial conservado · jornada cerrada</p></div>}
          {phase === 'unassigned' && <div className="journey-empty-warning"><strong>Sin ruta seleccionada</strong><p>0 ventas · 0 cobros · 0 visitas. Administración puede revisar y anular este inicio accidental.</p></div>}
          {phase === 'ready' && <div className="journey-route-box"><Route size={20}/><div><small>Ruta asignada para hoy</small><strong>Ruta Jueves · Centro</strong></div></div>}
          {hasNewActivity && <><div className="journey-route-box"><Route size={20}/><div><small>{additional ? 'Recorrido autorizado' : 'Ruta de hoy'}</small><strong>{activeRoute}</strong></div></div><div className="journey-summary"><div><span>Vendido en esta jornada</span><strong>{money(0)}</strong></div><p>0 ventas nuevas · los resultados anteriores se conservan</p></div></>}
          {request === 'pending' && phase === 'closed' && <div className="journey-request-state"><Clock3 size={20}/><div><strong>Solicitud pendiente de autorización</strong><p>Puedes consultar tu resumen mientras Administración o un supervisor revisa tu solicitud.</p></div></div>}
          {request === 'approved' && phase === 'closed' && <div className="journey-request-state approved"><ShieldCheck size={20}/><div><strong>Jornada adicional autorizada</strong><p>{assignedRoute}</p><small>Solo por este día. No vuelve a abrir la jornada terminada.</small></div></div>}
          {request === 'rejected' && <div className="journey-empty-warning"><strong>Solicitud no autorizada</strong><p>{reviewNote}</p></div>}
          <div className="journey-card-actions">
            {phase === 'closed' && <button className="journey-primary" type="button" onClick={() => document.getElementById('journey-saved-summary')?.scrollIntoView({ behavior: 'smooth' })}>Ver resumen de la jornada</button>}
            {phase === 'ready' && <button className="journey-primary" type="button" onClick={start}>Iniciar jornada</button>}
            {request === 'approved' && phase === 'closed' && <button className="journey-primary" type="button" onClick={() => setConfirmOpen(true)}>Iniciar jornada adicional autorizada</button>}
            {phase === 'closed' && ['none','rejected'].includes(request) && <button className="journey-secondary" type="button" onClick={() => setRequestOpen(true)}>Solicitar jornada adicional</button>}
            {hasNewActivity && <button className="journey-secondary" type="button" onClick={() => setFeedback('En la app, este acceso abrirá las visitas pendientes del recorrido indicado.')}>Ver recorrido asignado</button>}
          </div>
        </> : <>
          <p className="journey-eyebrow">CONTROL DE JORNADAS</p><h2>{phase === 'unassigned' ? 'Revisar inicio accidental' : 'Jornadas adicionales'}</h2>
          <p className="journey-card-intro">Autoriza un recorrido concreto. La jornada terminada, las ventas y los cobros anteriores se conservan por separado.</p>
          {phase === 'unassigned' ? <><div className="journey-empty-warning"><strong>Cicero · sin actividad registrada</strong><p>Inicio accidental de ejemplo, sin ruta vinculada. No contiene ventas, cobros ni visitas.</p></div><button className="journey-secondary" type="button" onClick={() => {setPhase('closed');setAudit(rows=>[...rows,'Administración anuló el inicio accidental vacío. Motivo: inicio por error. La jornada original permanece cerrada.']);setFeedback('Inicio accidental anulado en el ejemplo. Se conserva el resumen de la jornada realizada.');}}>Anular jornada vacía</button></> : request === 'pending' ? <div className="journey-approval-form"><div className="journey-request-state"><Send size={20}/><div><strong>Cicero solicita volver a trabajar hoy</strong><p>{reason}</p></div></div><label>Recorrido que podrá atender<select value={selectedRoute} onChange={event=>setSelectedRoute(event.target.value)}>{routes.map(route=><option key={route}>{route}</option>)}</select></label><label>Comentario / motivo si no autorizas<textarea value={reviewNote} onChange={event=>setReviewNote(event.target.value)} placeholder="Indicaciones para el prospectista" maxLength={240}/></label><div className="journey-card-actions"><button className="journey-primary" type="button" onClick={approve}>Autorizar jornada adicional</button><button className="journey-secondary" disabled={!reviewNote.trim()} type="button" onClick={()=>{setRequest('rejected');setAudit(rows=>[...rows,'Administración no autorizó la solicitud. Motivo: '+reviewNote.trim()]);setFeedback('La solicitud no fue autorizada. Cicero verá el motivo.');}}>No autorizar</button></div></div> : <div className="journey-request-state"><ShieldCheck size={20}/><div><strong>{request === 'approved' ? 'Autorización registrada' : 'Sin solicitudes pendientes'}</strong><p>{request === 'approved' ? assignedRoute : 'En la vista Prospectista puedes enviar una solicitud de ejemplo.'}</p></div></div>}
        </>}
        {feedback && <p className="journey-feedback" role="status">{feedback}</p>}
      </section>
      <aside className="journey-context">
        <section id="journey-saved-summary"><p className="journey-eyebrow">RESUMEN CONSERVADO</p><h2>Miércoles 4 de noviembre</h2><p>Roble + Mulsay · ejemplo</p><div className="journey-context-total"><strong>{money(1625)}</strong><span>9 ventas registradas</span></div><span className="journey-closed-badge"><CheckCircle2 size={15}/> Finalizada · 10:33 p. m.</span><p className="journey-context-note">Este resumen permanece igual aunque se solicite o inicie otra jornada.</p></section>
        <section><p className="journey-eyebrow">ASÍ FUNCIONA</p><ol><li>Cerrar conserva la jornada y su resumen.</li><li>Volver a trabajar el mismo día requiere autorización.</li><li>La autorización indica qué recorrido podrá atender.</li><li>Al día siguiente, el inicio normal vuelve a estar disponible.</li></ol></section>
        <section><p className="journey-eyebrow">REGISTRO DEL EJEMPLO</p>{audit.length ? <ol aria-label="Historial de la demostración">{audit.map((entry,index)=><li key={index}>{entry}</li>)}</ol> : <p>Las acciones que pruebes aparecerán aquí.</p>}<button className="journey-text-button" type="button" onClick={()=>changeScenario(scenario)}><Undo2 size={15}/> Reiniciar ejemplo</button></section>
      </aside>
    </div>
    {(requestOpen || confirmOpen) && <div className="journey-modal-backdrop"><section className="journey-modal" role="dialog" aria-modal="true" aria-label={requestOpen ? 'Solicitar jornada adicional' : 'Confirmar jornada adicional'}>
      <h2>{requestOpen ? '¿Necesitas volver a trabajar hoy?' : 'Iniciar otra jornada autorizada'}</h2><p>{requestOpen ? 'No se reabrirá tu jornada terminada. Administración o un supervisor debe autorizar un nuevo recorrido.' : 'Se abrirá un resumen nuevo en cero para el recorrido autorizado. Las 9 ventas anteriores se conservarán.'}</p>
      {requestOpen ? <label>Motivo<textarea autoFocus value={reason} maxLength={240} onChange={event=>setReason(event.target.value)} placeholder="Ejemplo: atender las tiendas que quedaron pendientes"/></label> : <div className="journey-route-box"><Route size={20}/><strong>{assignedRoute}</strong></div>}
      <div className="journey-card-actions"><button className="journey-primary" type="button" disabled={requestOpen && !reason.trim()} onClick={requestOpen ? submitRequest : start}>{requestOpen ? 'Enviar solicitud' : 'Confirmar inicio adicional'}</button><button className="journey-secondary" type="button" onClick={()=>{setRequestOpen(false);setConfirmOpen(false);}}>Volver</button></div>
    </section></div>}
  </div>;
}
