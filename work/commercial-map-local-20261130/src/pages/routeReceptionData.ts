import { liquidationJourneyPeriod, liquidationPeriodVisits } from '@/domain/routes/liquidationLedger';
import { offlineDb } from '@/lib/offline/db';
import { getSyncIdentity, assertSyncIdentity } from '@/lib/offline/syncIdentity';
import { withLocalReadDeadline } from '@/lib/offline/localReadDeadline';
import { getLocalInventoryForSeller } from '@/lib/offline/localInventoryRepository';
import { supabase } from '@/lib/supabase/client';
import { canonicalCommercialRows, isInJourneyPeriod, businessDateKey } from '@/domain/seller-operation/journeyPeriod';
import { getSellerJourneys } from '@/lib/offline/localJourneyRepository';
import { refreshAccessibleSellerActivity } from '@/lib/offline/sharedCommercialData';
import { confirmedLiquidationMoney, type LiquidationMoney } from '@/domain/routes/liquidationMoney';
import { getLocalLiquidationMoney } from '@/lib/offline/localLiquidationMoney';
import { getLocalLiquidationInventory } from '@/lib/offline/localLiquidationInventory';
import { readLiquidationSnapshot } from '@/domain/routes/liquidationSnapshot';
import { isTechnicalLiquidationBlock, requiresLiquidationJustification } from '@/domain/routes/liquidationIssues';
import { getJourneyManifestIssue } from '@/lib/offline/journeyManifest';
import { readLiquidationReadiness, assertLiquidationReadiness } from '@/domain/routes/liquidationPreflight';
import type { RelatedLiquidation, LiquidationComparisonSource } from '@/domain/routes/liquidationRelated';
import { readHistoricalLiquidations, type HistoricalLiquidation } from '@/features/liquidations/historicalLiquidations';
import { readRecoveredJourneys } from '@/features/liquidations/recoveredJourneys';
import { recoveryMatches, type RecoveredJourney } from '@/domain/routes/recoveredJourney';

export type ReceptionPriority = 'high' | 'medium' | 'low' | 'normal';
export type ReceptionSyncStatus = 'synced' | 'pending' | 'error' | 'local';
export type ReceptionBucket = 'pending' | 'today' | 'history';
export type ReceptionIssueSeverity = 'blocking' | 'warning';
export type ReceptionIssueType = 'cash' | 'inventory' | 'documents' | 'operation' | 'sync';

export type ReceptionIssue = {
  type: ReceptionIssueType;
  code: string;
  message: string;
  severity: ReceptionIssueSeverity;
  relatedLiquidations?: RelatedLiquidation[];
  comparisonSource?: LiquidationComparisonSource;
};

export type ProductQuantitySummary = {
  productId: string;
  productName: string;
  quantity: number;
  receivedQuantity?: number;
  unitPrice: number | null;
};

export type ReceptionRouteListItem = {
  recoveredJourney?: RecoveredJourney;
  historicalReconciliation?: HistoricalLiquidation;
  id: string;
  routeCode: string;
  routeName: string;
  sellerName: string;
  storeCount: number;
  finishedAt: string | null;
  receivedAt: string | null;
  minutesSinceFinished: number;
  priority: ReceptionPriority;
  priorityLabel: 'ALTA' | 'MEDIA' | 'BAJA';
  syncStatus: ReceptionSyncStatus;
  syncLabel: string;
  bucket: ReceptionBucket;
};

export type RouteReceptionDetail = {
  recoveredJourney?: RecoveredJourney;
  historicalReconciliation?: HistoricalLiquidation;
  operatorId: string;
  routeCode: string;
  routeName: string;
  sellerName: string;
  status: string;
  syncStatus: ReceptionSyncStatus;
  syncLabel: string;
  priority: 'Alta' | 'Media' | 'Baja';
  date: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  receivedAt: string | null;
  closedAt: string | null;
  isClosed: boolean;
  workedMinutes: number;
  visits: {
    assigned: number;
    visited: number;
    pending: number;
    completion: number;
  };
  sales: {
    totalSold: number;
    totalCollected: number;
    receivedCash: number;
    totalPending: number;
    count: number;
    piecesSold: number;
  };
  money: LiquidationMoney;
  changes: {
    delivered: ProductQuantitySummary[];
    received: ProductQuantitySummary[];
  };
  inventory: ProductQuantitySummary[];
  inventoryDifferenceValueSnapshot?: number;
  issues: ReceptionIssue[];
  blockingIssues: ReceptionIssue[];
  warnings: ReceptionIssue[];
  observations: string;
};

type AnyRecord = Record<string, unknown>;

type ReceptionLookups = {
  assignments: AnyRecord[];
  authProfiles: AnyRecord[];
  productNames: Map<string, string>;
  productPrices: Map<string, number>;
  routesById: Map<string, AnyRecord>;
  sellersById: Map<string, AnyRecord>;
};

const ROUTE_CODE_UNAVAILABLE = 'Codigo de ruta no disponible';
const ROUTE_NAME_UNAVAILABLE = 'Nombre de ruta no disponible';
const SELLER_NAME_UNAVAILABLE = 'Nombre de vendedor no disponible';
const PRODUCT_NAME_UNAVAILABLE = 'Nombre de producto no disponible';

