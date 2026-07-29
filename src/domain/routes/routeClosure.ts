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
import { createLocalId, nowIso } from '@/lib/offline/offlineTypes';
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

export type DailyClosureStatus = 'pending_closure' | 'with_differences' | 'ready_to_close' | 'closed';

export type DailyClosureDifferenceType = 'inventory' | 'cash' | 'documents' | 'sync' | 'operation';

export type DailyClosureDifference = {
  type: DailyClosureDifferenceType;
  code: string;
  message: string;
  productId?: string;
  productName?: string;
  quantityDifference?: number;
  amountDifference?: number;
  estimatedValue?: number;
};

export type DailyClosureInvestigation = {
  cause: string;
  evidence: string;
  severity: 'high' | 'medium' | 'low';
};

export type DailyClosureJustification = {
  reason: string;
  observations: string;
  userId: string;
  userName: string;
  createdAt: string;
  quantityDifference: number;
  amountDifference: number;
};

export type DailyClosureCandidate = {
  closureId: string;
  routeExecutionId: string | null;
  routeId: string;
  routeLabel: string;
  sellerId: string;
  sellerName: string;
  status: DailyClosureStatus;
  startedAt: string | null;
  finishedAt: string | null;
  closedAt: string | null;
  syncStatus: string;
  visits: {
    assigned: number;
    visited: number;
    pending: number;
  };
  merchandise: {
    loadDelivered: ProductQuantitySummary[];
    sold: ProductQuantitySummary[];
    changesDelivered: ProductQuantitySummary[];
    changesReceived: ProductQuantitySummary[];
    finalStock: ProductQuantitySummary[];
    expectedFinalStock: ProductQuantitySummary[];
    differences: DailyClosureDifference[];
    reconciliationPercent: number;
  };
  money: {
    expectedCash: number;
    registeredPayments: number;
    credits: number;
    pendingCollections: number;
    receivedCash: number;
    difference: number;
    reconciliationPercent: number;
  };
  documents: {
    remissions: number;
    receipts: number;
    missingRemissions: number;
    missingReceipts: number;
    reconciliationPercent: number;
  };
  totals: {
    salesCount: number;
    saleAmount: number;
    piecesSold: number;
    changedDelivered: number;
    changedReceived: number;
    inventoryDifferenceUnits: number;
    inventoryDifferenceValue: number;
    overallReconciliationPercent: number;
  };
  differences: DailyClosureDifference[];
  investigations: DailyClosureInvestigation[];
  justification: DailyClosureJustification | null;
};

