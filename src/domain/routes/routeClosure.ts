import {
  calculateRouteProgress,
  getActiveSellerRouteExecutionOfflineFirst,
  getRouteAssignmentOfflineFirst,
  getRouteStopsOfflineFirst,
  getRouteVisitsOfflineFirst,
  resolveSellerLoadId,
} from '@/domain/routes/routeExecution';
import { RouteAssignment, RouteExecution, RouteProgress, RouteStoreStop, RouteVisit } from '@/domain/routes/types';
import { offlineDb } from '@/lib/offline/db';
import { saveLocalRouteClosure, saveLocalRouteClosureItem } from '@/lib/offline/localClosureRepository';
import { getLocalInventoryForSeller } from '@/lib/offline/localInventoryRepository';
import { getCachedRouteAssignmentForRoute, saveLocalRouteExecution } from '@/lib/offline/localRouteRepository';
import { nowIso } from '@/lib/offline/offlineTypes';
import { processSyncQueue } from '@/lib/offline/syncProcessor';

export type ProductQuantitySummary = {
  productId: string;
  productName: string;
  quantity: number;
};

export type SellerRouteClosureDraft = {
  execution: RouteExecution;
  assignment: RouteAssignment | null;
  stops: RouteStoreStop[];
  visits: RouteVisit[];
  progress: RouteProgress;
  startedAt: string | null;
  now: string;
  workedMinutes: number;
  sales: {
    count: number;
    totalSold: number;
    totalCollected: number;
    piecesSold: number;
  };
  changes: {
    delivered: ProductQuantitySummary[];
    received: ProductQuantitySummary[];
  };
  inventory: ProductQuantitySummary[];
};

export async function getSellerRouteClosureDraft(sellerId: string): Promise<SellerRouteClosureDraft | null> {
  const execution = await getActiveExecutionForClosure(sellerId);
  if (!execution || execution.status !== 'active') return null;

  const [assignment, stops, visits] = await Promise.all([
    getAssignmentForExecution(sellerId, execution.route_id),
    getRouteStopsOfflineFirst(execution.route_id),
    getRouteVisitsOfflineFirst(execution.route_id, sellerId),
  ]);
  const productNames = await getProductNameMap();
  const routeVisitIds = getRouteVisitIdentitySet(visits);
  const routeSaleRows = await getRouteSales(sellerId, routeVisitIds);
  const routeSaleIds = getRecordIdentitySet(routeSaleRows);
  const [saleItems, payments, changes, inventory] = await Promise.all([
    getRouteSaleItems(routeSaleIds),
    getRoutePayments(sellerId, routeVisitIds),
    getRouteChanges(routeVisitIds),
    getLocalInventoryForSeller(sellerId),
  ]);
  const changeIds = getRecordIdentitySet(changes);
  const changeItems = await getRouteChangeItems(changeIds);
  const now = nowIso();

  return {
    execution,
    assignment,
    stops,
    visits,
    progress: calculateRouteProgress(stops, visits),
    startedAt: execution.started_at,
    now,
    workedMinutes: getWorkedMinutes(execution.started_at, now),
    sales: {
      count: routeSaleRows.length,
      totalSold: sumBy(routeSaleRows, 'total'),
      totalCollected: sumBy(payments, 'amount'),
      piecesSold: sumBy(saleItems, 'quantity'),
    },
    changes: {
      delivered: summarizeProductQuantities(changeItems.filter((item) => item.direction === 'delivered'), productNames),
      received: summarizeProductQuantities(changeItems.filter((item) => item.direction === 'received'), productNames),
    },
    inventory: summarizeProductQuantities(inventory, productNames),
  };
}

export async function finalizeSellerRoute(draft: SellerRouteClosureDraft, observations: string) {
  if (draft.execution.status !== 'active') {
    throw new Error('La ruta ya fue finalizada.');
  }

  const closedAt = nowIso();
  const resolvedRoutePlanId = draft.assignment?.route_id ?? draft.execution?.route_id;
  const sellerLoadId = await getSellerLoadIdForClosure(draft, String(resolvedRoutePlanId ?? ''), draft.execution.seller_id);

  if (!sellerLoadId) {
    throw new Error('No se encontro la carga del vendedor para esta ruta. No se puede cerrar la ruta sin seller_load_id.');
  }

  const routeClosurePayload = {
    route_id: draft.execution.route_id,
    route_plan_id: resolvedRoutePlanId,
    route_execution_id: draft.execution.id,
    seller_load_id: sellerLoadId,
    seller_id: draft.execution.seller_id,
    status: 'closed',
    closed_at: closedAt,
    observations: observations.trim() || null,
    assigned_stores: draft.progress.totalStores,
    visited_stores: draft.progress.completedStores,
    pending_stores: draft.progress.pendingStores,
    sales_count: draft.sales.count,
    total_sold: draft.sales.totalSold,
    total_collected: draft.sales.totalCollected,
    pieces_sold: draft.sales.piecesSold,
    created_at: closedAt,
    updated_at: closedAt,
  };

  const routeClosure = await saveLocalRouteClosure(routeClosurePayload);

  for (const item of draft.inventory.filter((current) => current.quantity !== 0)) {
    await saveLocalRouteClosureItem({
      route_closure_id: routeClosure.id,
      product_id: item.productId,
      quantity: item.quantity,
      created_at: closedAt,
      updated_at: closedAt,
    });
  }

  await saveLocalRouteExecution({
    ...draft.execution,
    id: draft.execution.id,
    completed_at: closedAt,
    current_store_id: null,
    status: 'completed',
  });

  void processSyncQueue();
  return routeClosure;
}

