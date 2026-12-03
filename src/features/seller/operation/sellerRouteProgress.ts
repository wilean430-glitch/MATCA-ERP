import type { RouteProgress, RouteStoreStop, RouteVisit } from '@/domain/routes/types';

export const deferredVisitStatuses = ['reenviada_al_final', 'REENVIADA_AL_FINAL'] as const;
export const completedVisitStatuses = ['cerrada', 'completada', 'FINALIZADA'] as const;

export function effectiveRouteVisits(visits: RouteVisit[]): RouteVisit[] {
  const replaced = new Set<string>();
  for (const visit of visits) {
    if (visit.deleted_at) continue;
    const key = String((visit as RouteVisit & { idempotency_key?: string }).idempotency_key ?? '');
    if (!key.startsWith('admin-extra-visit:')) continue;
    const previousId = key.slice('admin-extra-visit:'.length);
    const previous = visits.find(row => row.id === previousId && !row.deleted_at);
    if (!previous || previous.store_id !== visit.store_id || previous.seller_id !== visit.seller_id
      || previous.route_id !== visit.route_id || previous.operator_id !== visit.operator_id
      || !completedVisitStatuses.includes(previous.status as never)
      || !(Date.parse(visit.created_at) > Date.parse(previous.departure_at ?? previous.created_at))) continue;
    replaced.add(previous.id);
  }
  // Only an explicit additional visit replaces its completed parent in route
  // progress. Both records and every previous attempt remain in the ledger.
  return visits.filter(visit => !visit.deleted_at && !replaced.has(visit.id));
}

export function calculateSellerRouteProgress(stops: RouteStoreStop[], visits: RouteVisit[]): RouteProgress {
  const effective = effectiveRouteVisits(visits);
  const stopIds = new Set(stops.map(stop => stop.store_id));
  const completedStoreIds = new Set(
    effective
      .filter((visit) => stopIds.has(visit.store_id) && completedVisitStatuses.includes(visit.status as never))
      .map((visit) => visit.store_id),
  );
  for (const stop of stops) if (stop.combination_completed) completedStoreIds.add(stop.store_id);
  const deferredStoreIds = new Set(
    effective
      .filter((visit) => deferredVisitStatuses.includes(visit.status as never))
      .map((visit) => visit.store_id),
  );

  const activeStops = stops.filter((stop) => !completedStoreIds.has(stop.store_id));
  const primaryPending = activeStops.filter((stop) => !deferredStoreIds.has(stop.store_id));
  const deferredPending = activeStops.filter((stop) => deferredStoreIds.has(stop.store_id));
  const nextStop = primaryPending[0] ?? deferredPending[0] ?? null;
  const totalStores = stops.length;
  const completedStores = completedStoreIds.size;
  const pendingStores = Math.max(totalStores - completedStores, 0);

  return {
    totalStores,
    completedStores,
    pendingStores,
    percent: totalStores > 0 ? Math.round((completedStores / totalStores) * 100) : 0,
    nextStop,
  };
}
