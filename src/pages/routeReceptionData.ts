import { offlineDb } from '@/lib/offline/db';
import { supabase } from '@/lib/supabase/client';

export type ReceptionPriority = 'high' | 'medium' | 'low' | 'normal';
export type ReceptionSyncStatus = 'synced' | 'pending' | 'error';
export type ReceptionBucket = 'pending' | 'today' | 'history';

export type ProductQuantitySummary = {
  productId: string;
  productName: string;
  quantity: number;
  unitPrice: number | null;
};

export type ReceptionRouteListItem = {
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
    totalPending: number;
    count: number;
    piecesSold: number;
  };
  changes: {
    delivered: ProductQuantitySummary[];
    received: ProductQuantitySummary[];
  };
  inventory: ProductQuantitySummary[];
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

export async function getRouteReceptionListItems(): Promise<ReceptionRouteListItem[]> {
  const closures = (await offlineDb.routeClosures.toArray()) as AnyRecord[];
  const lookups = await getReceptionLookups(closures);
  const executions = (await offlineDb.routeExecutions.toArray()) as AnyRecord[];

  return closures.map((closure) => {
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
      bucket: getReceptionBucket(closure),
    };
  });
}

export async function getRouteReceptionDetail(routeClosureId: string): Promise<RouteReceptionDetail | null> {
  const closure = await findClosure(routeClosureId);
  if (!closure) return null;

  const lookups = await getReceptionLookups([closure]);
  const routeId = readString(closure, ['route_id']);
  const sellerId = readString(closure, ['seller_id']);
  const executions = (await offlineDb.routeExecutions.toArray()) as AnyRecord[];
  const execution = findExecutionForClosure(closure, executions, routeId, sellerId);
  const assignment = findAssignmentForClosure(closure, lookups.assignments, routeId, sellerId);
  const visits = await getRouteVisits(routeId, sellerId);
  const visitIds = getIdentitySet(visits);
  const sales = await getRouteSales(sellerId, visitIds);
  const saleIds = getIdentitySet(sales);
  const [saleItems, payments, changes, inventory, closureItems] = await Promise.all([
    getSaleItems(saleIds),
    getRoutePayments(sellerId, visitIds),
    getRouteChanges(visitIds),
    getInventory(sellerId),
    getClosureItems(closure),
  ]);
  const changeIds = getIdentitySet(changes);
  const changeItems = await getChangeItems(changeIds);
  await enrichProductNames(lookups.productNames, [
    ...saleItems,
    ...changeItems,
    ...inventory,
    ...closureItems,
  ]);
  const assigned = readNumber(closure, ['assigned_stores', 'total_stores'], visits.length);
  const visited = readNumber(closure, ['visited_stores', 'completed_stores'], countCompletedVisits(visits));
  const pending = readNumber(closure, ['pending_stores'], Math.max(assigned - visited, 0));
  const totalSold = readNumber(closure, ['total_sold'], sumBy(sales, 'total'));
  const totalCollected = readNumber(closure, ['total_collected'], sumBy(payments, 'amount'));
  const piecesSold = readNumber(closure, ['pieces_sold'], sumBy(saleItems, 'quantity'));
  const salesCount = readNumber(closure, ['sales_count'], sales.length);
  const startedAt = readString(execution ?? closure, ['started_at', 'startedAt']) || null;
  const finishedAt = readString(closure, ['closed_at', 'finished_at', 'completed_at']) || readString(execution, ['completed_at']) || null;
  const workedMinutes = readNumber(closure, ['worked_minutes'], calculateWorkedMinutes(startedAt, finishedAt));
  const completion = assigned > 0 ? Math.round((visited / assigned) * 100) : 0;
  const syncStatus = getSyncStatus(closure);

  return {
    routeCode: getRouteCode(closure, execution, assignment, lookups.routesById),
    routeName: getRouteName(closure, execution, assignment, lookups.routesById),
    sellerName: getSellerName(closure, execution, assignment, lookups.authProfiles, lookups.sellersById),
    status: translateStatus(readString(closure, ['status']) || readString(execution, ['status'])),
    syncStatus,
    syncLabel: getSyncLabel(syncStatus),
    priority: getPriorityLabel(getPriorityFromMinutes(getMinutesSince(finishedAt))).toLowerCase() === 'alta' ? 'Alta' : getPriorityLabel(getPriorityFromMinutes(getMinutesSince(finishedAt))).toLowerCase() === 'media' ? 'Media' : 'Baja',
    date: finishedAt ?? readString(closure, ['created_at']) ?? null,
    startedAt,
    finishedAt,
    workedMinutes,
    visits: {
      assigned,
      visited,
      pending,
      completion,
    },
    sales: {
      totalSold,
      totalCollected,
      totalPending: Math.max(totalSold - totalCollected, 0),
      count: salesCount,
      piecesSold,
    },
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
    inventory: summarizeProductQuantities(closureItems.length > 0 ? closureItems : inventory, lookups.productNames, lookups.productPrices),
    observations: readString(closure, ['observations', 'notes', 'comment']),
  };
}

