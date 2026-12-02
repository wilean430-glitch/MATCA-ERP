import { assertJourneyVisitsReady } from '@/lib/offline/journeyClosePreflight';
import { journeyClosureTotals } from '@/domain/routes/journeyClosureTotals';
import { readLiquidationReadiness, assertLiquidationReadiness } from '@/domain/routes/liquidationPreflight';
import { liquidationJourneyPeriod, liquidationPeriodVisits } from '@/domain/routes/liquidationLedger';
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
import { canonicalCommercialRows, isInJourneyPeriod, latestJourney } from '@/domain/seller-operation/journeyPeriod';
import { finishSellerJourney, getSellerJourneys } from '@/lib/offline/localJourneyRepository';
import { registerLocalRouteReception, registerAndCloseLocalRouteReception } from '@/lib/offline/localRouteReceptionRepository';
import type { RegisterRouteReceptionInput } from '@/domain/routes/routeReceptionTypes';
import { confirmedLiquidationMoney, liquidationCashDifference, type LiquidationMoney } from '@/domain/routes/liquidationMoney';
import { getLocalLiquidationMoney } from '@/lib/offline/localLiquidationMoney';
import { getLocalLiquidationInventory } from '@/lib/offline/localLiquidationInventory';
import { getLocalLiquidationLedger } from '@/lib/offline/localLiquidationLedger';
import { validateLiquidationCounts } from '@/domain/routes/liquidationInventory';
import { isTechnicalLiquidationBlock, requiresLiquidationJustification } from '@/domain/routes/liquidationIssues';
import { readLiquidationSnapshot } from '@/domain/routes/liquidationSnapshot';
import { buildJourneyManifest, getJourneyManifestIssue, journeyManifestTables } from '@/lib/offline/journeyManifest';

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
    stockBasis?: 'received-load-v1' | 'audited-seller-ledger-v1' | 'submitted-close-v1';
    loadDelivered: ProductQuantitySummary[];
    sold: ProductQuantitySummary[];
    changesDelivered: ProductQuantitySummary[];
    changesReceived: ProductQuantitySummary[];
    finalStock: ProductQuantitySummary[];
    expectedFinalStock: ProductQuantitySummary[];
    differences: DailyClosureDifference[];
    reconciliationPercent: number;
  };
  money: LiquidationMoney & {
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

export async function getSellerRouteClosureDraft(sellerId: string, operatorId?: string | null): Promise<SellerRouteClosureDraft | null> {
  const execution = await getActiveExecutionForClosure(sellerId, operatorId);
  if (!execution || execution.status !== 'active') return null;

  const [assignment, stops, allVisits] = await Promise.all([
    getAssignmentForExecution(sellerId, execution.route_id, operatorId ?? execution.operator_id ?? null),
    getRouteStopsOfflineFirst(execution.route_id),
    getRouteVisitsOfflineFirst(execution.route_id, sellerId),
  ]);
  const visits = allVisits.filter(visit => isInJourneyPeriod(visit.arrival_at ?? visit.created_at, {
    seller_id: sellerId, started_at: execution.started_at ?? '', status: 'active',
  }));
  const productNames = await getProductNameMap();
  const journey = latestJourney(await getSellerJourneys(sellerId));
  const journeyVisits = journey ? (await offlineDb.visits.where('seller_id').equals(sellerId).toArray())
    .filter(visit => isInJourneyPeriod(String(visit.arrival_at ?? visit.created_at ?? ''), journey)) : visits;
  const routeVisitIds = getRecordIdentitySet(journeyVisits as unknown as Record<string, unknown>[]);
  const moneyContext = await getLocalLiquidationMoney(sellerId, routeVisitIds, journey, operatorId ?? execution.operator_id);
  const routeSaleRows = moneyContext.sales;
  const routeSaleIds = getRecordIdentitySet(routeSaleRows);
  const [saleItems, changes, inventory] = await Promise.all([
    getRouteSaleItems(routeSaleIds),
    getRouteChanges(routeVisitIds),
    getLocalInventoryForSeller(sellerId, operatorId ?? execution.operator_id ?? null),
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
      totalSold: moneyContext.money.salesAmount,
      totalCollected: moneyContext.money.registeredPayments,
      piecesSold: sumBy(saleItems, 'quantity'),
    },
    changes: {
      delivered: summarizeProductQuantities(changeItems.filter((item) => item.direction === 'delivered'), productNames),
      received: summarizeProductQuantities(changeItems.filter((item) => item.direction === 'received'), productNames),
    },
    inventory: summarizeProductQuantities(inventory, productNames),
  };
}

export async function finalizeSellerRoute(draft: SellerRouteClosureDraft, observations: string, expectedJourneyId?: string) {
  if (draft.execution.status !== 'active') {
    throw new Error('La ruta ya fue finalizada.');
  }

  const closedAt = nowIso();
  const journey = latestJourney(await getSellerJourneys(draft.execution.seller_id));
  if (expectedJourneyId && (journey?.id !== expectedJourneyId || journey.status !== 'active')) {
    throw new Error('La jornada cambió. Actualiza el resumen antes de cerrarla.');
  }
  const load = await offlineDb.routeLoads.get(String(draft.execution.seller_load_id ?? ''));
  // Fixed routes can operate without a daily plan. A route ID is not a plan ID.
  const resolvedRoutePlanId = load?.route_plan_id ?? null;
  const operatorId = draft.assignment?.routes?.owner_operator_id ?? draft.execution.operator_id ?? null;
  await assertJourneyVisitsReady(journey ?? null, operatorId);
  const sellerLoadId = await getSellerLoadIdForClosure(draft, String(resolvedRoutePlanId ?? ''), draft.execution.seller_id);

  const routeClosurePayload = {
    route_id: draft.execution.route_id,
    route_plan_id: resolvedRoutePlanId,
    journey_id: journey?.id ?? null,
    route_execution_id: draft.execution.id,
    seller_load_id: sellerLoadId ?? null,
    seller_id: draft.execution.seller_id,
    operator_id: operatorId,
    status: 'closed',
    started_at: journey?.started_at ?? draft.startedAt ?? closedAt,
    submitted_at: closedAt,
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

  const routeClosure = await offlineDb.transaction('rw', [offlineDb.routeClosures, offlineDb.routeClosureItems, offlineDb.routeExecutions, offlineDb.sellerJourneys, offlineDb.inventory, offlineDb.products, offlineDb.operatorProducts, ...journeyManifestTables], async () => {
  const existing = await offlineDb.routeClosures.where('route_execution_id').equals(draft.execution.id).first();
  if (existing) {
    // Repeating a completed close must preserve its original timestamp and totals.
    const execution = await offlineDb.routeExecutions.get(draft.execution.id);
    if (execution?.status === 'completed') return existing;
  }
  const currentJourney = latestJourney(await getSellerJourneys(draft.execution.seller_id));
  if (journey?.id && (currentJourney?.id !== journey.id || currentJourney.status !== 'active'
    || currentJourney.started_at !== journey.started_at)) {
    throw new Error('La jornada cambió durante el cierre. Actualiza el resumen antes de reintentar.');
  }
  const syncManifest = await buildJourneyManifest(routeClosurePayload);
  if (syncManifest.visits.some(visit => !['cerrada', 'completada'].includes(String(visit[2])) || visit[3] !== 'FINALIZADA')) {
    throw new Error('Hay visitas iniciadas sin finalizar. Termina esas visitas antes de cerrar la jornada; tus datos siguen guardados.');
  }
  const inventory = await getLocalInventoryForSeller(draft.execution.seller_id, operatorId, false);
  if (inventory.some(row => !Number.isSafeInteger(Number(row.quantity)) || Number(row.quantity) < 0)) {
    throw new Error('El inventario necesita revisión antes de terminar. No se cambiaron cantidades.');
  }
  const stockedProducts = new Set(inventory.map(row => String(row.product_id)));
  if ([...syncManifest.saleItems, ...syncManifest.changeItems].some(row => !stockedProducts.has(String(row[1])))) {
    throw new Error('Falta confirmar el inventario de un producto utilizado. Sincroniza antes de terminar; no se asumió que quedaban cero piezas.');
  }
  const closure = await saveLocalRouteClosure({ ...routeClosurePayload, ...journeyClosureTotals(syncManifest), sync_manifest: syncManifest });

  for (const item of inventory) {
    await saveLocalRouteClosureItem({
      route_closure_id: closure.id,
      product_id: item.product_id,
      quantity: Number(item.quantity),
      expected_quantity: Number(item.quantity),
      counted_quantity: null,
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
  await finishSellerJourney(draft.execution.seller_id, closedAt, journey?.id);
  return closure;
  });

  void processSyncQueue();
  return routeClosure;
}

export async function getDailyClosureCandidatesForSupervisor(closureId?: string, localOnly = false): Promise<DailyClosureCandidate[]> {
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

  const sourceClosures = dedupeDailyClosureSources([
    ...canonicalCommercialRows(closures),
    ...closedExecutions
      .filter((execution) => ![execution.id, execution.local_id, execution.remote_id].some(id => id && closureByExecutionId.has(String(id))))
      .map((execution) => buildVirtualClosureFromExecution(execution)),
  ]);

  const selected = closureId ? sourceClosures.filter(closure =>
    [closure.id, closure.local_id, closure.remote_id].some(id => id && String(id) === closureId)) : sourceClosures;
  const candidates = await Promise.all(selected.map((closure) => buildDailyClosureCandidate(closure, executions, localOnly)));
  return candidates
    .filter((candidate): candidate is DailyClosureCandidate => Boolean(candidate))
    .sort((left, right) => getSortTimestamp(right.finishedAt ?? right.closedAt) - getSortTimestamp(left.finishedAt ?? left.closedAt));
}

function dedupeDailyClosureSources(closures: Array<Record<string, unknown>>) {
  const byBusinessKey = new Map<string, Record<string, unknown>>();

  for (const closure of closures) {
    const key = getDailyClosureBusinessKey(closure);
    const existing = byBusinessKey.get(key);
    if (!existing || getSortTimestamp(readString(closure, ['daily_closure_closed_at', 'received_at', 'closed_at', 'updated_at', 'created_at'])) >= getSortTimestamp(readString(existing, ['daily_closure_closed_at', 'received_at', 'closed_at', 'updated_at', 'created_at']))) {
      byBusinessKey.set(key, closure);
    }
  }

  return [...byBusinessKey.values()];
}

function getDailyClosureBusinessKey(closure: Record<string, unknown>) {
  const journeyId = readString(closure, ['journey_id']);
  if (journeyId) return `journey:${journeyId}`;
  const executionId = readString(closure, ['route_execution_id']);
  if (executionId) return `execution:${executionId}`;

  return [
    'route',
    readString(closure, ['route_id']),
    readString(closure, ['seller_id']),
    readString(closure, ['operator_id']),
    readString(closure, ['closed_at', 'created_at']).slice(0, 10),
  ].join(':');
}

export async function closeDailyClosure(input: CloseDailyClosureInput, reception?: RegisterRouteReceptionInput): Promise<DailyClosureCandidate> {
  if (!Number.isFinite(input.receivedCash) || input.receivedCash < 0) throw new Error('El dinero recibido no es valido.');
  liquidationCashDifference(0, input.receivedCash);
  if (reception && (reception.route_closure_id !== input.closureId || reception.supervisor_id !== input.supervisorId
    || reception.cash_received !== input.receivedCash)) throw new Error('La recepcion no coincide con el cierre financiero.');
  // Closing uses the complete local snapshot already reviewed in the wizard.
  // Network refresh and unrelated historical journeys must not delay this write.
  const candidates = await getDailyClosureCandidatesForSupervisor(input.closureId, true);
  const current = candidates[0];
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
    if (current.money.receivedCash !== input.receivedCash) throw new Error('La liquidacion ya fue cerrada con otro importe.');
    if (reception) await registerLocalRouteReception(reception);
    return current;
  }
  const expectedStock = await getLocalLiquidationInventory(baseClosure);
  const technicalIssues = current.differences.filter(isTechnicalLiquidationBlock);
  if (technicalIssues.length) throw new Error(`Falta revisar datos antes de cerrar: ${technicalIssues.map(issue => issue.message).join(' ')} Sincroniza y revisa el origen; una observacion no sustituye los datos faltantes.`);

  if (reception && liquidationCashDifference(current.money.expectedCash, reception.cash_expected) !== 0) {
    throw new Error('El efectivo esperado cambio desde que abriste la liquidacion. Revisa el desglose actualizado antes de cerrar; no se guardo otro importe.');
  }
  if (Number(baseClosure.total_sold ?? 0) > 0 && current.totals.salesCount === 0) {
    throw new Error('Falta descargar las ventas de esta jornada. Sincroniza antes de confirmar el dinero; no se trato como una jornada sin ventas.');
  }

  if (reception) validateLiquidationCounts(expectedStock, reception.items);
  if (!baseClosure.sync_manifest && current.merchandise.loadDelivered.length) {
    const computed = new Map(current.merchandise.expectedFinalStock.map(row => [row.productId, row.quantity]));
    if (expectedStock.some(row => row.quantity !== (computed.get(row.productId) ?? 0))
      || current.merchandise.expectedFinalStock.some(row => row.quantity !== (expectedStock.find(item => item.productId === row.productId)?.quantity ?? 0))) {
      throw new Error('La carga, las ventas y el cierre no coinciden. Sincroniza y revisa el inventario esperado; una observacion no sustituye los datos faltantes.');
    }
  }
  const finalStock = reception ? reception.items.map(item => ({
    productId: item.product_id,
    productName: current.merchandise.finalStock.find(row => row.productId === item.product_id)?.productName
      ?? current.merchandise.expectedFinalStock.find(row => row.productId === item.product_id)?.productName ?? item.product_id,
    quantity: item.received_quantity,
  })) : current.merchandise.finalStock;
  const productPrices = (await getProductLookupForClosure()).prices;
  const expectedFinalStock = expectedStock.map(row => ({ ...row,
    productName: current.merchandise.expectedFinalStock.find(item => item.productId === row.productId)?.productName
      ?? finalStock.find(item => item.productId === row.productId)?.productName ?? row.productId }));
  const inventoryDifferences = calculateInventoryDifferences(expectedFinalStock, finalStock, productPrices);
  const merchandise = { ...current.merchandise, expectedFinalStock, finalStock, differences: inventoryDifferences,
    reconciliationPercent: calculateInventoryPercent(current.merchandise.loadDelivered, inventoryDifferences) };
  const totals = { ...current.totals,
    inventoryDifferenceUnits: inventoryDifferences.reduce((sum, row) => sum + Math.abs(row.quantityDifference ?? 0), 0),
    inventoryDifferenceValue: inventoryDifferences.reduce((sum, row) => sum + Math.abs(row.estimatedValue ?? 0), 0),
    overallReconciliationPercent: Math.round((merchandise.reconciliationPercent
      + calculateMoneyPercent(current.money.expectedCash, input.receivedCash) + current.documents.reconciliationPercent) / 3),
  };
  const effectiveDifferences = [
    ...current.differences.filter((difference) => difference.type !== 'cash' && difference.type !== 'inventory'),
    ...inventoryDifferences,
    ...calculateCashDifferences(current.money.expectedCash, input.receivedCash),
  ];
  const blockingDifferences = getBlockingClosureDifferences(effectiveDifferences);
  const hasBlockingDifferences = blockingDifferences.length > 0;
  const justification = normalizeClosureJustification(input, { ...current, totals }, hasBlockingDifferences);
  if (hasBlockingDifferences && !justification) {
    throw new Error('Para cerrar con diferencias es obligatorio registrar una justificacion.');
  }
  if (!reception) throw new Error('Falta el conteo fisico. Abre la liquidacion y revisa todos los productos antes de cerrar.');

  const readiness = await readLiquidationReadiness(baseClosure);
  assertLiquidationReadiness(readiness, baseClosure, expectedStock, current.money.expectedCash);

  const now = nowIso();
  const snapshot = {
    journeyManifest: baseClosure.sync_manifest ?? null,
    identity: {closureId:current.closureId, routeExecutionId:current.routeExecutionId, routeId:current.routeId,
      routeLabel:current.routeLabel, sellerId:current.sellerId, sellerName:current.sellerName,
      startedAt:current.startedAt, finishedAt:current.finishedAt},
    visits: current.visits,
    issuePolicy: 'separated-v1',
    inventoryContract: 'physical-count-v3',
    reconciliationContract: 'journey-reconciliation-v1',
    generatedAt: now,
    receivedCash: input.receivedCash,
    merchandise,
    money: {
      ...current.money,
      receivedCash: input.receivedCash,
      difference: liquidationCashDifference(current.money.expectedCash, input.receivedCash),
      reconciliationPercent: calculateMoneyPercent(current.money.expectedCash, input.receivedCash),
    },
    documents: current.documents,
    differences: effectiveDifferences,
    investigations: current.investigations,
    totals,
    closedBy: {
      userId: input.supervisorId,
      userName: input.supervisorName,
    },
    justification,
  };

  const closePayload = {
    ...baseClosure,
    id: current.closureId,
    server_updated_at: readiness.version,
    operational_closure_status: 'closed',
    daily_closure_status: 'closed',
    daily_closure_closed_at: now,
    daily_closure_closed_by: input.supervisorId,
    daily_closure_closed_by_name: input.supervisorName,
    daily_closure_received_cash: input.receivedCash,
    daily_closure_cash_difference: liquidationCashDifference(current.money.expectedCash, input.receivedCash),
    daily_closure_justification: justification,
    daily_closure_snapshot: snapshot,
    status: 'closed',
    updated_at: now,
  };
  await registerAndCloseLocalRouteReception(reception, closePayload);

  void processSyncQueue().catch(error => console.warn('[routeClosure] saved locally; sync pending', error));
  return {
    ...current, status: 'closed', closedAt: now, syncStatus: 'pending', justification,
    merchandise, totals,
    money: snapshot.money, differences: effectiveDifferences,
  };
}

async function buildDailyClosureCandidate(closure: Record<string, unknown>, executions: Array<Record<string, unknown>>, localOnly = false): Promise<DailyClosureCandidate | null> {
  const routeId = readString(closure, ['route_id']);
  const sellerId = readString(closure, ['seller_id']);
  if (!sellerId || (!routeId && !readString(closure, ['journey_id']))) return null;
  const frozen = readLiquidationSnapshot(closure);
  const identity = (closure.daily_closure_snapshot as {identity?: Partial<DailyClosureCandidate>} | undefined)?.identity;
  if (frozen && identity?.closureId && (identity.routeId ?? '') === routeId && identity.sellerId === sellerId && frozen.visits) {
    return {...identity, ...frozen, status:'closed', closedAt:String(closure.daily_closure_closed_at ?? ''),
      syncStatus:String(closure.sync_status ?? 'pending')} as DailyClosureCandidate;
  }

  const execution = findExecutionForDailyClosure(closure, executions, routeId, sellerId);
  const [assignments, stops, routeVisits, productLookup, authProfiles, routeLoads, routeReceptions, closureItems] = await Promise.all([
    offlineDb.routeAssignments.toArray() as Promise<Array<Record<string, unknown>>>,
    routeId ? getRouteStopsOfflineFirst(routeId, new Date(String(execution?.started_at ?? closure.started_at ?? Date.now())), localOnly).catch(() => []) : Promise.resolve([]),
    routeId ? getRouteVisitsOfflineFirst(routeId, sellerId, localOnly).catch(() => []) : Promise.resolve([]),
    getProductLookupForClosure(),
    offlineDb.authProfiles.toArray() as Promise<Array<Record<string, unknown>>>,
    offlineDb.routeLoads.where('seller_id').equals(sellerId).toArray() as Promise<Array<Record<string, unknown>>>,
    getRouteReceptionsForClosure(closure),
    getClosureItemsForClosure(closure),
  ]);
  const journeyId = readString(closure, ['journey_id']);
  const journey = journeyId ? (await getSellerJourneys(sellerId)).find(row =>
    [row.id, row.local_id, row.remote_id].some(id => String(id ?? '') === journeyId)) : null;
  const operatorId = readString(closure, ['operator_id']) || readString(execution, ['operator_id']);
  const moneyPeriod = liquidationJourneyPeriod(closure, execution, journey ?? null);
  const visitSource = moneyPeriod ? await offlineDb.visits.where('seller_id').equals(sellerId).toArray() : routeVisits;
  const visits = liquidationPeriodVisits(visitSource as unknown as Array<Record<string,unknown>>, closure, moneyPeriod, operatorId) as unknown as RouteVisit[];
  const assignment = findAssignmentForDailyClosure(closure, assignments, routeId, sellerId);
  const visitIds = getRouteVisitIdentitySet(visits);
  const moneyContext = await getLocalLiquidationMoney(sellerId, visitIds, moneyPeriod, operatorId);
  const { sales, payments } = moneyContext;
  const saleIds = getRecordIdentitySet(sales);
  const [saleItems, changes, inventory, syncQueue] = await Promise.all([
    getRouteSaleItems(saleIds),
    getRouteChanges(visitIds),
    getLocalInventoryForSeller(sellerId, operatorId, !localOnly),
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
  const lastReception = routeReceptions.sort((left, right) => getSortTimestamp(readString(right, ['received_at'])) - getSortTimestamp(readString(left, ['received_at'])))[0] ?? null;
  const routeReceptionItems = lastReception ? await getRouteReceptionItemsForReception(lastReception) : [];
  const finalStockSource = routeReceptionItems.length > 0 ? routeReceptionItems : closureItems.length > 0 ? closureItems : (inventory as unknown as Array<Record<string, unknown>>);
  let loadDelivered = summarizeProductQuantitiesWithPrice(routeLoadItems, productNames, productPrices, ['received_quantity', 'loaded_quantity', 'quantity', 'planned_quantity', 'expected_quantity']);
  const adjustedLedger = !frozen ? await getLocalLiquidationLedger(closure, visitIds) : null;
  if (adjustedLedger) loadDelivered = adjustedLedger.available.map(row => ({...row,productName:productNames.get(row.productId)??row.productId}));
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
  const finalStock = summarizeProductQuantitiesWithPrice(finalStockSource, productNames, productPrices, ['received_quantity', 'quantity', 'remaining_quantity', 'expected_quantity']);
  const submittedStock = Boolean(closure.journey_id && closure.sync_manifest);
  const expectedFinalStock = submittedStock
    ? (await getLocalLiquidationInventory(closure)).map(row => ({...row,
      productName:productNames.get(row.productId) ?? row.productId, unitPrice:productPrices.get(row.productId) ?? 0}))
    : calculateExpectedFinalStock(loadDelivered, sold, changesDelivered, changesReceived);
  const ledgerMismatch = adjustedLedger && [...new Set([...expectedFinalStock.map(row=>row.productId),...adjustedLedger.expected.map(row=>row.productId)])]
    .some(id=>(expectedFinalStock.find(row=>row.productId===id)?.quantity??0)!==(adjustedLedger.expected.find(row=>row.productId===id)?.quantity??0));
  const inventoryDifferences = hasBalancedReceptionInventory(routeReceptionItems)
    ? []
    : calculateInventoryDifferences(expectedFinalStock, finalStock, productPrices);
  const money = confirmedLiquidationMoney(moneyContext.money, closure, lastReception);
  const salesTotal = money.salesAmount;
  const { registeredPayments, credits, expectedCash } = money;
  const receivedCash = readNumber(lastReception, ['cash_received'], readNumber(closure, ['daily_closure_received_cash'], money.cashPayments));
  const moneyDifference = liquidationCashDifference(expectedCash, receivedCash);
  const documentStats = calculateDocumentStats(sales, payments);
  const operationalDifferences = calculateOperationalDifferences(visits, documentStats, moneyContext.knownSales, payments, applicableLoads);
  const differences = [
    ...inventoryDifferences,
    ...calculateCashDifferences(expectedCash, receivedCash),
    ...operationalDifferences,
  ];
  const manifestIssue = await getJourneyManifestIssue(closure);
  if (manifestIssue) differences.push(manifestIssue);
  if (ledgerMismatch) differences.push({type:'sync',code:'JOURNEY_DATA_INCOMPLETE',message:'Las ventas o cambios de esta jornada no coinciden con sus movimientos de inventario. Actualiza el equipo y revisa los registros; no se sustituyeron cantidades.'});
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
    startedAt: moneyPeriod?.started_at || readString(closure, ['started_at']) || readString(execution, ['started_at']) || null,
    finishedAt: readString(closure, ['closed_at', 'finished_at']) || readString(execution, ['completed_at']) || null,
    closedAt: readString(closure, ['daily_closure_closed_at']) || null,
    syncStatus: readString(closure, ['sync_status'], 'pending'),
    visits: {
      assigned: assignedStores,
      visited: visitedStores,
      pending: pendingStores,
    },
    merchandise: {
      stockBasis: adjustedLedger?.basis ?? (submittedStock ? 'submitted-close-v1' : 'received-load-v1'),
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
      ...money,
      expectedCash,
      registeredPayments,
      credits,
      pendingCollections: money.pendingCollections,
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
    ...frozen,
  };
}

async function getSellerLoadIdForClosure(draft: SellerRouteClosureDraft, routePlanId: string, sellerId: string) {
  const executionSellerLoadId = readStringField(draft.execution, 'seller_load_id');
  if (executionSellerLoadId) return executionSellerLoadId;

  const assignmentSellerLoadId = readStringField(draft.assignment, 'seller_load_id');
  if (assignmentSellerLoadId) return assignmentSellerLoadId;

  if (routePlanId) return resolveSellerLoadId(routePlanId, sellerId);
  // An unrelated open load may belong to another route, day or operator.
  // No-load journeys use their manifest instead of borrowing that load.
  return null;
}

function readStringField(record: unknown, field: string) {
  if (!record || typeof record !== 'object') return null;

  const value = (record as Record<string, unknown>)[field];
  return typeof value === 'string' && value.trim() ? value : null;
}

async function getActiveExecutionForClosure(sellerId: string, operatorId?: string | null) {
  return getActiveSellerRouteExecutionOfflineFirst(sellerId, operatorId ?? null);
}

async function getAssignmentForExecution(sellerId: string, routeId: string, operatorId?: string | null) {
  const activeAssignment = await getRouteAssignmentOfflineFirst(sellerId, operatorId ?? null).catch(() => null);
  if (activeAssignment?.route_id === routeId) return activeAssignment;

  return (await getCachedRouteAssignmentForRoute(
    sellerId,
    routeId,
    operatorId ? [operatorId] : [],
  )) as unknown as RouteAssignment | null;
}

async function getProductNameMap() {
  const products = (await offlineDb.products.toArray()) as Array<Record<string, unknown>>;
  return new Map(products.map((product) => [String(product.id ?? product.local_id), String(product.name ?? product.code ?? product.id ?? 'Producto')]));
}

async function getRouteSaleItems(saleIds: Set<string>) {
  const rows = (await offlineDb.saleItems.toArray()) as Array<Record<string, unknown>>;
  return canonicalCommercialRows(rows).filter((item) => saleIds.has(String(item.sale_id ?? '')));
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
    operator_id: readString(execution, ['operator_id']) || null,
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
  if (!routeId || (closure.journey_id && !closure.route_execution_id)) return null;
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
  return dedupeProductRowsByLatest(items.filter((item) => closureIds.has(readString(item, ['route_closure_id']))));
}

async function getRouteReceptionsForClosure(closure: Record<string, unknown>) {
  const closureIds = getRecordIdentitySet([closure]);
  const receptionId = readString(closure, ['reception_id']);
  const receptions = await offlineDb.routeReceptions.toArray() as Array<Record<string, unknown>>;

  return receptions.filter((reception) => {
    const receptionClosureId = readString(reception, ['route_closure_id']);
    if (closureIds.has(receptionClosureId)) return true;
    if (!receptionId) return false;

    return [reception.id, reception.local_id, reception.remote_id].some((value) => value && String(value) === receptionId);
  });
}

async function getRouteReceptionItemsForReception(reception: Record<string, unknown>) {
  const receptionIds = getRecordIdentitySet([reception]);
  const items = await offlineDb.routeReceptionItems.toArray() as Array<Record<string, unknown>>;
  return dedupeProductRowsByLatest(items.filter((item) => receptionIds.has(readString(item, ['route_reception_id']))));
}

function dedupeProductRowsByLatest(rows: Array<Record<string, unknown>>) {
  const byProduct = new Map<string, Record<string, unknown>>();

  for (const row of rows) {
    const productId = readString(row, ['product_id']);
    if (!productId) continue;

    const existing = byProduct.get(productId);
    if (!existing || getSortTimestamp(readString(row, ['updated_at', 'updated_offline_at', 'created_at', 'created_offline_at'])) >= getSortTimestamp(readString(existing, ['updated_at', 'updated_offline_at', 'created_at', 'created_offline_at']))) {
      byProduct.set(productId, row);
    }
  }

  return [...byProduct.values()];
}

function hasBalancedReceptionInventory(receptionItems: Array<Record<string, unknown>>) {
  return receptionItems.length > 0 && receptionItems.every((item) => {
    const expected = readNumber(item, ['expected_quantity']);
    const received = readNumber(item, ['received_quantity']);
    return expected === received;
  });
}

function filterRouteLoadsForClosure(
  routeLoads: Array<Record<string, unknown>>,
  routeId: string,
  closure: Record<string, unknown>,
  execution: Record<string, unknown> | null,
) {
  const sellerLoadId = readString(closure, ['seller_load_id']) || readString(execution, ['seller_load_id']);
  if (closure.journey_id && !sellerLoadId && !closure.route_execution_id) return [];
  const activeLoads = routeLoads.filter((load) => {
    const status = readString(load, ['status']).toLowerCase();
    if (status === 'cancelled' || status === 'canceled' || status === 'cancelada') return false;
    if (sellerLoadId && [load.id, load.local_id, load.remote_id].some((value) => value && String(value) === sellerLoadId)) return true;

    const loadRouteId = readString(load, ['route_plan_id', 'route_id', 'load_plan_id']);
    return loadRouteId === routeId;
  });
  if (sellerLoadId) return activeLoads.filter((load) => [load.id, load.local_id, load.remote_id].some((value) => value && String(value) === sellerLoadId));

  const closureTime = getSortTimestamp(readString(closure, ['closed_at', 'finished_at', 'completed_at', 'created_at']));
  const operatorId = readString(closure, ['operator_id']) || readString(execution, ['operator_id']);
  const candidates = activeLoads
    .filter((load) => !operatorId || !readString(load, ['operator_id']) || readString(load, ['operator_id']) === operatorId)
    .filter((load) => {
      const loadTime = getSortTimestamp(readString(load, ['received_at', 'loaded_at', 'updated_at', 'created_at', 'updated_offline_at', 'created_offline_at']));
      return closureTime <= 0 || loadTime <= closureTime;
    })
    .sort((left, right) => getSortTimestamp(readString(right, ['received_at', 'loaded_at', 'updated_at', 'created_at', 'updated_offline_at', 'created_offline_at'])) - getSortTimestamp(readString(left, ['received_at', 'loaded_at', 'updated_at', 'created_at', 'updated_offline_at', 'created_offline_at'])));

  return candidates.slice(0, 1);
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
  const difference = liquidationCashDifference(expectedCash, receivedCash);
  if (difference === 0) return [];

  return [{
    type: 'cash',
    code: difference < 0 ? 'CASH_SHORTAGE' : 'CASH_SURPLUS',
    message: difference < 0 ? `Faltan ${formatMoneyForDomain(Math.abs(difference))} en efectivo.` : `Sobran ${formatMoneyForDomain(difference)} en efectivo.`,
    amountDifference: difference,
  }];
}

function calculateDocumentStats(sales: Array<Record<string, unknown>>, payments: Array<Record<string, unknown>>) {
  const remissionCount = sales.filter(hasPrintedRemission).length;
  const salesWithPrintedReceipt = new Set(
    sales
      .filter(hasPrintedReceipt)
      .map((sale) => readString(sale, ['visit_id']))
      .filter(Boolean),
  );
  const receiptsCount = payments.filter((payment) =>
    hasPrintedReceipt(payment) || Boolean(payment.paid_at) || salesWithPrintedReceipt.has(readString(payment, ['visit_id'])),
  ).length;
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

function hasPrintedRemission(record: Record<string, unknown>) {
  return Boolean(
    record.seller_flow_remission_printed_at ??
      record.remission_printed_at ??
      record.remission_generated_at ??
      record.seller_flow_remission_hash ??
      record.remission_hash ??
      record.remission_number,
  );
}

function hasPrintedReceipt(record: Record<string, unknown>) {
  return Boolean(
    record.seller_flow_receipt_printed_at ??
      record.receipt_printed_at ??
      record.receipt_generated_at ??
      record.seller_flow_receipt_hash ??
      record.receipt_hash ??
      record.receipt_number,
  );
}

function calculateOperationalDifferences(
  visits: RouteVisit[],
  documentStats: DailyClosureCandidate['documents'],
  sales: Array<Record<string, unknown>>,
  payments: Array<Record<string, unknown>>,
  routeLoads: Array<Record<string, unknown>>,
): DailyClosureDifference[] {
  const differences: DailyClosureDifference[] = [];
  const pendingVisits = visits.filter((visit) => !isFinishedRouteVisit(visit));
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
      message: `${documentStats.missingRemissions} remisiones aun sin confirmacion de impresion sincronizada.`,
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

  const remissionWithoutPayment = input.sales.filter((sale) => hasPrintedRemission(sale) && !input.payments.some((payment) => readString(payment, ['visit_id']) === readString(sale, ['visit_id'])));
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
  if (differences.some(isTechnicalLiquidationBlock)) return 'with_differences';
  const hasJustification = Boolean(readClosureJustification(closure));
  if (getBlockingClosureDifferences(differences).length > 0 && !hasJustification) return 'with_differences';
  return 'ready_to_close';
}

function getBlockingClosureDifferences(differences: DailyClosureDifference[]) {
  return differences.filter(requiresLiquidationJustification);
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
    amountDifference: liquidationCashDifference(current.money.expectedCash, input.receivedCash),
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
  if (!closure.route_id && closure.journey_id) return 'Recorrido extra · Sin ruta fija';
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
  return visits.filter(isFinishedRouteVisit).length;
}

function isFinishedRouteVisit(visit: RouteVisit | Record<string, unknown>) {
  const status = readString(visit as Record<string, unknown>, ['status']).toLowerCase();
  const outcome = readString(visit as Record<string, unknown>, ['outcome', 'final_outcome', 'finalOutcome', 'result']).toUpperCase();
  const state = readString(visit as Record<string, unknown>, ['state', 'visit_state', 'visitState']).toUpperCase();

  return ['cerrada', 'completed', 'closed', 'completada', 'finalizada', 'venta_realizada', 'sin_venta', 'tienda_cerrada', 'no_estaba_tendero'].includes(status) ||
    ['VENTA_REALIZADA', 'SIN_VENTA', 'TIENDA_CERRADA', 'NO_ESTABA_TENDERO'].includes(outcome) ||
    ['CERRADA', 'COMPLETED', 'CLOSED', 'COMPLETADA', 'FINALIZADA'].includes(state) ||
    Boolean((visit as Record<string, unknown>).departure_at ?? (visit as Record<string, unknown>).finished_at ?? (visit as Record<string, unknown>).completed_at);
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
