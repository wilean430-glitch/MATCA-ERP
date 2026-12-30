import { visitIsFinished } from '@/features/seller/visit/visitLifecycle';
import { offlineDb } from '@/lib/offline/db';
import { getSyncIdentity, assertSyncIdentity } from '@/lib/offline/syncIdentity';
import { canonicalCommercialRows, isInJourneyPeriod, type JourneyPeriod } from '@/domain/seller-operation/journeyPeriod';

export async function assertJourneyVisitsReady(journey: JourneyPeriod | null, operatorId: string | null) {
  if (!journey || !operatorId) return;
  const identity = getSyncIdentity();
  const rows = canonicalCommercialRows(await offlineDb.visits.where('seller_id').equals(journey.seller_id).toArray());
  const visit = rows.find(v => !v.sync_unavailable_at && !v.administrative_closed_at && !['anulado','anulada','anulado_por_admin'].includes(String(v.status).toLowerCase()) && v.operator_id === operatorId
    && isInJourneyPeriod(String(v.arrival_at ?? v.created_at ?? ''), journey)
    && (!['cerrada', 'completada'].includes(String(v.status)) || v.domain_state !== 'FINALIZADA'));
  if (!visit) { assertSyncIdentity(identity); return; }
  const store = visit.store_id ? await offlineDb.stores.get(String(visit.store_id)) : null;
  assertSyncIdentity(identity);
  const uuid = (s: unknown) => typeof s === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(s);
  const visitId = String(visit.remote_id ?? visit.id ?? visit.local_id ?? '');
  if (visitIsFinished(visit) || visit.departure_at) {
    throw new Error('El cierre de '+(store?.name ?? 'la tienda')+' está incompleto. Revisa Sincronización y pide a Administración revisar el cierre. No repitas el cobro.');
  }
  const params = 'resumeVisit='+visitId
    +(uuid(visit.route_id)?'&routeId='+visit.route_id:'')
    +(uuid(journey.id)?'&resumeJourney='+journey.id:'');
  throw Object.assign(new Error('Primero termina la visita de ' + (store?.name ?? 'la tienda pendiente') + '. Después podrás cerrar la jornada. Tus ventas y cambios siguen guardados.'), {
    code: 'JOURNEY_OPEN_VISIT',
    resumeUrl: uuid(visit.store_id) && uuid(visitId) ? '/visit/' + visit.store_id + '?' + params : null,
  });
}