export async function getRouteReceptionListItems(options: {operatorId?:string; onWarning?:(message:string)=>void} = {}): Promise<ReceptionRouteListItem[]> {
  const identity = getSyncIdentity();
  await withLocalReadDeadline(refreshAccessibleSellerActivity(),30000).catch(error => {
    options.onWarning?.('No se pudo actualizar. Se muestra la copia guardada; vuelve a intentar antes de confirmar una liquidación.');
    console.warn('[routeReceptionData] using cached activity', error);
  });
  assertSyncIdentity(identity);
  const closures = (await offlineDb.routeClosures.toArray()) as AnyRecord[];
  const executions = (await offlineDb.routeExecutions.toArray()) as AnyRecord[];
  const recovered = await readRecoveredJourneys(options.operatorId).catch(() => {
    options.onWarning?.('No se pudieron comprobar las jornadas recuperadas. Actualiza antes de confirmar una entrega.');
    return [] as RecoveredJourney[];
  });
  const sourceClosures = buildReceptionClosureSources(closures, executions)
    .filter(row=>!options.operatorId||row.operator_id===options.operatorId)
    .filter(row=>!recovered.some(r=>[row.id,row.remote_id,row.journey_id,row.route_execution_id].some(id=>id&&recoveryMatches(r,String(id)))));
  const lookups = await getReceptionLookups(sourceClosures);
  const historical = await readHistoricalLiquidations(sourceClosures).catch(() => {
    options.onWarning?.('No se pudo comprobar el historial de entregas. Actualiza antes de confirmar una liquidación.');
    return new Map<string, HistoricalLiquidation>();
  });
  assertSyncIdentity(identity);

  const ordinary:ReceptionRouteListItem[] = sourceClosures.map((closure) => {
    const routeId = readString(closure, ['route_id']);
    const sellerId = readString(closure, ['seller_id']);
    const execution = findExecutionForClosure(closure, executions, routeId, sellerId);
    const assignment = findAssignmentForClosure(closure, lookups.assignments, routeId, sellerId);
    const finishedAt = readString(closure, ['closed_at', 'finished_at', 'completed_at']) || readString(execution, ['completed_at']) || null;
    const receivedAt = readString(closure, ['received_at']) || null;
    const minutesSinceFinished = getMinutesSince(finishedAt);
    const priority = getPriorityFromMinutes(minutesSinceFinished);
    const syncStatus = getSyncStatus(closure);

    return {
      historicalReconciliation: historical.get(String(closure.remote_id ?? closure.id)),
      id: getRecordId(closure),
      routeCode: getRouteCode(closure, execution, assignment, lookups.routesById),
      routeName: getRouteName(closure, execution, assignment, lookups.routesById),
      sellerName: getSellerName(closure, execution, assignment, lookups.authProfiles, lookups.sellersById),
      storeCount: readNumber(closure, ['assigned_stores', 'total_stores', 'store_count', 'visited_stores'], 0),
      finishedAt,
      receivedAt,
      minutesSinceFinished,
      priority,
      priorityLabel: getPriorityLabel(priority),
      syncStatus,
      syncLabel: getSyncLabel(syncStatus),
      bucket: historical.has(String(closure.remote_id ?? closure.id)) ? 'history' : getReceptionBucket(closure),
    };
  });
  return [...ordinary,...recovered.map((r):ReceptionRouteListItem=>({recoveredJourney:r,id:r.journeyId,
    routeCode:'Recuperación histórica',routeName:r.routeName,sellerName:r.sellerName,storeCount:r.completedVisits,
    finishedAt:r.originalFinishedAt??r.lastActivityAt,receivedAt:null,minutesSinceFinished:0,
    priority:'normal',priorityLabel:'BAJA',syncStatus:'synced',syncLabel:'Constancia verificada',bucket:'history'}))];
}

