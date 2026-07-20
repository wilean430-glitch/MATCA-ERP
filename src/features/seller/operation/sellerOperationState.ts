import type { RouteAssignment, RouteExecution, RouteStoreStop, RouteVisit } from '@/domain/routes/types';
import {
  getNextSellerAction,
  mapLegacyLoadStatus,
  mapLegacyRouteExecutionStatus,
  mapLegacyVisitOutcome,
  mapLegacyVisitStatus,
  type CargaVendedor,
  type JornadaVendedor,
  type RutaAsignada,
  type SellerNextAction,
  type SellerOperationSnapshot,
  type VisitaTienda,
} from '@/domain/seller-operation';
import { calculateSellerRouteProgress } from '@/features/seller/operation/sellerRouteProgress';

export type OperationState = {
  assignment: RouteAssignment | null;
  stops: RouteStoreStop[];
  visits: RouteVisit[];
  execution: RouteExecution | null;
  pendingLoad: Record<string, unknown> | null;
  pendingLoadItems: Record<string, unknown>[];
  sellerInventory: Record<string, unknown>[];
  snapshot: SellerOperationSnapshot;
  nextAction: SellerNextAction;
};

export function selectPendingRouteLoad(loads: Record<string, unknown>[]) {
  return loads.find((load) => mapLegacyLoadStatus(load.status) === 'PENDIENTE' && !load.inventory_applied_at && !load.inventoryAppliedAt) ?? null;
}

export function buildOperationState(
  sellerId: string,
  assignment: RouteAssignment | null,
  stops: RouteStoreStop[],
  visits: RouteVisit[],
  execution: RouteExecution | null,
  pendingLoad: Record<string, unknown> | null,
  pendingLoadItems: Record<string, unknown>[],
  sellerInventory: Record<string, unknown>[],
): OperationState {
  const snapshot = buildSnapshot(sellerId, assignment, stops, visits, execution, pendingLoad);
  return {
    assignment,
    stops,
    visits,
    execution,
    pendingLoad,
    pendingLoadItems,
    sellerInventory,
    snapshot,
    nextAction: getNextSellerAction(snapshot),
  };
}

export function mapRouteLoadToDomain(load: Record<string, unknown>, sellerId: string, routeId: string): CargaVendedor {
  return {
    id: String(load.id),
    sellerId,
    routeId,
    state: mapLegacyLoadStatus(load.status),
    items: [],
    assignedBy: typeof load.created_by === 'string' ? load.created_by : null,
    receivedAt: typeof load.received_at === 'string' ? load.received_at : null,
    inventoryAppliedAt: typeof load.inventory_applied_at === 'string' ? load.inventory_applied_at : null,
  };
}

function buildSnapshot(
  sellerId: string,
  assignment: RouteAssignment | null,
  stops: RouteStoreStop[],
  visits: RouteVisit[],
  execution: RouteExecution | null,
  pendingLoad: Record<string, unknown> | null,
): SellerOperationSnapshot {
  const progress = calculateSellerRouteProgress(stops, visits);
  const routeId = assignment?.route_id ?? execution?.route_id ?? String(pendingLoad?.route_plan_id ?? '');
  const currentVisit = getCurrentDomainVisit(sellerId, routeId, execution, visits);
  const journey = mapJourney(sellerId, routeId, pendingLoad, execution, progress.pendingStores);

  return {
    journey,
    route: assignment || execution ? mapAssignedRoute(sellerId, assignment, execution, progress) : null,
    load: pendingLoad ? mapRouteLoadToDomain(pendingLoad, sellerId, routeId) : null,
    currentVisit,
    currentSale: null,
    pendingStores: progress.pendingStores,
    hasConfirmedChange: false,
    hasGeneratedRemission: false,
    hasRegisteredPayment: false,
    hasPrintedReceipt: false,
  };
}

function mapJourney(
  sellerId: string,
  routeId: string,
  pendingLoad: Record<string, unknown> | null,
  execution: RouteExecution | null,
  pendingStores: number,
): JornadaVendedor | null {
  if (!routeId && !pendingLoad) return null;
  if (pendingLoad) {
    return {
      id: `journey:${sellerId}:${routeId || pendingLoad.id}`,
      sellerId,
      routeId: routeId || null,
      loadId: String(pendingLoad.id),
      state: 'CARGA_PENDIENTE',
    };
  }

  if (!execution) {
    return {
      id: `journey:${sellerId}:${routeId}`,
      sellerId,
      routeId,
      state: 'CARGA_RECIBIDA',
    };
  }

  if (execution.status === 'completed') {
    return {
      id: execution.id,
      sellerId,
      routeId,
      state: pendingStores === 0 ? 'PENDIENTE_LIQUIDACION' : 'RUTA_FINALIZADA',
      startedAt: execution.started_at,
      finishedAt: execution.completed_at,
    };
  }

  return {
    id: execution.id,
    sellerId,
    routeId,
    state: 'EN_OPERACION',
    startedAt: execution.started_at,
    routeStartedAt: execution.started_at,
  };
}

function mapAssignedRoute(
  sellerId: string,
  assignment: RouteAssignment | null,
  execution: RouteExecution | null,
  progress: ReturnType<typeof calculateSellerRouteProgress>,
): RutaAsignada {
  const routeId = assignment?.route_id ?? execution?.route_id ?? '';
  return {
    id: assignment?.id ?? execution?.route_assignment_id ?? routeId,
    sellerId,
    routeId,
    state: execution ? mapLegacyRouteExecutionStatus(execution.status) : 'ASIGNADA',
    assignedAt: assignment?.assigned_date ?? null,
    startedAt: execution?.started_at ?? null,
    finishedAt: execution?.completed_at ?? null,
    totalStores: progress.totalStores,
    completedStores: progress.completedStores,
  };
}

function getCurrentDomainVisit(
  sellerId: string,
  routeId: string,
  execution: RouteExecution | null,
  visits: RouteVisit[],
): VisitaTienda | null {
  const currentStoreId = execution?.current_store_id;
  if (!currentStoreId) return null;

  const visit = visits.find((entry) => entry.store_id === currentStoreId && mapLegacyVisitStatus(entry.status) !== 'FINALIZADA') ?? null;
  if (!visit) return null;

  return {
    id: visit.id,
    sellerId,
    routeId,
    storeId: visit.store_id,
    state: mapLegacyVisitStatus(visit.status),
    finalOutcome: mapLegacyVisitOutcome(visit.status),
    attempts: [],
    startedAt: visit.arrival_at,
    finishedAt: visit.departure_at,
  };
}