export type CloseDailyClosureInput = {
  closureId: string;
  supervisorId: string;
  supervisorName: string;
  receivedCash: number;
  justification?: {
    reason: string;
    observations: string;
  };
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

export async function getDailyClosureCandidatesForSupervisor(): Promise<DailyClosureCandidate[]> {
  const [closures, executions] = await Promise.all([
    offlineDb.routeClosures.toArray() as Promise<Array<Record<string, unknown>>>,
    offlineDb.routeExecutions.toArray() as Promise<Array<Record<string, unknown>>>,
  ]);
  const closedExecutions = executions.filter((execution) => String(execution.status ?? '').toLowerCase() === 'completed');
  const closureByExecutionId = new Map<string, Record<string, unknown>>();

  for (const closure of closures) {
    const executionId = readString(closure, ['route_execution_id']);
    if (executionId) closureByExecutionId.set(executionId, closure);
  }

  const sourceClosures = [
    ...closures,
    ...closedExecutions
      .filter((execution) => !closureByExecutionId.has(readString(execution, ['id', 'local_id', 'remote_id'])))
      .map((execution) => buildVirtualClosureFromExecution(execution)),
  ];

  const candidates = await Promise.all(sourceClosures.map((closure) => buildDailyClosureCandidate(closure, executions)));
  return candidates
    .filter((candidate): candidate is DailyClosureCandidate => Boolean(candidate))
    .sort((left, right) => getSortTimestamp(right.finishedAt ?? right.closedAt) - getSortTimestamp(left.finishedAt ?? left.closedAt));
}

export async function closeDailyClosure(input: CloseDailyClosureInput): Promise<DailyClosureCandidate> {
  const candidates = await getDailyClosureCandidatesForSupervisor();
  const current = candidates.find((candidate) => candidate.closureId === input.closureId);
  if (!current) {
    throw new Error('No fue posible calcular la liquidacion de la ruta.');
  }
  const closure = await findRouteClosure(input.closureId);
  const baseClosure = closure ?? {
    id: current.closureId,
    route_id: current.routeId,
    route_execution_id: current.routeExecutionId,
    seller_id: current.sellerId,
    status: 'closed',
    closed_at: current.finishedAt ?? nowIso(),
    created_at: current.finishedAt ?? nowIso(),
  };

  if (current.status === 'closed') {
    return current;
  }

  const hasBlockingDifferences = current.differences.length > 0 || input.receivedCash !== current.money.expectedCash;
  const justification = normalizeClosureJustification(input, current, hasBlockingDifferences);
  if (hasBlockingDifferences && !justification) {
    throw new Error('Para cerrar con diferencias es obligatorio registrar una justificacion.');
  }

  const now = nowIso();
  const snapshot = {
    generatedAt: now,
    receivedCash: input.receivedCash,
    merchandise: current.merchandise,
    money: {
      ...current.money,
      receivedCash: input.receivedCash,
      difference: input.receivedCash - current.money.expectedCash,
      reconciliationPercent: calculateMoneyPercent(current.money.expectedCash, input.receivedCash),
    },
    documents: current.documents,
    differences: current.differences,
    investigations: current.investigations,
    totals: current.totals,
    closedBy: {
      userId: input.supervisorId,
      userName: input.supervisorName,
    },
    justification,
  };

  await saveLocalRouteClosure({
    ...baseClosure,
    id: current.closureId,
    operational_closure_status: 'closed',
    daily_closure_status: 'closed',
    daily_closure_closed_at: now,
    daily_closure_closed_by: input.supervisorId,
    daily_closure_closed_by_name: input.supervisorName,
    daily_closure_received_cash: input.receivedCash,
    daily_closure_cash_difference: input.receivedCash - current.money.expectedCash,
    daily_closure_justification: justification,
    daily_closure_snapshot: snapshot,
    status: 'closed',
    updated_at: now,
  });

  void processSyncQueue();
  const updated = await getDailyClosureCandidatesForSupervisor();
  return updated.find((candidate) => candidate.closureId === input.closureId) ?? current;
}

async function buildDailyClosureCandidate(closure: Record<string, unknown>, executions: Array<Record<string, unknown>>): Promise<DailyClosureCandidate | null> {
  const routeId = readString(closure, ['route_id']);
  const sellerId = readString(closure, ['seller_id']);
  if (!routeId || !sellerId) return null;

  const execution = findExecutionForDailyClosure(closure, executions, routeId, sellerId);
  const [assignments, stops, visits, productLookup, authProfiles, routeLoads, routeReceptions, closureItems] = await Promise.all([
    offlineDb.routeAssignments.toArray() as Promise<Array<Record<string, unknown>>>,
    getRouteStopsOfflineFirst(routeId).catch(() => []),
    getRouteVisitsOfflineFirst(routeId, sellerId).catch(() => []),
    getProductLookupForClosure(),
    offlineDb.authProfiles.toArray() as Promise<Array<Record<string, unknown>>>,
    offlineDb.routeLoads.where('seller_id').equals(sellerId).toArray() as Promise<Array<Record<string, unknown>>>,
    offlineDb.routeReceptions.where('route_closure_id').equals(readString(closure, ['id', 'local_id', 'remote_id'])).toArray() as Promise<Array<Record<string, unknown>>>,
    getClosureItemsForClosure(closure),
  ]);
  const assignment = findAssignmentForDailyClosure(closure, assignments, routeId, sellerId);
  const visitIds = getRouteVisitIdentitySet(visits);
  const sales = await getRouteSales(sellerId, visitIds);
  const saleIds = getRecordIdentitySet(sales);
  const [saleItems, payments, changes, inventory, syncQueue] = await Promise.all([
    getRouteSaleItems(saleIds),
    getRoutePayments(sellerId, visitIds),
    getRouteChanges(visitIds),
    getLocalInventoryForSeller(sellerId),
    offlineDb.syncQueue.toArray(),
  ]);
  const changeIds = getRecordIdentitySet(changes);
  const changeItems = await getRouteChangeItems(changeIds);
  const applicableLoads = filterRouteLoadsForClosure(routeLoads, routeId, closure, execution);
  const routeLoadIds = getRecordIdentitySet(applicableLoads);
  const routeLoadItems = (await offlineDb.routeLoadItems.toArray() as Array<Record<string, unknown>>).filter((item) =>
    routeLoadIds.has(readString(item, ['seller_load_id'])),
  );
  const productNames = productLookup.names;
  const productPrices = productLookup.prices;
  const finalStockSource = closureItems.length > 0 ? closureItems : (inventory as unknown as Array<Record<string, unknown>>);
  const loadDelivered = summarizeProductQuantitiesWithPrice(routeLoadItems, productNames, productPrices, ['quantity', 'loaded_quantity', 'planned_quantity']);
  const sold = summarizeProductQuantitiesWithPrice(saleItems, productNames, productPrices, ['quantity']);
  const changesDelivered = summarizeProductQuantitiesWithPrice(
    changeItems.filter((item) => readString(item, ['direction']) === 'delivered'),
    productNames,
    productPrices,
    ['quantity'],
  );
  const changesReceived = summarizeProductQuantitiesWithPrice(
    changeItems.filter((item) => readString(item, ['direction']) === 'received'),
    productNames,
    productPrices,
    ['quantity'],
  );
  const finalStock = summarizeProductQuantitiesWithPrice(finalStockSource, productNames, productPrices, ['quantity', 'remaining_quantity']);
  const expectedFinalStock = calculateExpectedFinalStock(loadDelivered, sold, changesDelivered, changesReceived);
  const inventoryDifferences = calculateInventoryDifferences(expectedFinalStock, finalStock, productPrices);
  const salesTotal = sumBy(sales, 'total');
  const registeredPayments = sumBy(payments, 'amount');
  const credits = calculateCreditAmount(sales, payments);
  const expectedCash = Math.max(salesTotal - credits, 0);
  const lastReception = routeReceptions.sort((left, right) => getSortTimestamp(readString(right, ['received_at'])) - getSortTimestamp(readString(left, ['received_at'])))[0] ?? null;
  const receivedCash = readNumber(lastReception, ['cash_received'], readNumber(closure, ['daily_closure_received_cash'], registeredPayments));
  const moneyDifference = receivedCash - expectedCash;
  const documentStats = calculateDocumentStats(sales, payments);
  const operationalDifferences = calculateOperationalDifferences(visits, documentStats, sales, payments, applicableLoads);
  const differences = [
    ...inventoryDifferences,
    ...calculateCashDifferences(expectedCash, receivedCash),
    ...operationalDifferences,
  ];
  const investigations = buildInvestigations({
    syncQueue,
    sales,
    payments,
    changes,
    applicableLoads,
    visits,
    inventoryDifferences,
    documentStats,
  });
  const assignedStores = readNumber(closure, ['assigned_stores', 'total_stores'], stops.length);
  const visitedStores = readNumber(closure, ['visited_stores', 'completed_stores'], countCompletedVisits(visits));
  const pendingStores = readNumber(closure, ['pending_stores'], Math.max(assignedStores - visitedStores, 0));
  const status = getDailyClosureStatus(closure, differences);
  const merchandisePercent = calculateInventoryPercent(loadDelivered, inventoryDifferences);
  const moneyPercent = calculateMoneyPercent(expectedCash, receivedCash);
  const documentPercent = documentStats.reconciliationPercent;
  const overallPercent = Math.round((merchandisePercent + moneyPercent + documentPercent) / 3);

  return {
    closureId: readString(closure, ['id', 'local_id', 'remote_id']),
    routeExecutionId: readString(closure, ['route_execution_id']) || readString(execution, ['id', 'local_id', 'remote_id']) || null,
    routeId,
    routeLabel: getRouteLabel(closure, assignment, execution),
    sellerId,
    sellerName: getSellerNameForDailyClosure(closure, assignment, authProfiles),
    status,
    startedAt: readString(execution, ['started_at']) || null,
    finishedAt: readString(closure, ['closed_at', 'finished_at']) || readString(execution, ['completed_at']) || null,
    closedAt: readString(closure, ['daily_closure_closed_at']) || null,
    syncStatus: readString(closure, ['sync_status'], 'pending'),
    visits: {
      assigned: assignedStores,
      visited: visitedStores,
      pending: pendingStores,
    },
    merchandise: {
      loadDelivered,
      sold,
      changesDelivered,
      changesReceived,
      finalStock,
      expectedFinalStock,
      differences: inventoryDifferences,
      reconciliationPercent: merchandisePercent,
    },
    money: {
      expectedCash,
      registeredPayments,
      credits,
      pendingCollections: Math.max(salesTotal - registeredPayments - credits, 0),
      receivedCash,
      difference: moneyDifference,
      reconciliationPercent: moneyPercent,
    },
    documents: documentStats,
    totals: {
      salesCount: sales.length,
      saleAmount: salesTotal,
      piecesSold: sumBy(saleItems, 'quantity'),
      changedDelivered: sumQuantities(changesDelivered),
      changedReceived: sumQuantities(changesReceived),
      inventoryDifferenceUnits: inventoryDifferences.reduce((total, item) => total + Math.abs(item.quantityDifference ?? 0), 0),
      inventoryDifferenceValue: inventoryDifferences.reduce((total, item) => total + Math.abs(item.estimatedValue ?? 0), 0),
      overallReconciliationPercent: overallPercent,
    },
    differences,
    investigations,
    justification: readClosureJustification(closure),
  };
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

function buildVirtualClosureFromExecution(execution: Record<string, unknown>) {
  const completedAt = readString(execution, ['completed_at']) || nowIso();
  return {
    id: readString(execution, ['route_closure_id']) || createLocalId('route_closure'),
    route_id: readString(execution, ['route_id']),
    route_execution_id: readString(execution, ['id', 'local_id', 'remote_id']),
    seller_load_id: readString(execution, ['seller_load_id']) || null,
    seller_id: readString(execution, ['seller_id']),
    status: 'closed',
    closed_at: completedAt,
    created_at: completedAt,
    updated_at: completedAt,
    sync_status: 'pending',
    is_virtual_daily_closure: true,
  };
}

async function findRouteClosure(routeClosureId: string) {
  const direct = await offlineDb.routeClosures.get(routeClosureId);
  if (direct) return direct as Record<string, unknown>;

  const closures = await offlineDb.routeClosures.toArray() as Array<Record<string, unknown>>;
  return closures.find((closure) => [closure.id, closure.local_id, closure.remote_id].some((value) => String(value ?? '') === routeClosureId)) ?? null;
}

function findExecutionForDailyClosure(closure: Record<string, unknown>, executions: Array<Record<string, unknown>>, routeId: string, sellerId: string) {
  const executionId = readString(closure, ['route_execution_id']);
  const byId = executions.find((execution) => [execution.id, execution.local_id, execution.remote_id].some((value) => value && String(value) === executionId));
  if (byId) return byId;

  return executions.find((execution) => readString(execution, ['route_id']) === routeId && readString(execution, ['seller_id']) === sellerId) ?? null;
}

function findAssignmentForDailyClosure(closure: Record<string, unknown>, assignments: Array<Record<string, unknown>>, routeId: string, sellerId: string) {
  const assignmentId = readString(closure, ['route_assignment_id', 'assignment_id']);
  const byId = assignments.find((assignment) => [assignment.id, assignment.local_id, assignment.remote_id].some((value) => value && String(value) === assignmentId));
  if (byId) return byId;

  return assignments.find((assignment) => readString(assignment, ['route_id']) === routeId && readString(assignment, ['user_id', 'seller_id']) === sellerId) ?? null;
}

async function getProductLookupForClosure() {
  const products = await offlineDb.products.toArray() as Array<Record<string, unknown>>;
  const names = new Map<string, string>();
  const prices = new Map<string, number>();

  for (const product of products) {
    const name = readString(product, ['name', 'description', 'code'], 'Producto');
    const price = readNumber(product, ['sale_price', 'price', 'unit_price', 'public_price'], 0);
    for (const field of ['id', 'local_id', 'remote_id', 'product_id']) {
      const value = readString(product, [field]);
      if (!value) continue;
      names.set(value, name);
      prices.set(value, price);
    }
  }

  return { names, prices };
}

async function getClosureItemsForClosure(closure: Record<string, unknown>) {
  const closureIds = getRecordIdentitySet([closure]);
  const items = await offlineDb.routeClosureItems.toArray() as Array<Record<string, unknown>>;
  return items.filter((item) => closureIds.has(readString(item, ['route_closure_id'])));
}

function filterRouteLoadsForClosure(
  routeLoads: Array<Record<string, unknown>>,
  routeId: string,
  closure: Record<string, unknown>,
  execution: Record<string, unknown> | null,
) {
  const sellerLoadId = readString(closure, ['seller_load_id']) || readString(execution, ['seller_load_id']);
  return routeLoads.filter((load) => {
    const status = readString(load, ['status']).toLowerCase();
    if (status === 'cancelled' || status === 'canceled' || status === 'cancelada') return false;
    if (sellerLoadId && [load.id, load.local_id, load.remote_id].some((value) => value && String(value) === sellerLoadId)) return true;

    const loadRouteId = readString(load, ['route_plan_id', 'route_id', 'load_plan_id']);
    return loadRouteId === routeId;
  });
}

function summarizeProductQuantitiesWithPrice(
  rows: Array<Record<string, unknown>>,
  productNames: Map<string, string>,
  productPrices: Map<string, number>,
  quantityFields: string[],
) {
  const totals = new Map<string, ProductQuantitySummary & { unitPrice: number }>();

  for (const row of rows) {
    const productId = readString(row, ['product_id']);
    if (!productId) continue;

    const quantity = readNumber(row, quantityFields, 0);
    const current = totals.get(productId);
    totals.set(productId, {
      productId,
      productName: productNames.get(productId) ?? readString(row, ['product_name', 'name', 'product_code'], productId),
      quantity: (current?.quantity ?? 0) + quantity,
      unitPrice: current?.unitPrice ?? readNumber(row, ['unit_price', 'price', 'sale_price'], productPrices.get(productId) ?? 0),
    });
  }

  return [...totals.values()]
    .map(({ unitPrice: _unitPrice, ...summary }) => summary)
    .sort((left, right) => left.productName.localeCompare(right.productName));
}

function calculateExpectedFinalStock(
  loadDelivered: ProductQuantitySummary[],
  sold: ProductQuantitySummary[],
  changesDelivered: ProductQuantitySummary[],
  changesReceived: ProductQuantitySummary[],
) {
  const productIds = new Set([
    ...loadDelivered.map((item) => item.productId),
    ...sold.map((item) => item.productId),
    ...changesDelivered.map((item) => item.productId),
    ...changesReceived.map((item) => item.productId),
  ]);
  const rows: ProductQuantitySummary[] = [];

  for (const productId of productIds) {
    const productName =
      loadDelivered.find((item) => item.productId === productId)?.productName ??
      sold.find((item) => item.productId === productId)?.productName ??
      changesDelivered.find((item) => item.productId === productId)?.productName ??
      changesReceived.find((item) => item.productId === productId)?.productName ??
      productId;
    rows.push({
      productId,
      productName,
      quantity:
        getQuantity(loadDelivered, productId) -
        getQuantity(sold, productId) -
        getQuantity(changesDelivered, productId) +
        getQuantity(changesReceived, productId),
    });
  }

  return rows.sort((left, right) => left.productName.localeCompare(right.productName));
}

function calculateInventoryDifferences(expectedFinalStock: ProductQuantitySummary[], finalStock: ProductQuantitySummary[], productPrices: Map<string, number>) {
  const productIds = new Set([...expectedFinalStock.map((item) => item.productId), ...finalStock.map((item) => item.productId)]);
  const differences: DailyClosureDifference[] = [];

  for (const productId of productIds) {
    const expected = getQuantity(expectedFinalStock, productId);
    const counted = getQuantity(finalStock, productId);
    const difference = counted - expected;
    if (difference === 0) continue;

    const productName = expectedFinalStock.find((item) => item.productId === productId)?.productName ?? finalStock.find((item) => item.productId === productId)?.productName ?? productId;
    differences.push({
      type: 'inventory',
      code: difference < 0 ? 'INVENTORY_SHORTAGE' : 'INVENTORY_SURPLUS',
      message: difference < 0 ? `Faltan ${Math.abs(difference)} piezas de ${productName}.` : `Sobran ${difference} piezas de ${productName}.`,
      productId,
      productName,
      quantityDifference: difference,
      estimatedValue: Math.abs(difference) * (productPrices.get(productId) ?? 0),
    });
  }

  return differences;
}

function calculateCashDifferences(expectedCash: number, receivedCash: number): DailyClosureDifference[] {
  const difference = receivedCash - expectedCash;
  if (difference === 0) return [];

  return [{
    type: 'cash',
    code: difference < 0 ? 'CASH_SHORTAGE' : 'CASH_SURPLUS',
    message: difference < 0 ? `Faltan ${formatMoneyForDomain(Math.abs(difference))} en efectivo.` : `Sobran ${formatMoneyForDomain(difference)} en efectivo.`,
    amountDifference: difference,
  }];
}

function calculateDocumentStats(sales: Array<Record<string, unknown>>, payments: Array<Record<string, unknown>>) {
  const remissionCount = sales.filter((sale) => Boolean(sale.seller_flow_remission_printed_at ?? sale.remission_printed_at ?? sale.remission_generated_at)).length;
  const receiptsCount = payments.filter((payment) => Boolean(payment.seller_flow_receipt_printed_at ?? payment.receipt_printed_at ?? payment.paid_at)).length;
  const requiredReceipts = payments.length;
  const missingRemissions = Math.max(sales.length - remissionCount, 0);
  const missingReceipts = Math.max(requiredReceipts - receiptsCount, 0);
  const requiredDocuments = sales.length + requiredReceipts;
  const completedDocuments = remissionCount + receiptsCount;

  return {
    remissions: remissionCount,
    receipts: receiptsCount,
    missingRemissions,
    missingReceipts,
    reconciliationPercent: requiredDocuments > 0 ? clampPercent(Math.round((completedDocuments / requiredDocuments) * 100)) : 100,
  };
}

function calculateOperationalDifferences(
  visits: RouteVisit[],
  documentStats: DailyClosureCandidate['documents'],
  sales: Array<Record<string, unknown>>,
  payments: Array<Record<string, unknown>>,
  routeLoads: Array<Record<string, unknown>>,
): DailyClosureDifference[] {
  const differences: DailyClosureDifference[] = [];
  const pendingVisits = visits.filter((visit) => !['cerrada', 'completed', 'closed', 'completada', 'finalizada'].includes(String(visit.status ?? '').toLowerCase()));
  if (pendingVisits.length > 0) {
    differences.push({
      type: 'operation',
      code: 'PENDING_VISITS',
      message: `Existen ${pendingVisits.length} visitas sin finalizar.`,
      quantityDifference: pendingVisits.length,
    });
  }
  if (documentStats.missingRemissions > 0) {
    differences.push({
      type: 'documents',
      code: 'MISSING_REMISSIONS',
      message: `Faltan ${documentStats.missingRemissions} remisiones impresas o registradas.`,
      quantityDifference: documentStats.missingRemissions,
    });
  }
  if (documentStats.missingReceipts > 0) {
    differences.push({
      type: 'documents',
      code: 'MISSING_RECEIPTS',
      message: `Faltan ${documentStats.missingReceipts} recibos de cobro.`,
      quantityDifference: documentStats.missingReceipts,
    });
  }

  const saleVisitIds = new Set(sales.map((sale) => readString(sale, ['visit_id'])));
  const paymentWithoutSale = payments.filter((payment) => !saleVisitIds.has(readString(payment, ['visit_id'])));
  if (paymentWithoutSale.length > 0) {
    differences.push({
      type: 'documents',
      code: 'PAYMENT_WITHOUT_SALE',
      message: `${paymentWithoutSale.length} cobros no tienen venta asociada en la ruta.`,
      quantityDifference: paymentWithoutSale.length,
    });
  }

  const pendingLoads = routeLoads.filter((load) => !Boolean(load.inventory_applied_at ?? load.received_at) && String(load.status ?? '').toLowerCase() !== 'received');
  if (pendingLoads.length > 0) {
    differences.push({
      type: 'operation',
      code: 'LOAD_NOT_RECEIVED',
      message: `${pendingLoads.length} cargas no tienen recepcion/aplicacion de inventario registrada.`,
      quantityDifference: pendingLoads.length,
    });
  }

  return differences;
}

function buildInvestigations(input: {
  syncQueue: Array<Record<string, unknown>>;
  sales: Array<Record<string, unknown>>;
  payments: Array<Record<string, unknown>>;
  changes: Array<Record<string, unknown>>;
  applicableLoads: Array<Record<string, unknown>>;
  visits: RouteVisit[];
  inventoryDifferences: DailyClosureDifference[];
  documentStats: DailyClosureCandidate['documents'];
}): DailyClosureInvestigation[] {
  const investigations: DailyClosureInvestigation[] = [];
  const pendingSync = input.syncQueue.filter((record) => ['pending', 'error', 'waiting_for_dependency'].includes(readString(record, ['status'])));
  if (pendingSync.length > 0) {
    investigations.push({
      cause: 'Operacion pendiente de sincronizacion',
      evidence: `${pendingSync.length} registros locales aun no llegan a Supabase o estan esperando dependencia.`,
      severity: 'medium',
    });
  }

  const duplicatePayments = countDuplicatePayments(input.payments);
  if (duplicatePayments > 0) {
    investigations.push({
      cause: 'Cobro posiblemente duplicado',
      evidence: `${duplicatePayments} cobros comparten visita, monto y hora aproximada.`,
      severity: 'high',
    });
  }

  const saleVisitIds = new Set(input.sales.map((sale) => readString(sale, ['visit_id'])));
  const changesWithoutSale = input.changes.filter((change) => !saleVisitIds.has(readString(change, ['visit_id'])));
  if (changesWithoutSale.length > 0) {
    investigations.push({
      cause: 'Cambio sin venta asociada',
      evidence: `${changesWithoutSale.length} visitas tienen cambios registrados sin venta.`,
      severity: 'low',
    });
  }

  const remissionWithoutPayment = input.sales.filter((sale) => Boolean(sale.seller_flow_remission_printed_at ?? sale.remission_printed_at) && !input.payments.some((payment) => readString(payment, ['visit_id']) === readString(sale, ['visit_id'])));
  if (remissionWithoutPayment.length > 0) {
    investigations.push({
      cause: 'Remision sin cobro',
      evidence: `${remissionWithoutPayment.length} remisiones impresas no tienen cobro registrado.`,
      severity: 'high',
    });
  }

  const incompleteLoads = input.applicableLoads.filter((load) => !Boolean(load.inventory_applied_at ?? load.received_at));
  if (incompleteLoads.length > 0) {
    investigations.push({
      cause: 'Carga o recepcion incompleta',
      evidence: `${incompleteLoads.length} cargas de la ruta no fueron recibidas completamente.`,
      severity: 'high',
    });
  }

  if (input.inventoryDifferences.length > 0) {
    investigations.push({
      cause: 'Inventario fisico distinto al calculado',
      evidence: `${input.inventoryDifferences.length} productos tienen diferencia entre carga, ventas, cambios y existencia final.`,
      severity: 'high',
    });
  }

  if (input.documentStats.missingReceipts > 0 || input.documentStats.missingRemissions > 0) {
    investigations.push({
      cause: 'Documentos incompletos',
      evidence: `Faltan ${input.documentStats.missingRemissions} remisiones y ${input.documentStats.missingReceipts} recibos.`,
      severity: 'medium',
    });
  }

  return investigations;
}

function getDailyClosureStatus(closure: Record<string, unknown>, differences: DailyClosureDifference[]): DailyClosureStatus {
  const status = readString(closure, ['daily_closure_status', 'operational_closure_status']).toLowerCase();
  if (status === 'closed' || readString(closure, ['daily_closure_closed_at'])) return 'closed';
  const hasJustification = Boolean(readClosureJustification(closure));
  if (differences.length > 0 && !hasJustification) return 'with_differences';
  return 'ready_to_close';
}

function normalizeClosureJustification(input: CloseDailyClosureInput, current: DailyClosureCandidate, hasBlockingDifferences: boolean): DailyClosureJustification | null {
  const reason = input.justification?.reason.trim() ?? '';
  const observations = input.justification?.observations.trim() ?? '';
  if (!hasBlockingDifferences) return current.justification;
  if (!reason || !observations) return null;

  return {
    reason,
    observations,
    userId: input.supervisorId,
    userName: input.supervisorName,
    createdAt: nowIso(),
    quantityDifference: current.totals.inventoryDifferenceUnits,
    amountDifference: input.receivedCash - current.money.expectedCash,
  };
}

function readClosureJustification(closure: Record<string, unknown>): DailyClosureJustification | null {
  const raw = closure.daily_closure_justification;
  if (raw && typeof raw === 'object') return raw as DailyClosureJustification;
  const reason = readString(closure, ['daily_closure_justification_reason']);
  if (!reason) return null;

  return {
    reason,
    observations: readString(closure, ['daily_closure_justification_observations']),
    userId: readString(closure, ['daily_closure_justification_user_id']),
    userName: readString(closure, ['daily_closure_justification_user_name']),
    createdAt: readString(closure, ['daily_closure_justification_created_at']),
    quantityDifference: readNumber(closure, ['daily_closure_justification_quantity']),
    amountDifference: readNumber(closure, ['daily_closure_justification_amount']),
  };
}

function calculateCreditAmount(sales: Array<Record<string, unknown>>, payments: Array<Record<string, unknown>>) {
  const creditSales = sales.filter((sale) => {
    const saleType = readString(sale, ['sale_type', 'payment_type', 'seller_payment_type']).toLowerCase();
    const status = readString(sale, ['status']).toLowerCase();
    return saleType.includes('credito') || saleType.includes('credit') || status.includes('credito') || status.includes('credit');
  });
  if (creditSales.length > 0) return sumBy(creditSales, 'total');

  const saleTotal = sumBy(sales, 'total');
  const paidTotal = sumBy(payments, 'amount');
  return Math.max(saleTotal - paidTotal, 0);
}

function calculateInventoryPercent(loadDelivered: ProductQuantitySummary[], differences: DailyClosureDifference[]) {
  const totalLoaded = Math.max(sumQuantities(loadDelivered), 1);
  const totalDifference = differences.reduce((total, difference) => total + Math.abs(difference.quantityDifference ?? 0), 0);
  return clampPercent(Math.round(100 - (totalDifference / totalLoaded) * 100));
}

function calculateMoneyPercent(expected: number, received: number) {
  if (expected <= 0) return received === 0 ? 100 : 0;
  return clampPercent(Math.round(100 - (Math.abs(received - expected) / expected) * 100));
}

function countDuplicatePayments(payments: Array<Record<string, unknown>>) {
  const signatures = new Map<string, number>();
  for (const payment of payments) {
    const paidAt = readString(payment, ['paid_at', 'created_at']);
    const roundedMinute = paidAt ? paidAt.slice(0, 16) : '';
    const signature = [readString(payment, ['visit_id']), readNumber(payment, ['amount']).toFixed(2), roundedMinute].join('|');
    signatures.set(signature, (signatures.get(signature) ?? 0) + 1);
  }

  return [...signatures.values()].reduce((total, count) => total + Math.max(count - 1, 0), 0);
}

function getRouteLabel(closure: Record<string, unknown>, assignment: Record<string, unknown> | null, execution: Record<string, unknown> | null) {
  const route = readNestedRecord(assignment, 'routes') ?? readNestedRecord(closure, 'routes') ?? readNestedRecord(execution, 'routes');
  const code = readString(route, ['code']) || readString(assignment, ['route_code', 'code']) || readString(closure, ['route_code', 'code']);
  const name = readString(route, ['name']) || readString(assignment, ['route_name', 'name']) || readString(closure, ['route_name', 'name']);
  return [code, name].filter(Boolean).join(' - ') || readString(closure, ['route_id'], 'Ruta sin nombre');
}

function getSellerNameForDailyClosure(closure: Record<string, unknown>, assignment: Record<string, unknown> | null, authProfiles: Array<Record<string, unknown>>) {
  const sellerId = readString(closure, ['seller_id']) || readString(assignment, ['user_id', 'seller_id']);
  const authProfile = authProfiles.find((profile) => readString(profile, ['user_id']) === sellerId);
  const profile = readNestedRecord(authProfile, 'profile');
  return (
    readString(profile, ['full_name', 'display_name', 'email']) ||
    readString(closure, ['seller_name', 'sellerName', 'full_name', 'display_name']) ||
    readString(assignment, ['seller_name', 'sellerName', 'full_name', 'display_name']) ||
    sellerId ||
    'Vendedor sin nombre'
  );
}

function countCompletedVisits(visits: RouteVisit[]) {
  return visits.filter((visit) => ['cerrada', 'completed', 'closed', 'completada', 'finalizada'].includes(String(visit.status ?? '').toLowerCase())).length;
}

function getQuantity(rows: ProductQuantitySummary[], productId: string) {
  return rows.find((item) => item.productId === productId)?.quantity ?? 0;
}

function sumQuantities(rows: ProductQuantitySummary[]) {
  return rows.reduce((total, row) => total + Number(row.quantity ?? 0), 0);
}

function readString(record: Record<string, unknown> | null | undefined, keys: string[], fallback = '') {
  if (!record) return fallback;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return fallback;
}

function readNumber(record: Record<string, unknown> | null | undefined, keys: string[], fallback = 0) {
  if (!record) return fallback;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string') {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return fallback;
}

function readNestedRecord(record: Record<string, unknown> | null | undefined, key: string) {
  const value = record?.[key];
  if (Array.isArray(value)) return (value[0] as Record<string, unknown> | undefined) ?? null;
  if (value && typeof value === 'object') return value as Record<string, unknown>;
  return null;
}

function getSortTimestamp(value: string | null) {
  if (!value) return 0;
  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function clampPercent(value: number) {
  return Math.max(0, Math.min(100, value));
}

function formatMoneyForDomain(value: number) {
  return value.toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });
}
