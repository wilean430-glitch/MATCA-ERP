import { supabase } from '@/lib/supabase/client';
import { canonicalCommercialRows } from '@/domain/seller-operation/journeyPeriod';
import { offlineDb } from '@/lib/offline/db';
import { createUuidV4 } from '@/lib/offline/offlineTypes';
import { enqueueOfflineOperation } from '@/lib/offline/sync-engine';
import { getSyncIdentity } from '@/lib/offline/syncIdentity';
import { readRemotePages } from '@/lib/offline/readRemotePages';

export type LocalRecord = Record<string, unknown>;

export type ProspectistRule = {
  userId: string;
  commissionMode: 'percent' | 'fixed';
  commissionPercent: number;
  commissionFixedAmount: number;
  weeklySupport: number;
  notes: string;
  updatedAt: string;
};

export type ProspectistProductSuggestion = {
  productId: string;
  productName: string;
  unitPrice: number;
  commissionPerPiece: number;
  matcaNetPerPiece: number;
  weekdayAverage: number;
  recentAverage: number;
  prospectingExtra: number;
  stock: number;
  suggestedLoad: number;
  productionNeed: number;
};

export type ProspectistIntelligence = {
  sellerId: string;
  sellerName: string;
  salesAmount: number;
  salesCount: number;
  piecesSold: number;
  commissionAmount: number;
  weeklySupport: number;
  totalSuggestedPieces: number;
  totalProductionNeed: number;
  activeProspects: number;
  convertedProspects: number;
  products: ProspectistProductSuggestion[];
};

export type ProspectistCommissionPayment = {
  id: string;
  userId: string;
  requestedAmount: number;
  paidAmount: number;
  note: string;
  createdAt: string;
};

export type ProspectistSharedResult<T> = {
  data: T;
  remoteAvailable: boolean;
  message?: string;
};

const STORAGE_KEY = 'matca-prospectist-rules-v1';
const PAYMENTS_STORAGE_KEY = 'matca-prospectist-commission-payments-v1';

export function getDefaultProspectistRule(userId: string): ProspectistRule {
  return {
    userId,
    commissionMode: 'percent',
    commissionPercent: 0,
    commissionFixedAmount: 0,
    weeklySupport: 0,
    notes: '',
    updatedAt: new Date().toISOString(),
  };
}

export function loadProspectistRules(): Record<string, ProspectistRule> {
  if (typeof localStorage === 'undefined') return {};

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, ProspectistRule>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveProspectistRule(rule: ProspectistRule) {
  if (typeof localStorage === 'undefined') return;
  const current = loadProspectistRules();
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...current, [rule.userId]: rule }));
}

export async function loadProspectistRulesShared(userIds?: string[]): Promise<ProspectistSharedResult<Record<string, ProspectistRule>>> {
  const localRules = loadProspectistRules();

  if (!navigator.onLine) {
    return { data: localRules, remoteAvailable: false, message: 'Sin internet. Usando reglas guardadas en este dispositivo.' };
  }

  try {
    let query = supabase
      .from('prospectist_rules')
      .select('user_id, commission_mode, commission_percent, commission_fixed_amount, weekly_support, notes, updated_at');

    if (userIds?.length) query = query.in('user_id', userIds);

    const { data, error } = await query;
    if (error) throw error;

    const remoteRules = Object.fromEntries(
      (data ?? []).map((row) => {
        const rule = ruleFromRemoteRow(row as LocalRecord);
        return [rule.userId, rule] as const;
      }),
    );
    const mergedRules = { ...localRules, ...remoteRules };
    saveProspectistRules(mergedRules);

    return { data: mergedRules, remoteAvailable: true };
  } catch (error) {
    return {
      data: localRules,
      remoteAvailable: false,
      message: getSharedDataErrorMessage(error, 'reglas de comision'),
    };
  }
}

