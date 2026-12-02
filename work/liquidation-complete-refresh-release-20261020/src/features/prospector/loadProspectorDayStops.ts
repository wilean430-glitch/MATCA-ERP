import { offlineDb } from '@/lib/offline/db';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { withLocalReadDeadline } from '@/lib/offline/localReadDeadline';
import type { RouteStoreStop, RouteSummary, RouteVisit } from '@/domain/routes/types';
import { businessDateKey, canonicalCommercialRows } from '@/domain/seller-operation/journeyPeriod';
import { buildProspectorDayStops } from '@/features/prospector/prospectorDayPlan';

export async function loadProspectorDayPlan(userId: string, route: RouteSummary, stops: RouteStoreStop[], routeVisits: RouteVisit[], date = new Date()) {
  const identity = getSyncIdentity();
  if (identity.userId !== userId) throw new Error('La sesión cambió. Actualiza la ruta.');
  const [prospects, stores, visits] = await withLocalReadDeadline(Promise.all([
    offlineDb.prospects.toArray(), offlineDb.stores.toArray(), offlineDb.visits.where('seller_id').equals(userId).toArray(),
  ]));
  assertSyncIdentity(identity);
  const dayStops = buildProspectorDayStops({ userId, route, stops, prospects, stores, visits, workDate: businessDateKey(date) });
  const trialStores = new Set(dayStops.filter(stop => stop.stop_kind === 'prospect').map(stop => stop.store_id));
  const merged = canonicalCommercialRows([...routeVisits as unknown as Record<string, unknown>[], ...visits.filter(visit => trialStores.has(String(visit.store_id)))]);
  return { stops: dayStops, visits: merged as unknown as RouteVisit[] };
}
