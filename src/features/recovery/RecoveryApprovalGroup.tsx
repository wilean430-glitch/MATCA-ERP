import { useRef, useState } from 'react';
import { businessDateKey } from '@/domain/seller-operation/journeyPeriod';
import { getSyncIdentity, assertSyncIdentity } from '@/lib/offline/syncIdentity';
import { reviewRecovery } from './recoveryApi';
import { recoveryReasons, validCalendarDate, type RecoveryRequest, type RecoverySnapshot } from './recoveryModel';
import { recoveryRouteChoice } from './recoveryGroups';
import { RecoveryDateChoice } from './RecoveryDateChoice';

export function RecoveryApprovalGroup({ requests, snapshot, onSaved, onMessage, children }: {
  requests: RecoveryRequest[]; snapshot: RecoverySnapshot; onSaved: () => void; onMessage: (message: string) => void; children: React.ReactNode;
}) {
  const first = requests[0];
  const [date, setDate] = useState(first.proposed_date < businessDateKey() ? businessDateKey() : first.proposed_date);
  const [route, setRoute] = useState(''), [changing, setChanging] = useState(false), [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const { options, chosen, existing } = recoveryRouteChoice(snapshot, first, date, route);
  const authorize = async () => {
    if (lock.current || !chosen || !validCalendarDate(date)) return;
    lock.current = true; setBusy(true); const identity = getSyncIdentity(); let confirmed = 0; const failures: string[] = [];
    for (const request of requests) {
      try { assertSyncIdentity(identity); await reviewRecovery(request, 'approved', date, chosen, ''); confirmed++; }
      catch (e) { failures.push(`${request.store?.name ?? 'Tienda'}: ${(e as {message?: string}).message ?? 'No se autorizó'}`);
        if ((e as {code?: string}).code === 'SYNC_SESSION_CHANGED') break; }
    }
    onMessage(`${confirmed} ${confirmed === 1 ? 'visita autorizada' : 'visitas autorizadas'}.${failures.length ? ' ' + failures.join(' · ') : ''}`);
    lock.current = false; setBusy(false); onSaved();
  };
  return <article className="recovery-approval-group">
    <div className="recovery-row-heading"><div><h3>{first.seller_name ?? 'Prospectista'}</h3><p>{requests.length} {requests.length === 1 ? 'visita para' : 'visitas para'} {new Date(date+'T12:00:00Z').toLocaleDateString('es-MX', {weekday:'long', day:'numeric', month:'short',timeZone:'America/Mexico_City'})}</p></div><span className="recovery-badge">Por autorizar</span></div>
    <ul className="recovery-compact-stores">{requests.map(r => <li key={r.id}><span className={`recovery-store-dot ${r.prospect_id ? 'prospect' : ''}`}/><div><strong>{r.store?.name ?? 'Tienda'}</strong><small>{r.prospect_id ? 'Prospecto' : 'Tienda'} · {recoveryReasons[r.reason]}</small></div></li>)}</ul>
    {changing && <RecoveryDateChoice date={date} onChange={value => {setDate(value);setRoute('');}} disabled={busy}/>}
    {options.length === 1 || existing && chosen ? <p className="recovery-route-hint">Se agrega a {options.find(r=>r.id===chosen)?.name}.</p> : options.length > 1 ? <label className="recovery-route-pick">Hay varias rutas ese día<select aria-label="Ruta para las visitas" disabled={busy} value={chosen} onChange={e=>setRoute(e.target.value)}><option value="">Elige una ruta</option>{options.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label> : <p role="status" className="recovery-warning">No hay ruta asignada ese día. Cambia la fecha o revisa sus asignaciones.</p>}
    <div className="recovery-actions"><button type="button" className="recovery-primary" disabled={busy || !chosen || !validCalendarDate(date)} onClick={()=>void authorize()}>{busy ? 'Autorizando…' : requests.length===1?'Autorizar visita':`Autorizar ${requests.length} visitas`}</button><button type="button" className="recovery-secondary" disabled={busy} onClick={()=>setChanging(!changing)}>Cambiar fecha</button></div>
    <details><summary>Ver detalle</summary>{children}</details>
  </article>;
}
