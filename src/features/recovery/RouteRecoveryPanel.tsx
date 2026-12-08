import type { RouteStoreStop, RouteVisit } from '@/domain/routes/types';
import { businessDateKey } from '@/domain/seller-operation/journeyPeriod';
import { RecoveryDateChoice } from './RecoveryDateChoice';
import { useEffect, useRef, useState } from 'react';
import { addCalendarDays } from '@/features/prospector/prospectTrial';
import { proposeRecovery } from './recoveryApi';
import { loadCachedProspectorDayPlan } from '@/features/prospector/loadProspectorDayStops';
import { offlineDb } from '@/lib/offline/db';
import { getSyncIdentity, assertSyncIdentity } from '@/lib/offline/syncIdentity';
import { withLocalReadDeadline } from '@/lib/offline/localReadDeadline';
import { recoveryReasons } from './recoveryModel';
import { nextRecoveryWorkday, validRecoveryWorkday } from './recoveryWorkday';
import { pendingRecoveryStops } from './recoveryPending';
import type { JourneyFinishControls } from '@/features/journeys/JourneyControlPanel';

export function RouteRecoveryPanel({ sellerId, operatorId, routeId, sourceDate, stops, visits, finish }: {
  sellerId: string; operatorId: string; routeId: string; sourceDate: string; stops: RouteStoreStop[]; visits: RouteVisit[];
  finish?: JourneyFinishControls;
}) {
  const firstDate = sourceDate > businessDateKey() ? sourceDate : businessDateKey();
  const [selected, setSelected] = useState<string[] | null>(finish ? null : []);
  const [date, setDate] = useState(finish ? nextRecoveryWorkday(firstDate) : addCalendarDays(firstDate, 1));
  const [message, setMessage] = useState(''), [sending, setSending] = useState(false);
  const [acknowledged, setAcknowledged] = useState<string[]>([]);
  const lock = useRef(false), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const pending = pendingRecoveryStops(stops, visits, sellerId, operatorId, sourceDate);
  const selectedIds = selected ?? pending.map(p => p.stop.store_id);
  const chosen = pending.filter(p => selectedIds.includes(p.stop.store_id));
  const unsent = chosen.filter(p => !acknowledged.includes(p.stop.store_id));
  const min = sourceDate >= businessDateKey() ? addCalendarDays(sourceDate, 1) : businessDateKey();
  const validDate = !finish || validRecoveryWorkday(date, min, addCalendarDays(businessDateKey(), 90));
  const busy = sending || Boolean(finish?.busy);

  async function sendBatch(closeAfter = false) {
    if (lock.current || finish?.busy) return;
    const identity = getSyncIdentity();
    if (unsent.length && !validDate) { setMessage('Elige un día de trabajo válido, dentro de los próximos 90 días.'); return; }
    if (unsent.length && !navigator.onLine) {
      setMessage('Sin conexión: las propuestas no se enviaron. Puedes cerrar dejando esas tiendas pendientes y revisarlas después.'); return;
    }
    lock.current = true; setSending(true); setMessage('');
    let sent = 0;
    const failures: string[] = [];
    try {
      for (const { stop, visit, reason } of unsent) {
        try {
          assertSyncIdentity(identity);
          await proposeRecovery({ seller_id: sellerId, operator_id: operatorId, store_id: stop.store_id, source_route_id: routeId,
            source_date: sourceDate, source_visit_id: visit?.id ?? null, reason, proposed_date: date, note: 'Propuesta agrupada de pendientes de jornada.' });
          assertSyncIdentity(identity); sent++;
          if (alive.current) setAcknowledged(ids => ids.includes(stop.store_id) ? ids : [...ids, stop.store_id]);
        } catch (error) {
          failures.push(`${stop.stores?.name ?? 'Tienda'}: ${(error as { message?: string }).message ?? 'No se envió'}`);
          if ((error as { code?: string }).code === 'SYNC_SESSION_CHANGED') break;
        }
      }
      assertSyncIdentity(identity);
      if (!alive.current) return;
      if (failures.length) { setMessage(`${sent} propuestas enviadas; faltan ${failures.length}. ${failures.join(' · ')} La jornada sigue abierta.`); return; }
      if (sent) setMessage(`${sent} propuestas enviadas. Administración o supervisión deben autorizarlas.`);
      if (closeAfter && finish) await finish.onConfirm();
    } catch (error) {
      if (alive.current) setMessage((error as { message?: string }).message ?? 'No se confirmó el cierre. La jornada y sus pendientes se conservan.');
    } finally { lock.current = false; if (alive.current) setSending(false); }
  }

  if (!pending.length && !finish) return null;
  return <section className="recovery-board recovery-field-picker">
    {pending.length > 0 && <>
      <h3>{finish ? `Te quedan ${pending.length} tiendas o prospectos pendientes` : '¿Qué tiendas dejamos para otro día?'}</h3>
      {finish && <p>¿Cuáles quieres proponer para otro día? No se marcarán como visitadas.</p>}
      <div className="recovery-pick-list">{pending.map(({ stop, reason }) => <label key={stop.store_id}>
        <input type="checkbox" disabled={busy || acknowledged.includes(stop.store_id)} aria-label={`Seleccionar ${stop.stores?.name ?? 'Tienda'}`}
          checked={selectedIds.includes(stop.store_id)} onChange={e => setSelected(e.target.checked ? [...selectedIds, stop.store_id] : selectedIds.filter(id => id !== stop.store_id))} />
        <span><strong>{stop.stores?.name ?? 'Tienda'}</strong><small>{stop.stop_kind === 'prospect' ? 'Prospecto' : 'Tienda'} · {acknowledged.includes(stop.store_id) ? 'Propuesta enviada' : recoveryReasons[reason]}</small></span>
      </label>)}</div>
      {chosen.length > 0 && <RecoveryDateChoice date={date} onChange={setDate} min={min} disabled={busy || acknowledged.length > 0} workingDaysOnly={Boolean(finish)} />}
      {finish && unsent.length > 0 && !validDate && <p role="alert">El domingo no se visita. Elige una fecha válida dentro de los próximos 90 días.</p>}
      {finish && <button type="button" className="recovery-secondary" disabled={busy || !unsent.length}
        onClick={() => { setSelected(acknowledged); setMessage('Las tiendas sin propuesta conservarán su estado pendiente.'); }}>
        {acknowledged.length ? 'Dejar las no enviadas pendientes' : 'Dejar pendientes sin fecha'}</button>}
      <small>Administración o supervisión confirmarán tu regreso.</small>
    </>}
    {message && <p role="status">{message}</p>}
    {finish ? <div className="journey-card-actions">
      <button type="button" className="journey-primary" disabled={busy || Boolean(unsent.length && !validDate)} onClick={() => void sendBatch(true)}>
        {busy ? sending ? 'Enviando y cerrando…' : 'Cerrando jornada…' : unsent.length ? 'Enviar propuestas y cerrar jornada' : 'Confirmar cierre de jornada'}
      </button>
      <button type="button" className="journey-secondary" disabled={busy} onClick={finish.onBack}>Volver y seguir visitando</button>
    </div> : <button className="recovery-primary" disabled={busy || !chosen.length || !date} type="button" onClick={() => void sendBatch()}>
      {busy ? 'Enviando…' : `Enviar propuesta${chosen.length ? ` · ${chosen.length} ${chosen.length === 1 ? 'tienda' : 'tiendas'}` : ''}`}
    </button>}
  </section>;
}

