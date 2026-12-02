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
import { isInJourneyPeriod } from '@/domain/seller-operation/journeyPeriod';

export type OperationViewState = 'LOADING' | 'READY' | 'EMPTY_NO_ROUTE' | 'EMPTY_NO_LOAD' | 'EMPTY_NO_STORES' | 'ERROR';

export type OperationState = {
  assignment: RouteAssignment | null;
  stops: RouteStoreStop[];
  visits: RouteVisit[];
  execution: RouteExecution | null;
  currentLoad: Record<string, unknown> | null;
  pendingLoad: Record<string, unknown> | null;
  pendingLoadItems: Record<string, unknown>[];
  sellerInventory: Record<string, unknown>[];
  snapshot: SellerOperationSnapshot;
  nextAction: SellerNextAction;
  viewState: OperationViewState;
};

export function selectPendingRouteLoad(loads: Record<string, unknown>[]) {
  return loads.find((load) => (load.delivery_review as Record<string,unknown>|undefined)?.contract !== 'vehicle-delivery-v1'
    && mapLegacyLoadStatus(load.status) === 'PENDIENTE' && !load.inventory_applied_at && !load.inventoryAppliedAt) ?? null;
}

export function selectCurrentRouteLoad(loads: Record<string, unknown>[], routeId?: string | null) {
  const routeLoads = routeId
    ? loads.filter((load) => String(load.route_id ?? load.route_plan_id ?? '') === routeId || String(load.routePlanId ?? '') === routeId)
    : loads;

  return routeLoads.find((load) => (load.delivery_review as Record<string,unknown>|undefined)?.contract !== 'vehicle-delivery-v1'
    && mapLegacyLoadStatus(load.status) !== 'CANCELADA') ?? null;
}

export function buildOperationState(
  sellerId: string,
  assignment: RouteAssignment | null,
  stops: RouteStoreStop[],
  visits: RouteVisit[],
  execution: RouteExecution | null,
  currentLoad: Record<string, unknown> | null,
  pendingLoadItems: Record<string, unknown>[],
  sellerInventory: Record<string, unknown>[],
): OperationState {
  const scopedVisits = execution ? visits.filter(visit => isInJourneyPeriod(visit.arrival_at ?? visit.created_at, {
    seller_id: sellerId, started_at: execution.started_at ?? '', finished_at: execution.completed_at,
    status: execution.status === 'completed' ? 'completed' : 'active',
  })) : [];
  const snapshot = buildSnapshot(sellerId, assignment, stops, scopedVisits, execution, currentLoad);
  return {
    assignment,
    stops,
    visits: scopedVisits,
    execution,
    currentLoad,
    pendingLoad: currentLoad && mapLegacyLoadStatus(currentLoad.status) === 'PENDIENTE' ? currentLoad : null,
    pendingLoadItems,
    sellerInventory,
    viewState: resolveOperationViewState({ assignment, stops, execution, currentLoad }),
    snapshot,
    nextAction: getNextSellerAction(snapshot),
  };
}

function resolveOperationViewState(input: {
  assignment: RouteAssignment | null;
  stops: RouteStoreStop[];
  execution: RouteExecution | null;
  currentLoad: Record<string, unknown> | null;
}): OperationViewState {
  if (!input.assignment && !input.execution) {
    return 'EMPTY_NO_ROUTE';
  }
  if (input.execution?.status === 'completed') return 'READY';

  if (!input.currentLoad) {
    return 'EMPTY_NO_LOAD';
  }

  if (input.stops.length === 0) {
    return 'EMPTY_NO_STORES';
  }

  return 'READY';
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
  currentLoad: Record<string, unknown> | null,
): SellerOperationSnapshot {
  const progress = calculateSellerRouteProgress(stops, visits);
  const routeId = assignment?.route_id ?? execution?.route_id ?? String(currentLoad?.route_plan_id ?? currentLoad?.route_id ?? '');
  const load = currentLoad ? mapRouteLoadToDomain(currentLoad, sellerId, routeId) : null;
  const journey = mapJourney(sellerId, routeId, load, execution, progress.pendingStores);
  const routeStarted = journey?.state === 'EN_OPERACION';
  const currentVisit = routeStarted ? getCurrentDomainVisit(sellerId, routeId, execution, visits) : null;

  return {
    journey,
    route: assignment || execution ? mapAssignedRoute(sellerId, assignment, execution, progress) : null,
    load,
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
  load: CargaVendedor | null,
  execution: RouteExecution | null,
  pendingStores: number,
): JornadaVendedor | null {
  if (!routeId && !load) return null;
  if (execution?.status === 'completed') {
    return {
      id: execution.id, sellerId, routeId,
      state: pendingStores === 0 ? 'PENDIENTE_LIQUIDACION' : 'RUTA_FINALIZADA',
      startedAt: execution.started_at, finishedAt: execution.completed_at,
    };
  }
  if (execution?.status === 'pending') {
    return {
      id: execution.id,
      sellerId,
      routeId,
      loadId: load?.id ?? null,
      state: 'JORNADA_INICIADA',
      startedAt: execution.started_at,
    };
  }

  if (load?.state === 'PENDIENTE') {
    return {
      id: `journey:${sellerId}:${routeId || load.id}`,
      sellerId,
      routeId: routeId || null,
      loadId: load.id,
      state: 'CARGA_PENDIENTE',
    };
  }

  if (!execution && routeId && load?.state === 'RECIBIDA' && pendingStores === 0) {
    return {
      id: 'journey:' + sellerId + ':' + routeId,
      sellerId,
      routeId,
      loadId: load.id,
      state: 'PENDIENTE_LIQUIDACION',
    };
  }

  const loadWasReceivedAfterExecutionStarted =
    Boolean(load?.receivedAt && execution?.started_at) &&
    new Date(String(load?.receivedAt)).getTime() > new Date(String(execution?.started_at)).getTime();

  if (load?.state === 'RECIBIDA' && (!execution || loadWasReceivedAfterExecutionStarted)) {
    return {
      id: `journey:${sellerId}:${routeId || load.id}`,
      sellerId,
      routeId: routeId || null,
      loadId: load.id,
      state: 'CARGA_RECIBIDA',
    };
  }

  if (!execution) {
    return {
      id: `journey:${sellerId}:${routeId}`,
      sellerId,
      routeId,
      loadId: load?.id ?? null,
      state: load?.state === 'RECIBIDA' ? 'CARGA_RECIBIDA' : 'SIN_RUTA',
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