async function getSellerLoadIdForClosure(draft: SellerRouteClosureDraft, routePlanId: string, sellerId: string) {
  const executionSellerLoadId = readStringField(draft.execution, 'seller_load_id');
  if (executionSellerLoadId) return executionSellerLoadId;

  const assignmentSellerLoadId = readStringField(draft.assignment, 'seller_load_id');
  if (assignmentSellerLoadId) return assignmentSellerLoadId;

  return resolveSellerLoadId(routePlanId, sellerId);
}

function readStringField(record: unknown, field: string) {
  if (!record || typeof record !== 'object') return null;

  const value = (record as Record<string, unknown>)[field];
  return typeof value === 'string' && value.trim() ? value : null;
}

async function getActiveExecutionForClosure(sellerId: string) {
  return getActiveSellerRouteExecutionOfflineFirst(sellerId);
}

async function getAssignmentForExecution(sellerId: string, routeId: string) {
  const activeAssignment = await getRouteAssignmentOfflineFirst(sellerId).catch(() => null);
  if (activeAssignment?.route_id === routeId) return activeAssignment;

  return (await getCachedRouteAssignmentForRoute(sellerId, routeId)) as unknown as RouteAssignment | null;
}

async function getProductNameMap() {
  const products = (await offlineDb.products.toArray()) as Array<Record<string, unknown>>;
  return new Map(products.map((product) => [String(product.id ?? product.local_id), String(product.name ?? product.code ?? product.id ?? 'Producto')]));
}

async function getRouteSales(sellerId: string, visitIds: Set<string>) {
  const rows = (await offlineDb.sales.where('seller_id').equals(sellerId).toArray()) as Array<Record<string, unknown>>;
  return rows.filter((sale) => visitIds.has(String(sale.visit_id ?? '')));
}

async function getRouteSaleItems(saleIds: Set<string>) {
  const rows = (await offlineDb.saleItems.toArray()) as Array<Record<string, unknown>>;
  return rows.filter((item) => saleIds.has(String(item.sale_id ?? '')));
}

async function getRoutePayments(sellerId: string, visitIds: Set<string>) {
  const rows = (await offlineDb.payments.where('seller_id').equals(sellerId).toArray()) as Array<Record<string, unknown>>;
  return rows.filter((payment) => visitIds.has(String(payment.visit_id ?? '')));
}

async function getRouteChanges(visitIds: Set<string>) {
  const rows = (await offlineDb.changes.toArray()) as Array<Record<string, unknown>>;
  return rows.filter((change) => visitIds.has(String(change.visit_id ?? '')));
}

async function getRouteChangeItems(changeIds: Set<string>) {
  const rows = (await offlineDb.changeItems.toArray()) as Array<Record<string, unknown>>;
  return rows.filter((item) => changeIds.has(String(item.change_id ?? '')));
}

function getRouteVisitIdentitySet(visits: RouteVisit[]) {
  return getRecordIdentitySet(visits as unknown as Array<Record<string, unknown>>);
}

function getRecordIdentitySet(records: Array<Record<string, unknown>>) {
  const identities = new Set<string>();
  for (const record of records) {
    for (const value of [record.id, record.local_id, record.remote_id]) {
      if (value) identities.add(String(value));
    }
  }
  return identities;
}

function summarizeProductQuantities(rows: Array<Record<string, unknown>>, productNames: Map<string, string>) {
  const totals = new Map<string, number>();

  for (const row of rows) {
    const productId = String(row.product_id ?? '');
    if (!productId) continue;

    totals.set(productId, (totals.get(productId) ?? 0) + Number(row.quantity ?? 0));
  }

  return [...totals.entries()]
    .map(([productId, quantity]) => ({
      productId,
      productName: productNames.get(productId) ?? productId,
      quantity,
    }))
    .sort((left, right) => left.productName.localeCompare(right.productName));
}

function sumBy(rows: Array<Record<string, unknown>>, field: string) {
  return rows.reduce((total, row) => total + Number(row[field] ?? 0), 0);
}

function getWorkedMinutes(startedAt: string | null, now: string) {
  if (!startedAt) return 0;

  const startTime = new Date(startedAt).getTime();
  const endTime = new Date(now).getTime();
  if (!Number.isFinite(startTime) || !Number.isFinite(endTime) || endTime <= startTime) return 0;

  return Math.round((endTime - startTime) / 60000);
}
