import { businessDateKey, isLiveCommercialRow } from '@/domain/seller-operation/journeyPeriod';

export type StoreClassification = 'Excelente' | 'Buena' | 'Regular' | 'Baja';
export type StoreAnalytics = {
  classification: StoreClassification;
  totalSold: number;
  visitCount: number;
  averageTicket: number;
  lastSaleDate: string | null;
  lastVisitDate: string | null;
  daysWithoutVisit: number | null;
  favoriteProducts: string[];
  /** Compatibility alias: both averages use the same positive purchases. */
  averagePurchase: number;
  warning: string | null;
};

type Amount = number | string | null;
export type StoreHistoryLike = {
  total?: Amount; amount?: Amount; total_amount?: Amount; total_price?: Amount; subtotal?: Amount;
  sold_at?: string | null; sale_date?: string | null; created_at?: string | null;
  date?: string | null; visit_date?: string | null;
  status?: string | null; deleted_at?: string | null; superseded_by?: string | null;
};
export type StoreVisitLike = {
  id?: string; created_at?: string | null; updated_at?: string | null;
  arrival_at?: string | null; departure_at?: string | null; visit_date?: string | null;
  visited_at?: string | null; date?: string | null; status?: string | null;
  domain_state?: string | null; administrative_closed_at?: string | null; deleted_at?: string | null;
};
export type StoreSoldProductLike = {
  product_id?: string | null; name?: string | null; product_name?: string | null; product?: string | null;
  quantity?: Amount; units?: Amount; deleted_at?: string | null; superseded_by?: string | null;
};

const DAY_MS = 86400000;
// Recency, not a revenue target: the first window covers the fortnightly cadence.
const RECENCY_DAYS = { Excelente: 14, Buena: 30, Regular: 60 } as const;
const VISIT_WARNING_DAYS = 14;
const completedStatuses = new Set(['cerrada', 'completada', 'finalizada', 'completed', 'closed', 'cancelada']);
const numeric = (value: unknown): number | null => {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};
function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const parsed = new Date(/^\d{4}-\d\d-\d\d$/.test(value) ? value + 'T12:00:00-06:00' : value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}
function firstDate(values: Array<string | null | undefined>, reference: Date): Date | null {
  for (const value of values) {
    const date = parseDate(value);
    if (date && date <= reference) return date;
  }
  return null;
}
function daysSince(date: Date, reference: Date): number {
  const midnight = (value: Date) => Date.parse(businessDateKey(value) + 'T00:00:00Z');
  return Math.max(0, Math.round((midnight(reference) - midnight(date)) / DAY_MS));
}
function saleAmount(entry: StoreHistoryLike): number {
  for (const value of [entry.total, entry.amount, entry.total_amount, entry.total_price, entry.subtotal]) {
    const amount = numeric(value);
    if (amount !== null) return amount; // Zero and negative totals must not fall through.
  }
  return 0;
}
export function isStorePurchase(entry: StoreHistoryLike): boolean {
  return isLiveCommercialRow(entry) && !['borrador', 'draft'].includes(String(entry.status ?? '').toLowerCase()) && saleAmount(entry) > 0;
}
function saleDate(entry: StoreHistoryLike, reference: Date) {
  return firstDate([entry.sold_at, entry.sale_date, entry.created_at, entry.date, entry.visit_date], reference);
}
function latest(dates: Array<Date | null>): Date | null {
  return dates.reduce<Date | null>((last, date) => date && (!last || date > last) ? date : last, null);
}
export function classifyStoreByHistory(history: StoreHistoryLike[] = [], referenceDate = new Date()): StoreClassification {
  const last = latest(history.filter(isStorePurchase).map(entry => saleDate(entry, referenceDate)));
  if (!last) return 'Baja';
  const days = daysSince(last, referenceDate);
  if (days <= RECENCY_DAYS.Excelente) return 'Excelente';
  if (days <= RECENCY_DAYS.Buena) return 'Buena';
  if (days <= RECENCY_DAYS.Regular) return 'Regular';
  return 'Baja';
}
export function buildStoreAnalytics({ history = [], visits = [], products = [], referenceDate = new Date() }: {
  history?: StoreHistoryLike[]; visits?: StoreVisitLike[]; products?: StoreSoldProductLike[]; referenceDate?: Date;
}): StoreAnalytics {
  const purchases = history.filter(isStorePurchase);
  const totalCents = purchases.reduce((sum, entry) => sum + Math.round(saleAmount(entry) * 100), 0);
  const totalSold = totalCents / 100;
  const averageTicket = purchases.length ? Math.round(totalCents / purchases.length) / 100 : 0;
  const completedVisits = visits.filter(visit => {
    const status = String(visit.status ?? '').toLowerCase();
    const finished = completedStatuses.has(status) || String(visit.domain_state ?? '').toUpperCase() === 'FINALIZADA' || Boolean(visit.administrative_closed_at);
    // A record closed for housekeeping does not prove the store was visited.
    const needsArrival = status === 'cancelada' || Boolean(visit.administrative_closed_at);
    const arrival = firstDate([visit.arrival_at, visit.visited_at, visit.visit_date, visit.date], referenceDate);
    return !visit.deleted_at && finished && (!needsArrival || Boolean(arrival));
  });
  const lastVisit = latest(completedVisits.map(visit => firstDate([visit.arrival_at, visit.visited_at, visit.visit_date, visit.date, visit.created_at], referenceDate)));
  const lastSale = latest(purchases.map(entry => saleDate(entry, referenceDate)));
  const daysWithoutVisit = lastVisit ? daysSince(lastVisit, referenceDate) : null;
  const sold = new Map<string, { name: string; quantity: number }>();
  for (const product of products) {
    const name = (product.name ?? product.product_name ?? product.product ?? '').trim();
    const quantity = numeric(product.quantity ?? product.units);
    if (!name || quantity === null || quantity <= 0 || product.deleted_at || product.superseded_by) continue;
    const key = product.product_id || name;
    sold.set(key, { name, quantity: (sold.get(key)?.quantity ?? 0) + quantity });
  }
  const favoriteProducts = [...sold.values()].sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name, 'es')).slice(0, 3).map(product => product.name);
  return {
    classification: classifyStoreByHistory(purchases, referenceDate), totalSold, visitCount: completedVisits.length,
    averageTicket, averagePurchase: averageTicket, lastSaleDate: lastSale?.toISOString() ?? null,
    lastVisitDate: lastVisit?.toISOString() ?? null, daysWithoutVisit, favoriteProducts,
    warning: daysWithoutVisit === null ? 'Sin visitas registradas.' : daysWithoutVisit >= VISIT_WARNING_DAYS ? 'Advertencia: tienda sin visita por varios días.' : null,
  };
}