export async function getRouteReceptionDetail(routeClosureId: string, localOnly = false, verifyServer = false): Promise<RouteReceptionDetail | null> {
  const recovered = (await readRecoveredJourneys(undefined,routeClosureId,localOnly&&!verifyServer))[0];
  if(recovered)return recoveredDetail(recovered);
  if (!localOnly) await refreshAccessibleSellerActivity().catch(error => console.warn('[routeReceptionData] using cached activity', error));
  const closure = await findClosure(routeClosureId);
  if (!closure) return null;
  const historical = (await readHistoricalLiquidations([closure], localOnly && !verifyServer)).get(String(closure.remote_id ?? closure.id));
  const frozen = readLiquidationSnapshot(closure);
  const closureIds = [...new Set([routeClosureId, closure.id, closure.local_id, closure.remote_id].filter(Boolean).map(String))];
  const receipt = await offlineDb.routeReceptions.where('route_closure_id').anyOf(closureIds).first();
  const receiptIds = receipt ? [...new Set([receipt.id, receipt.local_id, receipt.remote_id].filter(Boolean).map(String))] : [];
  const receiptItems = receiptIds.length ? await offlineDb.routeReceptionItems.where('route_reception_id').anyOf(receiptIds).toArray() : [];

  const lookups = await getReceptionLookups([closure], localOnly);
  const routeId = readString(closure, ['route_id']);
  const sellerId = readString(closure, ['seller_id']);
  const executions = (await offlineDb.routeExecutions.toArray()) as AnyRecord[];
  const execution = findExecutionForClosure(closure, executions, routeId, sellerId);
  const assignment = findAssignmentForClosure(closure, lookups.assignments, routeId, sellerId);
  const operatorId = getOperatorIdForReception(closure, execution, assignment);
  const journeyId = readString(closure, ['journey_id']);
  const journey = journeyId ? (await getSellerJourneys(sellerId)).find(row =>
    [row.id, row.local_id, row.remote_id].some(id => String(id ?? '') === journeyId)) : null;
  const moneyPeriod = liquidationJourneyPeriod(closure, execution, journey ?? null);
  const visitSource = moneyPeriod ? await offlineDb.visits.where('seller_id').equals(sellerId).toArray() : await getRouteVisits(routeId, sellerId);
  const visits = liquidationPeriodVisits(visitSource as unknown as AnyRecord[], closure, moneyPeriod, operatorId ?? '');
  const visitIds = getIdentitySet(visits);
  const moneyContext = await getLocalLiquidationMoney(sellerId, visitIds, moneyPeriod, operatorId);
  const { sales, payments } = moneyContext;
  const saleIds = getIdentitySet(sales);
  const [saleItems, changes, inventory, closureItems] = await Promise.all([
    getSaleItems(saleIds),
    getRouteChanges(visitIds),
    getInventory(sellerId, operatorId, !localOnly),
    getClosureItems(closure),
  ]);
  const changeIds = getIdentitySet(changes);
  const changeItems = await getChangeItems(changeIds);
  if (!localOnly) await enrichProductNames(lookups.productNames, [
    ...saleItems,
    ...changeItems,
    ...inventory,
    ...closureItems,
    ...receiptItems,
  ]);
  const assigned = readNumber(closure, ['assigned_stores', 'total_stores'], visits.length);
  const visited = readNumber(closure, ['visited_stores', 'completed_stores'], countCompletedVisits(visits));
  const pending = readNumber(closure, ['pending_stores'], Math.max(assigned - visited, 0));
  const money = confirmedLiquidationMoney(moneyContext.money, closure, receipt as AnyRecord | null);
  const totalSold = money.salesAmount;
  const totalCollected = money.registeredPayments;
  const receivedCash = readNumber(closure, ['daily_closure_received_cash', 'cash_received'],
    readNumber(receipt, ['cash_received'], money.cashPayments));
  const piecesSold = frozen?.totals.piecesSold ?? readNumber(closure, ['pieces_sold'], sumBy(saleItems, 'quantity'));
  const salesCount = frozen?.totals.salesCount ?? readNumber(closure, ['sales_count'], sales.length);
  const startedAt = moneyPeriod?.started_at || readString(closure, ['started_at', 'startedAt']) || readString(execution, ['started_at']) || null;
  const finishedAt = readString(closure, ['closed_at', 'finished_at', 'completed_at']) || readString(execution, ['completed_at']) || null;
  const receivedAt = readString(closure, ['received_at']) || readString(receipt, ['received_at']) || null;
  const closedAt = readString(closure, ['daily_closure_closed_at']) || null;
  const isClosed = Boolean(closedAt) || readString(closure, ['daily_closure_status']).toLowerCase() === 'closed';
  const expectedInventory = isClosed ? [] : await getLocalLiquidationInventory(closure);
  const workedMinutes = readNumber(closure, ['worked_minutes'], calculateWorkedMinutes(startedAt, finishedAt));
  const completion = assigned > 0 ? Math.round((visited / assigned) * 100) : 0;
  const syncStatus = getSyncStatus(closure);
  const issues: ReceptionIssue[] = frozen ? frozen.differences.map(issue => ({...issue,
    type: issue.type as ReceptionIssueType, severity: requiresLiquidationJustification(issue) || isTechnicalLiquidationBlock(issue) ? 'blocking' : 'warning',
  })) : buildReceptionIssues({
    visits,
    sales,
    payments,
    knownSales: moneyContext.knownSales,
    syncStatus,
  });
  const manifestIssue = await getJourneyManifestIssue(closure);
  if (manifestIssue) issues.push({...manifestIssue,severity:'blocking'});
  if (verifyServer && !isClosed && !historical) {
    const readiness = await readLiquidationReadiness(closure);
    try { assertLiquidationReadiness(readiness, closure, expectedInventory, money.expectedCash); }
    catch (error) { issues.push({ type:'sync', code:'JOURNEY_DATA_INCOMPLETE', severity:'blocking',
      message:error instanceof Error ? error.message : 'Falta comprobar esta jornada con la oficina.',
      relatedLiquidations:readiness.relatedLiquidations,
      comparisonSource:{closureId:String(closure.remote_id ?? closure.id),sellerName:getSellerName(closure,execution,assignment,lookups.authProfiles,lookups.sellersById),
        routeName:getRouteName(closure,execution,assignment,lookups.routesById),startedAt,finishedAt,cashExpected:money.expectedCash,
        products:expectedInventory.map(row => ({productId:row.productId,expectedQuantity:row.quantity,
          productName:lookups.productNames.get(row.productId) ?? PRODUCT_NAME_UNAVAILABLE}))} }); }
  }
  const blockingIssues = issues.filter((issue) => issue.severity === 'blocking');
  const warnings = issues.filter((issue) => issue.severity === 'warning');
  const priorityLabel = blockingIssues.length > 0 ? getPriorityLabel(getPriorityFromMinutes(getMinutesSince(finishedAt))) : 'BAJA';

  return {
    historicalReconciliation: historical,
    operatorId: operatorId ?? '',
    routeCode: getRouteCode(closure, execution, assignment, lookups.routesById),
    routeName: getRouteName(closure, execution, assignment, lookups.routesById),
    sellerName: getSellerName(closure, execution, assignment, lookups.authProfiles, lookups.sellersById),
    status: translateStatus(readString(closure, ['status']) || readString(execution, ['status'])),
    syncStatus,
    syncLabel: getSyncLabel(syncStatus),
    priority: priorityLabel === 'ALTA' ? 'Alta' : priorityLabel === 'MEDIA' ? 'Media' : 'Baja',
    date: finishedAt ?? readString(closure, ['created_at']) ?? null,
    startedAt,
    finishedAt,
    receivedAt,
    closedAt,
    isClosed,
    workedMinutes,
    visits: {
      assigned: frozen?.visits?.assigned ?? assigned,
      visited: frozen?.visits?.visited ?? visited,
      pending: frozen?.visits?.pending ?? pending,
      completion: frozen?.visits ? (frozen.visits.assigned ? Math.round(100*frozen.visits.visited/frozen.visits.assigned) : 0) : completion,
    },
    sales: {
      totalSold,
      totalCollected,
      receivedCash,
      totalPending: money.pendingCollections,
      count: salesCount,
      piecesSold,
    },
    money,
    changes: {
      delivered: summarizeProductQuantities(
        changeItems.filter((item) => readString(item, ['direction']) === 'delivered'),
        lookups.productNames,
        lookups.productPrices,
      ),
      received: summarizeProductQuantities(
        changeItems.filter((item) => readString(item, ['direction']) === 'received'),
        lookups.productNames,
        lookups.productPrices,
      ),
    },
    inventoryDifferenceValueSnapshot: frozen?.totals.inventoryDifferenceValue,
    inventory: frozen ? frozen.merchandise.expectedFinalStock.map(item => ({...item, unitPrice:null,
      receivedQuantity:frozen.merchandise.finalStock.find(row => row.productId === item.productId)?.quantity ?? 0,
    })) : receiptItems.length ? receiptItems.map(item => ({
      productId: String(item.product_id), productName: lookups.productNames.get(String(item.product_id)) ?? PRODUCT_NAME_UNAVAILABLE,
      unitPrice: lookups.productPrices.get(String(item.product_id)) ?? null,
      quantity: Number(item.expected_quantity), receivedQuantity: Number(item.received_quantity),
    })) : isClosed ? summarizeProductQuantities(closureItems, lookups.productNames, lookups.productPrices)
      : expectedInventory.map(item => ({ ...item,
        productName: lookups.productNames.get(item.productId) ?? PRODUCT_NAME_UNAVAILABLE,
        unitPrice: lookups.productPrices.get(item.productId) ?? null })),
    issues,
    blockingIssues,
    warnings,
    observations: readString(receipt, ['notes']) || readString(closure, ['observations', 'notes', 'comment']),
  };
}

