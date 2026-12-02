import { offlineDb } from '@/lib/offline/db';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { withLocalReadDeadline } from '@/lib/offline/localReadDeadline';
import type { RouteStoreStop, RouteSummary, RouteVisit } from '@/domain/routes/types';
import { businessDateKey, canonicalCommercialRows } from '@/domain/seller-operation/journeyPeriod';
import { buildProspectorDayStops } from '@/features/prospector/prospectorDayPlan';
import { applyItinerary } from './itineraryModel';
import { readProspectorItinerary } from './itineraryRepository';
import { readRecoverySnapshot } from '@/features/recovery/recoveryApi';
import { applyRecoveryStops, withRecoveryVisitDates } from '@/features/recovery/recoveryModel';

export async function loadProspectorDayPlan(userId: string, route: RouteSummary, stops: RouteStoreStop[], routeVisits: RouteVisit[], date = new Date()) {
  const identity = getSyncIdentity();
  if (identity.userId !== userId) throw new Error('La sesión cambió. Actualiza la ruta.');
  const [prospects, stores, visits] = await withLocalReadDeadline(Promise.all([
    offlineDb.prospects.toArray(), offlineDb.stores.toArray(), offlineDb.visits.where('seller_id').equals(userId).toArray(),
  ]));
  assertSyncIdentity(identity);
  const recovery = await readRecoverySnapshot(false); assertSyncIdentity(identity);
  const annotated = withRecoveryVisitDates(visits, recovery?.requests ?? []);
  const dayStops = applyRecoveryStops(buildProspectorDayStops({ userId, route, stops, prospects, stores, visits: annotated, workDate: businessDateKey(date) }), recovery?.requests ?? [], route, userId, businessDateKey(date));
  const trialStores = new Set(dayStops.filter(stop => stop.stop_kind === 'prospect' || stop.recovery_id).map(stop => stop.store_id));
  const merged = canonicalCommercialRows([...routeVisits as unknown as Record<string, unknown>[], ...visits.filter(visit => trialStores.has(String(visit.store_id)))]);
  const itinerary = await readProspectorItinerary(route.id, userId, businessDateKey(date), false);
  assertSyncIdentity(identity);
  return { stops: applyItinerary(dayStops, itinerary?.operator_id === route.owner_operator_id ? itinerary : null), visits: merged as unknown as RouteVisit[] };
}

export async function loadCachedProspectorDayPlan(userId: string, routeId: string, stops: RouteStoreStop[], visits: RouteVisit[], date = new Date()) {
  const identity = getSyncIdentity();
  const assignments = await withLocalReadDeadline(offlineDb.routeAssignments.where('user_id').equals(userId).toArray());
  assertSyncIdentity(identity);
  const assignment = assignments.find(a => a.route_id === routeId && a.is_active !== false && !a.sync_unavailable_at);
  const recovery = await readRecoverySnapshot(false); assertSyncIdentity(identity);
  const route = (assignment?.routes ?? recovery?.routes.find(r=>r.id===routeId&&r.seller_id===userId)) as RouteSummary | undefined;
  return route?.id === routeId ? loadProspectorDayPlan(userId, route, stops, visits, date) : { stops, visits };
}
