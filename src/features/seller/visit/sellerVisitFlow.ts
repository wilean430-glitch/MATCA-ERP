import type { RouteStoreStop, RouteVisit } from '@/domain/routes/types';
import {
  finalizeVisit as finalizeDomainVisit,
  registerClosedStoreAttempt,
  registerTenderoAusenteAttempt,
  startOfficialVisitAttempt,
  type ActorContext,
  type EntityId,
  type StoreVisitFinalOutcome,
  type VisitaTienda,
} from '@/domain/seller-operation';
import { calculateSellerRouteProgress } from '@/features/seller/operation/sellerRouteProgress';
import { createLocalId } from '@/lib/offline/offlineTypes';
import { visitIsFinished } from '@/features/seller/visit/visitLifecycle';

export type VisitOutcome = StoreVisitFinalOutcome;

export type StoreCommercialInfo = {
  averagePurchase: number;
  lastPurchaseAt: string | null;
  habitualProducts: string[];
  permanentNotes: string | null;
};

export function createSellerActor(input: {
  userId: string;
  occurredAt?: string;
  location?: ActorContext['location'];
}): ActorContext {
  return {
    userId: input.userId,
    role: 'Vendedor',
    occurredAt: input.occurredAt ?? new Date().toISOString(),
    location: input.location ?? null,
    device: {
      platform: typeof navigator === 'undefined' ? null : navigator.userAgent,
    },
  };
}

export function createEntityId(): EntityId {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }

  return createLocalId('domain');
}

export function mapLocalVisitToDomain(input: {
  visit: Record<string, unknown> | null;
  sellerId: string;
  routeId: string;
  storeId: string;
}): VisitaTienda {
  const attempts = parseAttempts(input.visit?.attempts);
  const domainState = String(input.visit?.domain_state ?? '');
  const status = String(input.visit?.status ?? '');
  const state = visitIsFinished(input.visit ?? {}) ? 'FINALIZADA' : domainState || mapVisitStatusToDomainState(status, attempts.length);

  return {
    id: String(input.visit?.id ?? input.visit?.local_id ?? createLocalId('visit')),
    sellerId: input.sellerId,
    routeId: input.routeId,
    storeId: input.storeId,
    state: state as VisitaTienda['state'],
    finalOutcome: normalizeOutcome(input.visit?.final_outcome),
    attempts,
    startedAt: typeof input.visit?.arrival_at === 'string' ? input.visit.arrival_at : null,
    finishedAt: typeof input.visit?.departure_at === 'string' ? input.visit.departure_at : null,
    noSaleReason: typeof input.visit?.no_sale_reason === 'string' ? input.visit.no_sale_reason : null,
    tenderoAusenteReason: typeof input.visit?.tendero_ausente_reason === 'string' ? input.visit.tendero_ausente_reason : null,
    closedStorePhotoId: typeof input.visit?.closed_store_photo_id === 'string' ? input.visit.closed_store_photo_id : null,
  };
}

export function startVisitAttempt(visit: VisitaTienda, actor: ActorContext) {
  return startOfficialVisitAttempt({
    visit,
    actor,
    createId: createEntityId,
  });
}

export function closeStoreAttempt(visit: VisitaTienda, actor: ActorContext, photoId: string) {
  return registerClosedStoreAttempt({
    visit,
    actor,
    photoId,
    createId: createEntityId,
  });
}

export function tenderoAusenteAttempt(visit: VisitaTienda, actor: ActorContext, reason: string) {
  return registerTenderoAusenteAttempt({
    visit,
    actor,
    reason,
    createId: createEntityId,
  });
}

export function finalizeVisitWithOutcome(input: {
  visit: VisitaTienda;
  actor: ActorContext;
  outcome: 'VENTA_REALIZADA' | 'SIN_VENTA';
  reason?: string | null;
}) {
  const visit: VisitaTienda = {
    ...input.visit,
    state: 'FINALIZADA',
    finalOutcome: input.outcome,
    noSaleReason: input.outcome === 'SIN_VENTA' ? input.reason ?? null : input.visit.noSaleReason,
    finishedAt: input.actor.occurredAt,
  };

  return finalizeDomainVisit(visit);
}

export function toLocalVisitPayload(visit: VisitaTienda) {
  return {
    id: visit.id,
    store_id: visit.storeId,
    seller_id: visit.sellerId,
    route_id: visit.routeId || null,
    status: mapDomainVisitToLegacyStatus(visit),
    domain_state: visit.state,
    final_outcome: visit.finalOutcome ?? null,
    no_sale_reason: visit.noSaleReason ?? null,
    tendero_ausente_reason: visit.tenderoAusenteReason ?? null,
    closed_store_photo_id: visit.closedStorePhotoId ?? null,
    attempts: JSON.stringify(visit.attempts),
    arrival_at: visit.startedAt ?? visit.attempts[0]?.startedAt ?? null,
    departure_at: visit.finishedAt ?? null,
    updated_at: new Date().toISOString(),
  };
}