// Read-only adapter: no fabricated physical inventory/cash receipt is produced.
// NaN means unknown in these unused wizard fields; the recovered receipt renders
// before the normal form, and draft/confirmation paths explicitly reject it.
export function recoveredDetail(r:RecoveredJourney):RouteReceptionDetail{
  const unknown=Number.NaN;
  return {recoveredJourney:r,operatorId:r.operatorId,routeCode:'Recuperación histórica',routeName:r.routeName,sellerName:r.sellerName,
    status:'Recuperada',syncStatus:'synced',syncLabel:'Constancia verificada',priority:'Baja',date:r.lastActivityAt,
    startedAt:r.startedAt,finishedAt:r.originalFinishedAt??r.lastActivityAt,receivedAt:null,closedAt:r.recordedAt,isClosed:true,
    workedMinutes:unknown,visits:{assigned:r.completedVisits,visited:r.completedVisits,pending:0,completion:100},
    sales:{totalSold:r.totalSold,totalCollected:r.totalCollected,receivedCash:unknown,totalPending:unknown,count:unknown,piecesSold:r.piecesSold},
    money:{calculationVersion:'historical',salesAmount:r.totalSold,registeredPayments:r.totalCollected,cashSalesAmount:unknown,creditSalesAmount:unknown,
      cashPayments:unknown,nonCashPayments:unknown,creditPayments:unknown,priorCollections:unknown,credits:unknown,
      pendingCashCollections:unknown,pendingCollections:unknown,unallocatedPayments:unknown,expectedCash:unknown},
    changes:{delivered:[],received:[]},inventory:[],issues:[],blockingIssues:[],warnings:[],observations:r.attestation};
}

export function formatReceptionDate(value: string | null) {
  if (!value) return '-';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(value + 'T12:00:00Z');
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return '-';
    return value.slice(8, 10) + '/' + value.slice(5, 7) + '/' + value.slice(0, 4);
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return new Intl.DateTimeFormat('es-MX', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'America/Mexico_City',
  }).format(date);
}

export function formatReceptionTime(value: string | null) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return new Intl.DateTimeFormat('es-MX', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'America/Mexico_City',
  }).format(date);
}

export function formatElapsed(minutes: number) {
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest > 0 ? `Hace ${hours} h ${rest} min` : `Hace ${hours} h`;
  }

  return `Hace ${minutes} min`;
}

export function formatMinutes(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  if (hours <= 0) return `${remainingMinutes} min`;
  return `${hours} h ${remainingMinutes} min`;
}

export function formatMoney(value: number) {
  return value.toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });
}

async function getReceptionLookups(seedRecords: AnyRecord[], localOnly = false): Promise<ReceptionLookups> {
  const [assignments, authProfiles, productLookup] = await Promise.all([
    offlineDb.routeAssignments.toArray() as Promise<AnyRecord[]>,
    offlineDb.authProfiles.toArray() as Promise<AnyRecord[]>,
    getProductLookup(),
  ]);
  const routeIds = getUniqueValues([...seedRecords, ...assignments], ['route_id']);
  const sellerIds = getUniqueValues([...seedRecords, ...assignments], ['seller_id', 'user_id']);
  const [routesById, sellersById] = localOnly ? [new Map<string,AnyRecord>(),new Map<string,AnyRecord>()]
    : await Promise.all([getRemoteRoutesById(routeIds), getRemoteSellersById(sellerIds)]);

  return {
    assignments,
    authProfiles,
    productNames: productLookup.names,
    productPrices: productLookup.prices,
    routesById,
    sellersById,
  };
}