export function formatReceptionDate(value: string | null) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return new Intl.DateTimeFormat('es-MX', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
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

async function getReceptionLookups(seedRecords: AnyRecord[]): Promise<ReceptionLookups> {
  const [assignments, authProfiles, productLookup] = await Promise.all([
    offlineDb.routeAssignments.toArray() as Promise<AnyRecord[]>,
    offlineDb.authProfiles.toArray() as Promise<AnyRecord[]>,
    getProductLookup(),
  ]);
  const routeIds = getUniqueValues([...seedRecords, ...assignments], ['route_id']);
  const sellerIds = getUniqueValues([...seedRecords, ...assignments], ['seller_id', 'user_id']);
  const [routesById, sellersById] = await Promise.all([getRemoteRoutesById(routeIds), getRemoteSellersById(sellerIds)]);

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

  const closures = (await offlineDb.routeClosures.toArray()) as AnyRecord[];
  return closures.find((closure) => [closure.local_id, closure.id, closure.remote_id].some((value) => String(value ?? '') === routeClosureId)) ?? null;
}

function findExecutionForClosure(closure: AnyRecord, executions: AnyRecord[], routeId: string, sellerId: string) {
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

async function getRouteSales(sellerId: string, visitIds: Set<string>) {
  if (!sellerId) return [] as AnyRecord[];
  const rows = (await offlineDb.sales.where('seller_id').equals(sellerId).toArray()) as AnyRecord[];
  return rows.filter((sale) => visitIds.has(readString(sale, ['visit_id'])));
}

async function getSaleItems(saleIds: Set<string>) {
  const rows = (await offlineDb.saleItems.toArray()) as AnyRecord[];
  return rows.filter((item) => saleIds.has(readString(item, ['sale_id'])));
}

async function getRoutePayments(sellerId: string, visitIds: Set<string>) {
  if (!sellerId) return [] as AnyRecord[];
  const rows = (await offlineDb.payments.where('seller_id').equals(sellerId).toArray()) as AnyRecord[];
  return rows.filter((payment) => visitIds.has(readString(payment, ['visit_id'])));
}

async function getRouteChanges(visitIds: Set<string>) {
  const rows = (await offlineDb.changes.toArray()) as AnyRecord[];
  return rows.filter((change) => visitIds.has(readString(change, ['visit_id'])));
}

async function getChangeItems(changeIds: Set<string>) {
  const rows = (await offlineDb.changeItems.toArray()) as AnyRecord[];
  return rows.filter((item) => changeIds.has(readString(item, ['change_id'])));
}

async function getInventory(sellerId: string) {
  if (!sellerId) return [] as AnyRecord[];
  return (await offlineDb.inventory.where('seller_id').equals(sellerId).toArray()) as AnyRecord[];
}

async function getClosureItems(closure: AnyRecord) {
  const closureIds = getIdentitySet([closure]);
  const rows = (await offlineDb.routeClosureItems.toArray()) as AnyRecord[];
  return rows.filter((item) => closureIds.has(readString(item, ['route_closure_id'])));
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
  const receivedAt = readString(record, ['received_at']);
  const status = readString(record, ['reception_status', 'status']).toLowerCase();
  if (receivedAt) return isToday(receivedAt) ? 'today' : 'history';
  return status === 'received' || status === 'received_with_differences' ? 'today' : 'pending';
}

function isToday(dateValue: string) {
  const date = new Date(dateValue);
  const today = new Date();
  return (
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate()
  );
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
  const status = readString(record, ['sync_status']).toLowerCase();
  if (status === 'synced') return 'synced';
  if (status === 'error') return 'error';
  return 'pending';
}

function getSyncLabel(status: ReceptionSyncStatus) {
  if (status === 'synced') return 'Sincronizada';
  if (status === 'error') return 'Error de sincronización';
  return 'Pendiente de sincronización';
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
  return visits.filter((visit) => ['cerrada', 'completed', 'closed', 'completada'].includes(readString(visit, ['status']).toLowerCase())).length;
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