export function toLocalVisitPayloadWithProspect(visit: VisitaTienda, prospectId: string | null) {
  return {
    ...toLocalVisitPayload(visit),
    prospect_id: prospectId || null,
  };
}

export function getNextStopAfterVisit(stops: RouteStoreStop[], visits: RouteVisit[], currentVisit: VisitaTienda) {
  const projectedVisits = upsertRouteVisit(visits, currentVisit);
  return calculateSellerRouteProgress(stops, projectedVisits).nextStop;
}

export function calculateCommercialInfo(input: {
  store: Record<string, unknown> | null;
  sales: Record<string, unknown>[];
  saleItems: Record<string, unknown>[];
  products: Record<string, unknown>[];
}): StoreCommercialInfo {
  const saleIds = new Set(input.sales.map((sale) => String(sale.id ?? sale.local_id)));
  const totals = input.sales.map((sale) => Number(sale.total ?? 0)).filter((total) => Number.isFinite(total) && total > 0);
  const productNames = new Map<string, { name: string; quantity: number }>();

  for (const item of input.saleItems) {
    if (!saleIds.has(String(item.sale_id))) continue;
    const productId = String(item.product_id ?? '');
    const product = input.products.find((entry) => String(entry.id ?? entry.local_id ?? entry.remote_id) === productId);
    const current = productNames.get(productId);
    productNames.set(productId, {
      name: String(product?.name ?? item.product_name ?? productId),
      quantity: Number(current?.quantity ?? 0) + Number(item.quantity ?? 0),
    });
  }

  return {
    averagePurchase: totals.length > 0 ? totals.reduce((sum, total) => sum + total, 0) / totals.length : 0,
    lastPurchaseAt: getLastPurchaseDate(input.sales),
    habitualProducts: [...productNames.values()]
      .sort((left, right) => right.quantity - left.quantity)
      .slice(0, 5)
      .map((item) => item.name),
    permanentNotes: getStoreNotes(input.store),
  };
}

function upsertRouteVisit(visits: RouteVisit[], visit: VisitaTienda): RouteVisit[] {
  const projected: RouteVisit = {
    id: visit.id,
    store_id: visit.storeId,
    route_id: visit.routeId,
    seller_id: visit.sellerId,
    status: mapDomainVisitToLegacyStatus(visit),
    arrival_at: visit.startedAt ?? null,
    departure_at: visit.finishedAt ?? null,
    created_at: visit.startedAt ?? new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  const existingIndex = visits.findIndex((entry) => entry.id === visit.id || entry.store_id === visit.storeId);
  if (existingIndex < 0) return [...visits, projected];

  const nextVisits = [...visits];
  nextVisits[existingIndex] = projected;
  return nextVisits;
}

function mapVisitStatusToDomainState(status: string, attemptCount: number): VisitaTienda['state'] {
  if (status === 'cerrada' || status === 'completada') return 'FINALIZADA';
  if (status === 'reenviada_al_final') return 'REENVIADA_AL_FINAL';
  if (status === 'en_curso' && attemptCount >= 2) return 'EN_SEGUNDO_INTENTO';
  if (status === 'en_curso') return 'EN_PRIMER_INTENTO';
  return 'PENDIENTE';
}

function mapDomainVisitToLegacyStatus(visit: VisitaTienda) {
  if (visit.state === 'FINALIZADA') return 'cerrada';
  if (visit.state === 'REENVIADA_AL_FINAL') return 'reenviada_al_final';
  if (visit.state === 'EN_PRIMER_INTENTO' || visit.state === 'EN_SEGUNDO_INTENTO') return 'en_curso';
  return 'pendiente';
}

function normalizeOutcome(value: unknown): StoreVisitFinalOutcome | null {
  if (value === 'VENTA_REALIZADA' || value === 'SIN_VENTA' || value === 'TIENDA_CERRADA' || value === 'NO_ESTABA_TENDERO') {
    return value;
  }

  return null;
}

function parseAttempts(value: unknown): VisitaTienda['attempts'] {
  if (Array.isArray(value)) return value as VisitaTienda['attempts'];
  if (typeof value !== 'string' || !value.trim()) return [];

  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function getLastPurchaseDate(sales: Record<string, unknown>[]) {
  const dates = sales
    .map((sale) => String(sale.created_at ?? sale.updated_at ?? ''))
    .filter(Boolean)
    .sort((left, right) => right.localeCompare(left));

  return dates[0] ?? null;
}

function getStoreNotes(store: Record<string, unknown> | null) {
  const notes = store?.notes ?? store?.observations ?? store?.permanent_notes;
  return typeof notes === 'string' && notes.trim() ? notes : null;
}