export async function saveProspectistRuleShared(rule: ProspectistRule): Promise<ProspectistSharedResult<ProspectistRule>> {
  const normalizedRule = normalizeProspectistRule(rule);

  if (!navigator.onLine) {
    saveProspectistRule(normalizedRule);
    return { data: normalizedRule, remoteAvailable: false, message: 'Regla guardada en este dispositivo. Se compartira cuando haya internet.' };
  }

  try {
    const { data, error } = await supabase
      .from('prospectist_rules')
      .upsert(remoteRowFromRule(normalizedRule), { onConflict: 'user_id' })
      .select('user_id, commission_mode, commission_percent, commission_fixed_amount, weekly_support, notes, updated_at')
      .single();

    if (error) throw error;

    const savedRule = ruleFromRemoteRow(data as LocalRecord);
    saveProspectistRule(savedRule);

    return { data: savedRule, remoteAvailable: true };
  } catch (error) {
    saveProspectistRule(normalizedRule);
    return {
      data: normalizedRule,
      remoteAvailable: false,
      message: getSharedDataErrorMessage(error, 'reglas de comision'),
    };
  }
}

export function loadProspectistCommissionPayments(): ProspectistCommissionPayment[] {
  if (typeof localStorage === 'undefined') return [];

  try {
    const raw = localStorage.getItem(PAYMENTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ProspectistCommissionPayment[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveProspectistCommissionPayment(payment: Omit<ProspectistCommissionPayment, 'id' | 'createdAt'>) {
  if (typeof localStorage === 'undefined') return null;

  const record: ProspectistCommissionPayment = {
    ...payment,
    id: `commission-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    createdAt: new Date().toISOString(),
  };
  const current = loadProspectistCommissionPayments();
  localStorage.setItem(PAYMENTS_STORAGE_KEY, JSON.stringify([record, ...current]));
  return record;
}

export async function loadProspectistCommissionPaymentsShared(userId?: string, localOnly = false): Promise<ProspectistSharedResult<ProspectistCommissionPayment[]>> {
  const durablePayments = (await offlineDb.commissionPayments.toArray()).map(paymentFromRemoteRow);
  const localPayments = mergeCommissionPayments(durablePayments, loadProspectistCommissionPayments());

  if (!navigator.onLine || localOnly) {
    return { data: userId ? localPayments.filter((payment) => payment.userId === userId) : localPayments, remoteAvailable: false };
  }

  try {
    const data = await readRemotePages((from, to) => {
    let query = supabase
      .from('prospectist_commission_payments')
      .select('id, user_id, requested_amount, paid_amount, note, created_at')
      .order('id').range(from, to);

    if (userId) query = query.eq('user_id', userId);

    return query;
    });

    const remotePayments = (data ?? []).map((row) => paymentFromRemoteRow(row as LocalRecord));
    saveProspectistCommissionPayments(mergeCommissionPayments(remotePayments, localPayments));

    const pending = (await offlineDb.commissionPayments.toArray()).filter(row => row.sync_status !== 'synced' && (!userId || row.user_id === userId)).map(paymentFromRemoteRow);
    return { data: mergeCommissionPayments(remotePayments, pending), remoteAvailable: true };
  } catch (error) {
    return {
      data: userId ? localPayments.filter((payment) => payment.userId === userId) : localPayments,
      remoteAvailable: false,
      message: getSharedDataErrorMessage(error, 'pagos de comision'),
    };
  }
}

export async function saveProspectistCommissionPaymentShared(
  payment: Omit<ProspectistCommissionPayment, 'id' | 'createdAt'>,
): Promise<ProspectistSharedResult<ProspectistCommissionPayment | null>> {
  const actor = getSyncIdentity().userId;
  if (!actor) throw new Error('Inicia sesion para registrar el movimiento de comision.');
  if (![payment.requestedAmount, payment.paidAmount].every(value => Number.isFinite(value) && value >= 0)) throw new Error('El importe de la comision no es valido.');
  const localRecord = { ...payment, id: createUuidV4(), createdAt: new Date().toISOString() };
  const payload = { ...remoteRowFromPayment(localRecord), created_by: actor };
  await offlineDb.transaction('rw', offlineDb.commissionPayments, offlineDb.syncQueue, async () => {
    await offlineDb.commissionPayments.put({ ...payload, local_id: localRecord.id, remote_id: null, sync_status: 'pending',
      created_offline_at: localRecord.createdAt, updated_offline_at: localRecord.createdAt });
    await enqueueOfflineOperation({ localId: localRecord.id, entityName: 'commission_payment', tableName: 'prospectist_commission_payments', operation: 'insert', payload });
  });

  if (!navigator.onLine) {
    return { data: localRecord, remoteAvailable: false, message: 'Movimiento guardado en este dispositivo. Se compartira cuando haya internet.' };
  }

  try {
    const { processSyncQueue } = await import('@/lib/offline/syncProcessor');
    await processSyncQueue();
    const uploaded = (await offlineDb.commissionPayments.get(localRecord.id))?.sync_status === 'synced';
    return { data: localRecord, remoteAvailable: uploaded, message: uploaded ? undefined : 'Movimiento guardado en este equipo y pendiente de confirmacion del servidor.' };
  } catch (error) {
    return {
      data: localRecord,
      remoteAvailable: false,
      message: getSharedDataErrorMessage(error, 'pagos de comision'),
    };
  }
}

export function buildProspectistIntelligence(input: {
  sellerId: string;
  sellerName: string;
  rule: ProspectistRule;
  sales: LocalRecord[];
  saleItems: LocalRecord[];
  products: LocalRecord[];
  inventory: LocalRecord[];
  prospects: LocalRecord[];
  date?: Date;
}): ProspectistIntelligence {
  const date = input.date ?? new Date();
  const sellerSales = canonicalCommercialRows(input.sales).filter((sale) => readString(sale, ['seller_id', 'seller_operator_id', 'user_id']) === input.sellerId);
  const salesForDay = filterSalesByWeekday(sellerSales, date.getDay());
  const scopedSales = salesForDay.length > 0 ? salesForDay : sellerSales;
  const scopedSaleIds = new Set(scopedSales.flatMap(getIdentityAliases));
  const allSellerSaleIds = new Set(sellerSales.flatMap(getIdentityAliases));
  const finishedProducts = input.products.filter(isFinishedProduct);
  const productNames = new Map(finishedProducts.map((product) => [getIdentity(product), readString(product, ['name', 'commercial_name', 'sku']) || 'Producto']));
  const productPrices = new Map(finishedProducts.map((product) => [getIdentity(product), getProductPrice(product)]));
  const stockByProduct = buildStockByProduct(input.inventory, input.sellerId);
  const sellerSaleItems = canonicalCommercialRows(input.saleItems).filter((item) => allSellerSaleIds.has(readString(item, ['sale_id', 'saleId'])));
  const latestSaleItemByProduct = getLatestSaleItemByProduct(sellerSaleItems);
  const recentByProduct = groupQuantityByProduct(sellerSaleItems);
  const weekdayByProduct = groupQuantityByProduct(sellerSaleItems.filter((item) => scopedSaleIds.has(readString(item, ['sale_id', 'saleId']))));
  const prospectSignals = buildProspectingSignals(input.prospects, sellerSaleItems, input.sellerId);
  const weekdayDivisor = Math.max(1, countDistinctSaleDays(scopedSales));
  const recentDivisor = Math.max(1, countDistinctSaleDays(sellerSales));
  const catalogProductIds = finishedProducts.map(getIdentity).filter(Boolean);
  const productIds = new Set([...catalogProductIds, ...weekdayByProduct.keys(), ...recentByProduct.keys(), ...prospectSignals.firstSaleByProduct.keys(), ...stockByProduct.keys()]);

  const suggestions = [...productIds]
    .map((productId) => {
      const weekdayAverage = Math.ceil(Number(weekdayByProduct.get(productId) ?? 0) / weekdayDivisor);
      const recentAverage = Math.ceil(Number(recentByProduct.get(productId) ?? 0) / recentDivisor);
      const base = Math.max(weekdayAverage, recentAverage);
      const prospectingExtra = calculateProspectingExtra(productId, base, prospectSignals);
      const suggestedLoad = base + prospectingExtra;
      const stock = Number(stockByProduct.get(productId) ?? 0);
      const latestSaleItem = latestSaleItemByProduct.get(productId);
      const unitPrice = latestSaleItem ? getSaleItemUnitPrice(latestSaleItem, Number(productPrices.get(productId) ?? 0)) : Number(productPrices.get(productId) ?? 0);
      const commissionPerPiece = calculateCommissionPerPiece(unitPrice, input.rule);

      return {
        productId,
        productName: productNames.get(productId) ?? 'Producto',
        unitPrice,
        commissionPerPiece,
        matcaNetPerPiece: Math.max(0, unitPrice - commissionPerPiece),
        weekdayAverage,
        recentAverage,
        prospectingExtra,
        stock,
        suggestedLoad,
        productionNeed: Math.max(0, suggestedLoad - stock),
      };
    })
    .sort((left, right) => right.productionNeed - left.productionNeed || right.suggestedLoad - left.suggestedLoad || left.productName.localeCompare(right.productName));

  const salesAmount = sellerSales.reduce((total, sale) => total + readNumber(sale, ['total', 'amount', 'total_amount']), 0);
  const piecesSold = sellerSaleItems.reduce((total, item) => total + Math.max(0, readNumber(item, ['quantity', 'qty', 'units'])), 0);
  const commissionMode = input.rule.commissionMode ?? 'percent';
  const commissionAmount = calculatePieceCommission({
    mode: commissionMode,
    percent: input.rule.commissionPercent,
    fixedAmount: input.rule.commissionFixedAmount,
    saleItems: sellerSaleItems,
    products: finishedProducts,
  });

  return {
    sellerId: input.sellerId,
    sellerName: input.sellerName,
    salesAmount,
    salesCount: sellerSales.length,
    piecesSold,
    commissionAmount,
    weeklySupport: Math.max(0, input.rule.weeklySupport),
    totalSuggestedPieces: suggestions.reduce((total, item) => total + item.suggestedLoad, 0),
    totalProductionNeed: suggestions.reduce((total, item) => total + item.productionNeed, 0),
    activeProspects: prospectSignals.activeProspects,
    convertedProspects: prospectSignals.convertedProspects,
    products: suggestions,
  };
}

export function getProfileName(profile: LocalRecord) {
  const profileData = profile.profile && typeof profile.profile === 'object' ? profile.profile as LocalRecord : {};
  return readString(profileData, ['display_name', 'full_name', 'name', 'email']) || readString(profile, ['display_name', 'full_name', 'name', 'email', 'user_id']) || 'Prospectista';
}

function isFinishedProduct(product: LocalRecord) {
  const itemType = readString(product, ['item_type', 'itemType']).toUpperCase();
  if (itemType === 'MATERIA_PRIMA') return false;
  if (product.is_raw_material === true) return false;
  if (readString(product, ['is_raw_material']).toLowerCase() === 'true') return false;
  return true;
}

function filterSalesByWeekday(sales: LocalRecord[], weekday: number) {
  return sales.filter((sale) => {
    const date = readFirstDate(sale, ['sold_at', 'created_at', 'updated_at']);
    return date ? date.getDay() === weekday : false;
  });
}

function buildStockByProduct(inventory: LocalRecord[], sellerId: string) {
  const result = new Map<string, number>();
  for (const item of inventory) {
    const ownerId = readString(item, ['seller_id', 'sellerId', 'user_id']);
    if (ownerId && ownerId !== sellerId) continue;
    const productId = readString(item, ['product_id', 'productId']);
    if (!productId) continue;
    result.set(productId, Number(result.get(productId) ?? 0) + readNumber(item, ['quantity', 'stock', 'current_stock', 'available_quantity']));
  }
  return result;
}

function groupQuantityByProduct(items: LocalRecord[]) {
  const result = new Map<string, number>();
  for (const item of items) {
    const productId = readString(item, ['product_id', 'productId']);
    if (!productId) continue;
    result.set(productId, Number(result.get(productId) ?? 0) + Math.max(0, readNumber(item, ['quantity', 'qty', 'units'])));
  }
  return result;
}

function buildProspectingSignals(prospects: LocalRecord[], saleItems: LocalRecord[], sellerId: string) {
  const ownedProspects = prospects.filter((prospect) => {
    const owner = readString(prospect, ['prospectist_user_id', 'assigned_user_id', 'seller_id', 'user_id']);
    return !owner || owner === sellerId;
  });
  const activeProspects = ownedProspects.filter((prospect) => !['PERDIDO', 'CONSOLIDADO'].includes(readString(prospect, ['status']).toUpperCase())).length;
  const firstSaleIds = ownedProspects.map((prospect) => readString(prospect, ['first_sale_id', 'firstSaleId'])).filter(Boolean);
  const firstSaleIdSet = new Set(firstSaleIds);
  const firstSaleByProduct = groupQuantityByProduct(saleItems.filter((item) => firstSaleIdSet.has(readString(item, ['sale_id', 'saleId']))));

  return {
    activeProspects,
    convertedProspects: firstSaleIds.length,
    firstSaleByProduct,
  };
}

function calculateProspectingExtra(productId: string, base: number, signals: ReturnType<typeof buildProspectingSignals>) {
  if (signals.activeProspects <= 0) return 0;

  const firstSaleQuantity = Number(signals.firstSaleByProduct.get(productId) ?? 0);
  if (firstSaleQuantity > 0 && signals.convertedProspects > 0) {
    const firstSaleAverage = firstSaleQuantity / signals.convertedProspects;
    const activityFactor = Math.min(3, Math.max(1, Math.ceil(signals.activeProspects / Math.max(1, signals.convertedProspects))));
    return Math.ceil(firstSaleAverage * activityFactor);
  }

  if (base <= 0) return 0;
  return Math.ceil(base * Math.min(0.35, 0.12 * signals.activeProspects));
}

function calculatePieceCommission(input: {
  mode: ProspectistRule['commissionMode'];
  percent: number;
  fixedAmount: number;
  saleItems: LocalRecord[];
  products: LocalRecord[];
}) {
  const productPriceById = new Map(
    input.products.map((product) => [
      getIdentity(product),
      readNumber(product, ['sale_price', 'price', 'unit_price', 'public_price', 'selling_price']),
    ]),
  );

  return input.saleItems.reduce((total, item) => {
    const quantity = Math.max(0, readNumber(item, ['quantity', 'qty', 'units']));
    if (quantity <= 0) return total;

    if (input.mode === 'fixed') {
      return total + quantity * Math.max(0, input.fixedAmount ?? 0);
    }

    const productId = readString(item, ['product_id', 'productId']);
    const unitPrice = getSaleItemUnitPrice(item, Number(productPriceById.get(productId) ?? 0));
    return total + calculateCommissionPerPiece(unitPrice, {
      userId: '',
      commissionMode: input.mode,
      commissionPercent: input.percent,
      commissionFixedAmount: input.fixedAmount,
      weeklySupport: 0,
      notes: '',
      updatedAt: '',
    }) * quantity;
  }, 0);
}

function calculateCommissionPerPiece(unitPrice: number, rule: ProspectistRule) {
  if (rule.commissionMode === 'fixed') return Math.max(0, rule.commissionFixedAmount ?? 0);
  return unitPrice * (Math.max(0, rule.commissionPercent) / 100);
}

function saveProspectistRules(rules: Record<string, ProspectistRule>) {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(rules));
}

function saveProspectistCommissionPayments(payments: ProspectistCommissionPayment[]) {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(PAYMENTS_STORAGE_KEY, JSON.stringify(payments));
}

function normalizeProspectistRule(rule: ProspectistRule): ProspectistRule {
  return {
    ...getDefaultProspectistRule(rule.userId),
    ...rule,
    commissionMode: rule.commissionMode === 'fixed' ? 'fixed' : 'percent',
    commissionPercent: Math.max(0, Number(rule.commissionPercent) || 0),
    commissionFixedAmount: Math.max(0, Number(rule.commissionFixedAmount) || 0),
    weeklySupport: Math.max(0, Number(rule.weeklySupport) || 0),
    notes: String(rule.notes ?? ''),
    updatedAt: rule.updatedAt || new Date().toISOString(),
  };
}

function ruleFromRemoteRow(row: LocalRecord): ProspectistRule {
  return normalizeProspectistRule({
    userId: readString(row, ['user_id']),
    commissionMode: readString(row, ['commission_mode']) === 'fixed' ? 'fixed' : 'percent',
    commissionPercent: readNumber(row, ['commission_percent']),
    commissionFixedAmount: readNumber(row, ['commission_fixed_amount']),
    weeklySupport: readNumber(row, ['weekly_support']),
    notes: readString(row, ['notes']),
    updatedAt: readString(row, ['updated_at']) || new Date().toISOString(),
  });
}

function remoteRowFromRule(rule: ProspectistRule) {
  return {
    user_id: rule.userId,
    commission_mode: rule.commissionMode,
    commission_percent: rule.commissionPercent,
    commission_fixed_amount: rule.commissionFixedAmount,
    weekly_support: rule.weeklySupport,
    notes: rule.notes,
    updated_at: rule.updatedAt,
  };
}

function paymentFromRemoteRow(row: LocalRecord): ProspectistCommissionPayment {
  return {
    id: readString(row, ['id']),
    userId: readString(row, ['user_id']),
    requestedAmount: readNumber(row, ['requested_amount']),
    paidAmount: readNumber(row, ['paid_amount']),
    note: readString(row, ['note']),
    createdAt: readString(row, ['created_at']) || new Date().toISOString(),
  };
}

function remoteRowFromPayment(payment: ProspectistCommissionPayment) {
  const row: Record<string, unknown> = {
    user_id: payment.userId,
    requested_amount: payment.requestedAmount,
    paid_amount: payment.paidAmount,
    note: payment.note,
    created_at: payment.createdAt,
  };

  if (isUuid(payment.id)) row.id = payment.id;
  return row;
}

function mergeCommissionPayments(primary: ProspectistCommissionPayment[], secondary: ProspectistCommissionPayment[]) {
  const result = new Map<string, ProspectistCommissionPayment>();
  for (const payment of [...secondary, ...primary]) {
    result.set(payment.id, payment);
  }

  return [...result.values()].sort((left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime());
}

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function getSharedDataErrorMessage(error: unknown, label: string) {
  const message = error instanceof Error ? error.message : String((error as { message?: unknown } | null)?.message ?? '');
  if (message.includes('prospectist_') || message.includes('schema cache') || message.includes('does not exist')) {
    return `La base aun no tiene la tabla compartida de ${label}. Se uso respaldo local.`;
  }
  return `No se pudieron sincronizar ${label}. Se uso respaldo local.`;
}

function getLatestSaleItemByProduct(items: LocalRecord[]) {
  const result = new Map<string, LocalRecord>();
  for (const item of items) {
    const productId = readString(item, ['product_id', 'productId']);
    if (!productId) continue;
    result.set(productId, item);
  }
  return result;
}

function getProductPrice(product: LocalRecord) {
  return readNumber(product, ['sale_price', 'price', 'unit_price', 'public_price', 'selling_price']);
}

function getSaleItemUnitPrice(item: LocalRecord, fallback: number) {
  const directPrice = readNumber(item, ['unit_price', 'price', 'sale_price', 'unitPrice'], 0);
  if (directPrice > 0) return directPrice;

  const quantity = Math.max(0, readNumber(item, ['quantity', 'qty', 'units']));
  const lineTotal = readNumber(item, ['subtotal', 'total', 'amount', 'total_amount'], 0);
  if (quantity > 0 && lineTotal > 0) return lineTotal / quantity;

  return fallback;
}

function countDistinctSaleDays(sales: LocalRecord[]) {
  return new Set(
    sales
      .map((sale) => readFirstDate(sale, ['sold_at', 'created_at', 'updated_at'])?.toISOString().slice(0, 10))
      .filter(Boolean),
  ).size;
}

function getIdentity(record: LocalRecord) {
  return readString(record, ['id', 'remote_id', 'local_id']);
}

function getIdentityAliases(record: LocalRecord) {
  return [...new Set([record.id, record.local_id, record.remote_id].map((value) => String(value ?? '')).filter(Boolean))];
}

function readFirstDate(record: LocalRecord, keys: string[]) {
  for (const key of keys) {
    const value = record[key];
    if (!value) continue;
    const date = new Date(String(value));
    if (!Number.isNaN(date.getTime())) return date;
  }
  return null;
}

function readString(record: LocalRecord, keys: string[]) {
  for (const key of keys) {
    const value = record[key];
    if (value !== undefined && value !== null && String(value).trim()) return String(value);
  }
  return '';
}

function readNumber(record: LocalRecord, keys: string[], fallback = 0) {
  for (const key of keys) {
    const value = Number(record[key]);
    if (Number.isFinite(value)) return value;
  }
  return fallback;
}
