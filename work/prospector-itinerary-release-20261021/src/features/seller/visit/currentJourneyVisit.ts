import { isInJourneyPeriod, type JourneyPeriod } from '@/domain/seller-operation/journeyPeriod';
import type { RouteVisit } from '@/domain/routes/types';

export function visitsInCurrentJourney(visits: RouteVisit[], journey: JourneyPeriod | null) {
  if (!journey || journey.status !== 'active') return [];
  return visits.filter(visit => !visit.deleted_at && visit.seller_id === journey.seller_id
    && (!journey.operator_id || !visit.operator_id || visit.operator_id === journey.operator_id)
    && isInJourneyPeriod(visit.arrival_at ?? visit.created_at, journey));
}

export function findCurrentJourneyVisit(visits: RouteVisit[], storeId: string) {
  return visits.filter(visit => visit.store_id === storeId).sort((left, right) =>
    new Date(right.arrival_at ?? right.created_at ?? 0).getTime()
    - new Date(left.arrival_at ?? left.created_at ?? 0).getTime())[0] ?? null;
}