async function getProductLookup() {
  const products = (await offlineDb.products.toArray()) as AnyRecord[];
  const productNames = new Map<string, string>();
  const productPrices = new Map<string, number>();

  for (const product of products) {
    const name = readString(product, ['name', 'description', 'code']);
    const price = readNumber(product, ['price', 'sale_price', 'unit_price', 'public_price'], Number.NaN);
    if (!name || looksLikeUuid(name)) continue;

    for (const key of ['id', 'local_id', 'remote_id', 'product_id']) {
      const value = readString(product, [key]);
      if (value) {
        productNames.set(value, name);
        if (Number.isFinite(price)) productPrices.set(value, price);
      }
    }
  }

  return { names: productNames, prices: productPrices };
}

async function enrichProductNames(productNames: Map<string, string>, rows: AnyRecord[]) {
  const missingProductIds = getUniqueValues(rows, ['product_id']).filter((productId) => !productNames.has(productId));
  if (missingProductIds.length === 0 || !canReadRemote()) return;

  const { data, error } = await supabase.from('products').select('id, name, code').in('id', missingProductIds);
  if (error) return;

  for (const product of (data ?? []) as AnyRecord[]) {
    const id = readString(product, ['id']);
    const name = readString(product, ['name', 'code']);
    if (id && name && !looksLikeUuid(name)) productNames.set(id, name);
  }
}

async function getRemoteRoutesById(routeIds: string[]) {
  const routes = new Map<string, AnyRecord>();
  if (routeIds.length === 0 || !canReadRemote()) return routes;

  const { data, error } = await supabase.from('routes').select('id, code, name').in('id', routeIds);
  if (error) return routes;

  for (const route of (data ?? []) as AnyRecord[]) {
    const id = readString(route, ['id']);
    if (id) routes.set(id, route);
  }

  return routes;
}

async function getRemoteSellersById(sellerIds: string[]) {
  const sellers = new Map<string, AnyRecord>();
  if (sellerIds.length === 0 || !canReadRemote()) return sellers;

  const { data, error } = await supabase.from('user_profiles').select('user_id, full_name, display_name, email').in('user_id', sellerIds);
  if (error) return sellers;

  for (const seller of (data ?? []) as AnyRecord[]) {
    const id = readString(seller, ['user_id']);
    if (id) sellers.set(id, seller);
  }

  return sellers;
}

function getUniqueValues(records: AnyRecord[], keys: string[]) {
  return [...new Set(records.flatMap((record) => keys.map((key) => readString(record, [key])).filter(Boolean)))];
}

function canReadRemote() {
  return typeof navigator === 'undefined' || navigator.onLine;
}

async function findClosure(routeClosureId: string) {
  const direct = await offlineDb.routeClosures.get(routeClosureId);
  if (direct) return direct as AnyRecord;

  const [closures, executions] = await Promise.all([
    offlineDb.routeClosures.toArray() as Promise<AnyRecord[]>,
    offlineDb.routeExecutions.toArray() as Promise<AnyRecord[]>,
  ]);
  const closure = closures.find((current) => [current.local_id, current.id, current.remote_id].some((value) => String(value ?? '') === routeClosureId));
  if (closure) return closure;

  const completedExecution = executions.find((execution) =>
    String(execution.status ?? '').toLowerCase() === 'completed' &&
    [execution.local_id, execution.id, execution.remote_id].some((value) => String(value ?? '') === routeClosureId),
  );

  return completedExecution ? buildVirtualReceptionClosure(completedExecution) : null;
}

function buildReceptionClosureSources(closures: AnyRecord[], executions: AnyRecord[]) {
  const closureExecutionIds = new Set(closures.map((closure) => readString(closure, ['route_execution_id'])).filter(Boolean));
  const virtualClosures = executions
    .filter((execution) => String(execution.status ?? '').toLowerCase() === 'completed')
    .filter((execution) => !closureExecutionIds.has(readString(execution, ['id', 'local_id', 'remote_id'])))
    .map(buildVirtualReceptionClosure);

  return dedupeReceptionClosureSources([...closures, ...virtualClosures]);
}

function dedupeReceptionClosureSources(closures: AnyRecord[]) {
  const byBusinessKey = new Map<string, AnyRecord>();

  for (const closure of closures) {
    const key = getReceptionClosureBusinessKey(closure);
    const existing = byBusinessKey.get(key);
    if (!existing || getRecordTimestamp(closure) >= getRecordTimestamp(existing)) {
      byBusinessKey.set(key, closure);
    }
  }

  return [...byBusinessKey.values()];
}