export function JourneyRecoveryPanel({ sellerId, operatorId, routeId, sourceDate, finish }: {
  sellerId: string; operatorId: string; routeId: string; sourceDate: string; finish?: JourneyFinishControls;
}) {
  const [plan, setPlan] = useState<{ stops: RouteStoreStop[]; visits: RouteVisit[] } | null>(null), [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let alive = true; setPlan(null); setError('');
    void (async () => {
      try {
        const identity = getSyncIdentity();
        const [stops, visits] = await withLocalReadDeadline(Promise.all([
          offlineDb.routeStops.where('route_id').equals(routeId).toArray(), offlineDb.visits.where('seller_id').equals(sellerId).toArray(),
        ]));
        assertSyncIdentity(identity);
        const value = await withLocalReadDeadline(loadCachedProspectorDayPlan(sellerId, routeId, stops as unknown as RouteStoreStop[],
          visits as unknown as RouteVisit[], new Date(sourceDate + 'T12:00:00-06:00')));
        assertSyncIdentity(identity);
        if (alive) setPlan(value);
      } catch { if (alive) setError('No se pudieron consultar los pendientes. Tu jornada y sus datos se conservan.'); }
    })();
    return () => { alive = false; };
  }, [sellerId, operatorId, routeId, sourceDate, retry]);
  if (plan) return <RouteRecoveryPanel key={`${sellerId}:${operatorId}:${routeId}:${sourceDate}`} sellerId={sellerId} operatorId={operatorId}
    routeId={routeId} sourceDate={sourceDate} stops={plan.stops} visits={plan.visits} finish={finish} />;
  return <div>
    <p role={error ? 'alert' : 'status'}>{error || 'Consultando pendientes de la jornada…'}</p>
    {finish && <div className="journey-card-actions">
      {error && <><button type="button" className="journey-secondary" onClick={() => setRetry(n => n + 1)}>Reintentar pendientes</button>
        <button type="button" className="journey-primary" disabled={finish.busy} onClick={() => void finish.onConfirm()}>Cerrar sin reprogramar ahora</button></>}
      <button type="button" className="journey-secondary" disabled={finish.busy} onClick={finish.onBack}>Volver y seguir visitando</button>
    </div>}
  </div>;
}
