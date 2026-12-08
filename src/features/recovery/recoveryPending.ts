import type { RouteStoreStop, RouteVisit } from '@/domain/routes/types';
import { businessDateKey, canonicalCommercialRows } from '@/domain/seller-operation/journeyPeriod';

export function pendingRecoveryStops(stops: RouteStoreStop[], visits: RouteVisit[], sellerId: string, operatorId: string, sourceDate: string) {
  const rows = canonicalCommercialRows(visits as unknown as Record<string, unknown>[]) as unknown as Array<RouteVisit & { sync_unavailable_at?: string | null }>;
  const seen = new Set<string>();
  return stops.flatMap(stop => {
    if (seen.has(stop.store_id) || stop.combination_completed || stop.stores?.owner_operator_id && stop.stores.owner_operator_id !== operatorId) return [];
    seen.add(stop.store_id);
    const visit = rows.filter(v => !v.deleted_at && !v.sync_unavailable_at && v.seller_id === sellerId && v.store_id === stop.store_id
      && (!v.operator_id || v.operator_id === operatorId) && businessDateKey(v.arrival_at ?? v.created_at) === sourceDate)
      .sort((a, b) => Date.parse(b.arrival_at ?? b.created_at) - Date.parse(a.arrival_at ?? a.created_at))[0];
    const outcome = String((visit as unknown as Record<string, unknown>)?.final_outcome).toUpperCase();
    const failed = visit?.departure_at && ['TIENDA_CERRADA', 'TENDERO_AUSENTE', 'NO_ESTABA_TENDERO'].includes(outcome);
    const untouched = visit?.status === 'pendiente' && !visit.arrival_at;
    return !visit || untouched || failed ? [{ stop, visit: untouched ? undefined : visit,
      reason: failed ? outcome === 'TIENDA_CERRADA' ? 'temporarily_closed' as const : 'shopkeeper_absent' as const : 'not_reached' as const }] : [];
  });
}