function getReceptionClosureBusinessKey(closure: AnyRecord) {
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

function getRecordTimestamp(record: AnyRecord) {
  const value = readString(record, ['daily_closure_closed_at', 'received_at', 'closed_at', 'updated_at', 'created_at']);
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function buildVirtualReceptionClosure(execution: AnyRecord): AnyRecord {
  const completedAt = readString(execution, ['completed_at']) || new Date().toISOString();
  const executionId = readString(execution, ['id', 'local_id', 'remote_id']);
  return {
    id: executionId,
    local_id: executionId,
    remote_id: null,
    route_id: readString(execution, ['route_id']),
    route_execution_id: executionId,
    seller_load_id: readString(execution, ['seller_load_id']) || null,
    seller_id: readString(execution, ['seller_id']),
    operator_id: readString(execution, ['operator_id']) || null,
    status: 'closed',
    reception_status: 'pending',
    closed_at: completedAt,
    created_at: completedAt,
    updated_at: completedAt,
    sync_status: readString(execution, ['sync_status'], 'pending'),
    is_virtual_reception_closure: true,
  };
}

function findExecutionForClosure(closure: AnyRecord, executions: AnyRecord[], routeId: string, sellerId: string) {
  if (!routeId || (closure.journey_id && !closure.route_execution_id)) return null;
  const executionId = readString(closure, ['route_execution_id']);
  const byId = executions.find((execution) => [execution.local_id, execution.id, execution.remote_id].some((value) => value && String(value) === executionId));
  if (byId) return byId;

  return executions.find((execution) => readString(execution, ['route_id']) === routeId && readString(execution, ['seller_id']) === sellerId) ?? null;
}

function findAssignmentForClosure(closure: AnyRecord, assignments: AnyRecord[], routeId: string, sellerId: string) {
  const assignmentId = readString(closure, ['route_assignment_id']) || readString(closure, ['assignment_id']);
  const byId = assignments.find((assignment) => [assignment.local_id, assignment.id, assignment.remote_id].some((value) => value && String(value) === assignmentId));
  if (byId) return byId;

  return assignments.find((assignment) => readString(assignment, ['route_id']) === routeId && readString(assignment, ['user_id', 'seller_id']) === sellerId) ?? null;
}

async function getRouteVisits(routeId: string, sellerId: string) {
  if (!routeId || !sellerId) return [] as AnyRecord[];
  const rows = (await offlineDb.visits.where('seller_id').equals(sellerId).toArray()) as AnyRecord[];
  return rows.filter((visit) => readString(visit, ['route_id']) === routeId);
}

async function getSaleItems(saleIds: Set<string>) {
  const rows = (await offlineDb.saleItems.toArray()) as AnyRecord[];
  return canonicalCommercialRows(rows).filter((item) => saleIds.has(readString(item, ['sale_id'])));
}

async function getRouteChanges(visitIds: Set<string>) {
  const rows = (await offlineDb.changes.toArray()) as AnyRecord[];
  return rows.filter((change) => visitIds.has(readString(change, ['visit_id'])));
}

async function getChangeItems(changeIds: Set<string>) {
  const rows = (await offlineDb.changeItems.toArray()) as AnyRecord[];
  return rows.filter((item) => changeIds.has(readString(item, ['change_id'])));
}

function getOperatorIdForReception(closure: AnyRecord, execution: AnyRecord | null, assignment: AnyRecord | null) {
  const route = readNestedRecord(assignment, 'routes') ?? readNestedRecord(closure, 'routes') ?? readNestedRecord(execution, 'routes');
  return readString(closure, ['operator_id']) || readString(execution, ['operator_id']) || readString(route, ['owner_operator_id']) || null;
}

async function getInventory(sellerId: string, operatorId?: string | null, reconcile = true) {
  if (!sellerId) return [] as AnyRecord[];
  return (await getLocalInventoryForSeller(sellerId, operatorId, reconcile)) as AnyRecord[];
}

async function getClosureItems(closure: AnyRecord) {
  const closureIds = getIdentitySet([closure]);
  const rows = (await offlineDb.routeClosureItems.toArray()) as AnyRecord[];
  return dedupeProductRowsByLatest(rows.filter((item) => closureIds.has(readString(item, ['route_closure_id']))));
}

function dedupeProductRowsByLatest(rows: AnyRecord[]) {
  const byProduct = new Map<string, AnyRecord>();

  for (const row of rows) {
    const productId = readString(row, ['product_id']);
    if (!productId) continue;

    const existing = byProduct.get(productId);
    if (!existing || getRecordTimestamp(row) >= getRecordTimestamp(existing)) {
      byProduct.set(productId, row);
    }
  }

  return [...byProduct.values()];
}

function getRecordId(record: AnyRecord) {
  return readString(record, ['local_id', 'id', 'remote_id']);
}

function getIdentitySet(records: AnyRecord[]) {
  const ids = new Set<string>();
  for (const record of records) {
    for (const key of ['id', 'local_id', 'remote_id']) {
      const value = readString(record, [key]);
      if (value) ids.add(value);
    }
  }
  return ids;
}

function readString(record: AnyRecord | null | undefined, keys: string[], fallback = '') {
  if (!record) return fallback;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return fallback;
}

function readNumber(record: AnyRecord | null | undefined, keys: string[], fallback = 0) {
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

function readNestedRecord(record: AnyRecord | null | undefined, key: string) {
  const value = record?.[key];
  if (Array.isArray(value)) return (value[0] as AnyRecord | undefined) ?? null;
  if (value && typeof value === 'object') return value as AnyRecord;
  return null;
}

function getRouteCode(closure: AnyRecord, execution: AnyRecord | null, assignment: AnyRecord | null, routesById: Map<string, AnyRecord>) {
  if (!closure.route_id && closure.journey_id) return 'EXTRA';
  const routeId = readString(closure, ['route_id']) || readString(execution, ['route_id']) || readString(assignment, ['route_id']);
  const route = readNestedRecord(assignment, 'routes') ?? readNestedRecord(closure, 'routes') ?? readNestedRecord(execution, 'routes') ?? routesById.get(routeId) ?? null;
  const value =
    readString(route, ['code']) ||
    readString(assignment, ['route_code', 'routeCode', 'code']) ||
    readString(closure, ['route_code', 'routeCode', 'code']) ||
    readString(execution, ['route_code', 'routeCode', 'code']);

  return value && !looksLikeUuid(value) ? value : ROUTE_CODE_UNAVAILABLE;
}

function getRouteName(closure: AnyRecord, execution: AnyRecord | null, assignment: AnyRecord | null, routesById: Map<string, AnyRecord>) {
  if (!closure.route_id && closure.journey_id) return 'Recorrido extra · Sin ruta fija';
  const routeId = readString(closure, ['route_id']) || readString(execution, ['route_id']) || readString(assignment, ['route_id']);
  const route = readNestedRecord(assignment, 'routes') ?? readNestedRecord(closure, 'routes') ?? readNestedRecord(execution, 'routes') ?? routesById.get(routeId) ?? null;
  const value =
    readString(route, ['name']) ||
    readString(assignment, ['route_name', 'routeName', 'name']) ||
    readString(closure, ['route_name', 'routeName', 'name']) ||
    readString(execution, ['route_name', 'routeName', 'name']);

  return value && !looksLikeUuid(value) ? value : ROUTE_NAME_UNAVAILABLE;
}

function getSellerName(closure: AnyRecord, execution: AnyRecord | null, assignment: AnyRecord | null, authProfiles: AnyRecord[], sellersById: Map<string, AnyRecord>) {
  const sellerId = readString(closure, ['seller_id']) || readString(execution, ['seller_id']) || readString(assignment, ['user_id', 'seller_id']);
  const seller = readNestedRecord(closure, 'seller') ?? readNestedRecord(execution, 'seller') ?? readNestedRecord(assignment, 'seller') ?? sellersById.get(sellerId) ?? null;
  const direct =
    readString(seller, ['full_name', 'display_name', 'name', 'email']) ||
    readString(closure, ['seller_name', 'sellerName', 'full_name', 'display_name']) ||
    readString(execution, ['seller_name', 'sellerName', 'full_name', 'display_name']) ||
    readString(assignment, ['seller_name', 'sellerName', 'full_name', 'display_name']);
  if (direct && !looksLikeUuid(direct)) return direct;

  const authProfile = authProfiles.find((profile) => readString(profile, ['user_id']) === sellerId);
  const profile = readNestedRecord(authProfile, 'profile');
  const profileName = readString(profile, ['full_name', 'display_name', 'name', 'email']);
  return profileName && !looksLikeUuid(profileName) ? profileName : SELLER_NAME_UNAVAILABLE;
}

function getReceptionBucket(record: AnyRecord): ReceptionBucket {
  const closedAt = readString(record, ['daily_closure_closed_at']);
  if (closedAt) return isToday(closedAt) ? 'today' : 'history';
  return readString(record, ['daily_closure_status']).toLowerCase() === 'closed' ? 'today' : 'pending';
}

function isToday(dateValue: string) {
  return Boolean(businessDateKey(dateValue)) && businessDateKey(dateValue) === businessDateKey();
}

function getMinutesSince(dateValue: string | null) {
  if (!dateValue) return 0;
  const timestamp = new Date(dateValue).getTime();
  if (!Number.isFinite(timestamp)) return 0;
  return Math.max(0, Math.round((Date.now() - timestamp) / 60000));
}

function getPriorityFromMinutes(minutes: number): ReceptionPriority {
  if (minutes >= 120) return 'high';
  if (minutes >= 45) return 'medium';
  if (minutes >= 15) return 'low';
  return 'normal';
}

function getPriorityLabel(priority: ReceptionPriority) {
  if (priority === 'high') return 'ALTA';
  if (priority === 'medium') return 'MEDIA';
  return 'BAJA';
}

function getSyncStatus(record: AnyRecord): ReceptionSyncStatus {
  if (isLocalOnlyClosure(record)) return 'local';

  const status = readString(record, ['sync_status']).toLowerCase();
  if (status === 'synced') return 'synced';
  if (status === 'error') return 'error';
  return 'pending';
}

function getSyncLabel(status: ReceptionSyncStatus) {
  if (status === 'synced') return 'Sincronizada';
  if (status === 'local') return 'Guardada localmente';
  if (status === 'error') return 'Error de sincronizacion';
  return 'Pendiente de sincronizacion';
}

function buildReceptionIssues(input: {
  visits: AnyRecord[];
  sales: AnyRecord[];
  payments: AnyRecord[];
  knownSales?: AnyRecord[];
  syncStatus: ReceptionSyncStatus;
}): ReceptionIssue[] {
  const issues: ReceptionIssue[] = [];
  const pendingVisits = input.visits.filter((visit) => !isFinishedReceptionVisit(visit));
  const documentStats = calculateReceptionDocumentStats(input.sales, input.payments);

  if (pendingVisits.length > 0) {
    issues.push({
      type: 'operation',
      code: 'PENDING_VISITS',
      message: `${pendingVisits.length} visitas siguen sin finalizar.`,
      severity: 'blocking',
    });
  }

  if (documentStats.missingRemissions > 0) {
    issues.push({
      type: 'documents',
      code: 'MISSING_REMISSIONS',
      message: `${documentStats.missingRemissions} remisiones aun sin confirmacion de impresion sincronizada.`,
      severity: 'warning',
    });
  }

  if (documentStats.missingReceipts > 0) {
    issues.push({
      type: 'documents',
      code: 'MISSING_RECEIPTS',
      message: `Faltan ${documentStats.missingReceipts} recibos de cobro.`,
      severity: 'warning',
    });
  }

  const saleVisitIds = new Set((input.knownSales ?? input.sales).map((sale) => readString(sale, ['visit_id'])).filter(Boolean));
  const paymentsWithoutSale = input.payments.filter((payment) => !saleVisitIds.has(readString(payment, ['visit_id'])));
  if (paymentsWithoutSale.length > 0) {
    issues.push({
      type: 'operation',
      code: 'PAYMENT_WITHOUT_SALE',
      message: `${paymentsWithoutSale.length} cobros no tienen venta asociada en esta ruta.`,
      severity: 'blocking',
    });
  }

  if (input.syncStatus === 'error') {
    issues.push({
      type: 'sync',
      code: 'SYNC_ERROR',
      message: 'Hay un error tecnico de sincronizacion. No bloquea el cierre operativo.',
      severity: 'warning',
    });
  }

  if (input.syncStatus === 'pending' || input.syncStatus === 'local') {
    issues.push({
      type: 'sync',
      code: input.syncStatus === 'local' ? 'LOCAL_ONLY' : 'SYNC_PENDING',
      message: input.syncStatus === 'local' ? 'La liquidacion esta guardada localmente y se sincronizara despues.' : 'Hay informacion pendiente de sincronizar.',
      severity: 'warning',
    });
  }

  return issues;
}

function calculateReceptionDocumentStats(sales: AnyRecord[], payments: AnyRecord[]) {
  const remissionCount = sales.filter(hasPrintedRemission).length;
  const salesWithPrintedReceipt = new Set(
    sales
      .filter(hasPrintedReceipt)
      .map((sale) => readString(sale, ['visit_id']))
      .filter(Boolean),
  );
  const receiptsCount = payments.filter((payment) => hasPrintedReceipt(payment) || Boolean(payment.paid_at) || salesWithPrintedReceipt.has(readString(payment, ['visit_id']))).length;

  return {
    missingRemissions: Math.max(sales.length - remissionCount, 0),
    missingReceipts: Math.max(payments.length - receiptsCount, 0),
  };
}

function hasPrintedRemission(record: AnyRecord) {
  return Boolean(
    record.seller_flow_remission_printed_at ??
      record.remission_printed_at ??
      record.remission_generated_at ??
      record.seller_flow_remission_hash ??
      record.remission_hash ??
      record.remission_number,
  );
}

function hasPrintedReceipt(record: AnyRecord) {
  return Boolean(
    record.seller_flow_receipt_printed_at ??
      record.receipt_printed_at ??
      record.receipt_generated_at ??
      record.seller_flow_receipt_hash ??
      record.receipt_hash ??
      record.receipt_number,
  );
}

function isLocalOnlyClosure(record: AnyRecord) {
  if (looksLikeUuid(readString(record, ['journey_id'])) && record.sync_manifest
    && looksLikeUuid(readString(record, ['id', 'remote_id']))
    && looksLikeUuid(readString(record, ['seller_id']))
    && looksLikeUuid(readString(record, ['operator_id']))
    && !record.is_virtual_reception_closure && !record.is_virtual_daily_closure) return false;
  return Boolean(record.is_virtual_reception_closure || record.is_virtual_daily_closure) ||
    !looksLikeUuid(readString(record, ['route_id'])) ||
    !looksLikeUuid(readString(record, ['route_execution_id'])) ||
    !looksLikeUuid(readString(record, ['seller_id']));
}

function translateStatus(status: string) {
  const normalized = status.toLowerCase();
  if (['closed', 'completed', 'cerrada', 'completada', 'finalizada'].includes(normalized)) return 'Finalizada';
  if (['active', 'en_proceso', 'in_progress'].includes(normalized)) return 'En proceso';
  if (['pending', 'pendiente'].includes(normalized)) return 'Pendiente';
  if (['cancelled', 'canceled', 'cancelada'].includes(normalized)) return 'Cancelada';
  return status || 'Estado no disponible';
}

function countCompletedVisits(visits: AnyRecord[]) {
  return visits.filter(isFinishedReceptionVisit).length;
}

function isFinishedReceptionVisit(visit: AnyRecord) {
  const status = readString(visit, ['status']).toLowerCase();
  const outcome = readString(visit, ['outcome', 'final_outcome', 'finalOutcome', 'result']).toUpperCase();
  const state = readString(visit, ['state', 'visit_state', 'visitState']).toUpperCase();

  return ['cerrada', 'completed', 'closed', 'completada', 'finalizada', 'venta_realizada', 'sin_venta', 'tienda_cerrada', 'no_estaba_tendero'].includes(status) ||
    ['VENTA_REALIZADA', 'SIN_VENTA', 'TIENDA_CERRADA', 'NO_ESTABA_TENDERO'].includes(outcome) ||
    ['CERRADA', 'COMPLETED', 'CLOSED', 'COMPLETADA', 'FINALIZADA'].includes(state) ||
    Boolean(visit.departure_at ?? visit.finished_at ?? visit.completed_at);
}

function summarizeProductQuantities(rows: AnyRecord[], productNames: Map<string, string>, productPrices: Map<string, number>) {
  const totals = new Map<string, ProductQuantitySummary>();

  for (const row of rows) {
    const productId = readString(row, ['product_id']);
    if (!productId) continue;

    const directName = readString(row, ['product_name', 'name', 'product_code']);
    const productName = !looksLikeUuid(directName) && directName ? directName : productNames.get(productId) ?? PRODUCT_NAME_UNAVAILABLE;
    const unitPrice = readNumber(row, ['unit_price', 'price', 'sale_price'], Number.NaN);
    const quantity = readNumber(row, ['quantity', 'remaining_quantity', 'qty'], 0);
    const current = totals.get(productId);
    totals.set(productId, {
      productId,
      productName: current?.productName ?? productName,
      quantity: (current?.quantity ?? 0) + quantity,
      unitPrice: current?.unitPrice ?? (Number.isFinite(unitPrice) ? unitPrice : productPrices.get(productId) ?? null),
    });
  }

  return [...totals.values()].sort((left, right) => left.productName.localeCompare(right.productName));
}

function sumBy(rows: AnyRecord[], field: string) {
  return rows.reduce((total, row) => total + readNumber(row, [field]), 0);
}

function calculateWorkedMinutes(startedAt: string | null, finishedAt: string | null) {
  if (!startedAt || !finishedAt) return 0;
  const start = new Date(startedAt).getTime();
  const finish = new Date(finishedAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(finish) || finish <= start) return 0;
  return Math.round((finish - start) / 60000);
}

function looksLikeUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
