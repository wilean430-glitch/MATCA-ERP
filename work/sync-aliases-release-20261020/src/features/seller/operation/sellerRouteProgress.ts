import type { RouteProgress, RouteStoreStop, RouteVisit } from '@/domain/routes/types';

export const deferredVisitStatuses = ['reenviada_al_final', 'REENVIADA_AL_FINAL'] as const;
export const completedVisitStatuses = ['cerrada', 'completada', 'FINALIZADA'] as const;

export function calculateSellerRouteProgress(stops: RouteStoreStop[], visits: RouteVisit[]): RouteProgress {
  const completedStoreIds = new Set(
    visits
      .filter((visit) => completedVisitStatuses.includes(visit.status as never))
      .map((visit) => visit.store_id),
  );
  const deferredStoreIds = new Set(
    visits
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
