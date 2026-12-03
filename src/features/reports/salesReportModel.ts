import { businessDateKey, isLiveCommercialRow } from '@/domain/seller-operation/journeyPeriod';

export type ReportRow = Record<string, unknown>;
export type SalesSource = { sales: ReportRow[]; items: ReportRow[]; payments: ReportRow[]; stores: ReportRow[]; products: ReportRow[]; profiles: ReportRow[]; contextSales?: ReportRow[]; fetchedAt: string };
export type SaleLine = { id: string; productId: string; name: string; quantity: number; unitPrice: number; discount: number; subtotal: number };
export type SalePayment = { id: string; amount: number; method: string; date: string; reference: string };
export type ReportSale = { id: string; folio: string; date: string; day: string; sellerId: string; sellerName: string; storeName: string; total: number; subtotal: number; discount: number; lines: SaleLine[]; payments: SalePayment[]; paid: number; paymentState: string; cancelled: boolean; incomplete: boolean };
export const paymentNames: Record<string, string> = { paid: 'Cobrada', partial: 'Pago parcial', unpaid: 'Pendiente', unknown: 'Cobro por revisar', cancelled: 'Cancelada' };
const text = (v: unknown) => String(v ?? '');
const numeric = (v: unknown) => typeof v === 'number' || typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
const amount = (v: unknown) => Number.isFinite(numeric(v)) ? Math.round(numeric(v) * 100) / 100 : 0;
const aliases = (r: ReportRow) => [r.id, r.remote_id, r.local_id, r.client_uuid].filter(Boolean).map(String);
function unique(rows: ReportRow[]) {
  const seen = new Map<string, ReportRow>();
  for (const row of rows) { const id = text(row.remote_id ?? row.id ?? row.local_id); if (id) seen.set(id, row); }
  return [...seen.values()].filter(row => !row.deleted_at && !row.superseded_by);
}
export function buildSalesReport(source: SalesSource): ReportSale[] {
  const stores = new Map(source.stores.map(r => [text(r.id), r]));
  const products = new Map(source.products.map(r => [text(r.id), r]));
  const profiles = new Map(source.profiles.map(r => [text(r.user_id), r]));
  const sales = unique(source.sales), items = unique(source.items), payments = unique(source.payments).filter(isLiveCommercialRow);
  type Indexed = { row: ReportRow; index: number };
  const itemBySale = new Map<string, Indexed[]>(), paymentBySale = new Map<string, Indexed[]>(), paymentByVisit = new Map<string, Indexed[]>();
  const append = (index: Map<string, Indexed[]>, key: string, value: Indexed) => {
    const group = index.get(key); if (group) group.push(value); else index.set(key, [value]);
  };
  items.forEach((row, index) => { if (numeric(row.quantity) > 0) append(itemBySale, text(row.sale_id), { row, index }); });
  payments.forEach((row, index) => append(row.sale_id ? paymentBySale : paymentByVisit, text(row.sale_id || row.visit_id), { row, index }));
  const collect = (index: Map<string, Indexed[]>, keys: Iterable<string>) => [...keys]
    .flatMap(key => index.get(key) ?? []).sort((a, b) => a.index - b.index).map(entry => entry.row);
  const liveByVisit = new Map<string, ReportRow[]>();
  for (const sale of unique([...sales, ...(source.contextSales ?? [])]).filter(isLiveCommercialRow)) { const visit = text(sale.visit_id); if (visit) { const group = liveByVisit.get(visit); if (group) group.push(sale); else liveByVisit.set(visit, [sale]); } }
  return sales.map(sale => {
    const ids = new Set(aliases(sale)), profile = profiles.get(text(sale.seller_id)), store = stores.get(text(sale.store_id));
    const lines = collect(itemBySale, ids).map(r => ({ id: text(r.id), name: text(products.get(text(r.product_id))?.name) || 'Producto ' + text(r.product_id).slice(0, 8), productId: text(r.product_id), quantity: numeric(r.quantity), unitPrice: amount(r.unit_price), discount: amount(r.discount_amount), subtotal: amount(r.subtotal) }));
    const linked = [...ids].flatMap(id => paymentBySale.get(id) ?? []).concat(paymentByVisit.get(text(sale.visit_id)) ?? [])
      .sort((a, b) => a.index - b.index).map(entry => entry.row)
      .filter(p => p.sale_id ? ids.has(text(p.sale_id)) : isLiveCommercialRow(sale) && Boolean(sale.visit_id) && p.visit_id === sale.visit_id && liveByVisit.get(text(sale.visit_id))?.length === 1 && (!p.seller_id || p.seller_id === sale.seller_id))
      .map(p => ({ id: text(p.id), amount: amount(p.amount), method: text(p.seller_payment_method) || (/^EFECTIVO\b/i.test(text(p.reference)) ? 'Efectivo' : 'Pago registrado'), date: text(p.paid_at ?? p.created_at), reference: text(p.reference) }));
    const paid = linked.reduce((n, p) => n + Math.round(p.amount * 100), 0) / 100, total = amount(sale.total), cancelled = !isLiveCommercialRow(sale);
    const gross = lines.reduce((n, l) => n + Math.round(l.quantity * l.unitPrice * 100), 0), lineDiscount = lines.reduce((n, l) => n + Math.round(l.discount * 100), 0);
    const incomplete = !Number.isFinite(numeric(sale.total)) || total < 0 || !lines.length || gross !== Math.round(amount(sale.subtotal) * 100) || lineDiscount > Math.round(amount(sale.discount_total) * 100) || Math.round((amount(sale.subtotal) - amount(sale.discount_total)) * 100) !== Math.round(total * 100) || lines.some(l => !Number.isFinite(l.quantity) || l.unitPrice < 0 || Math.round((l.quantity * l.unitPrice - l.discount) * 100) !== Math.round(l.subtotal * 100));
    const date = text(sale.sold_at ?? sale.created_at);
    return { id: text(sale.id), folio: sale.sale_number ? 'V-' + text(sale.sale_number).padStart(4, '0') : text(sale.id).slice(0, 8), date, day: businessDateKey(date), sellerId: text(sale.seller_id), sellerName: text(profile?.display_name).trim() || text(profile?.full_name).trim() || 'Nombre de vendedor no disponible', storeName: text(store?.name).trim() || text(store?.commercial_name).trim() || 'Nombre de tienda no disponible', total, subtotal: amount(sale.subtotal), discount: amount(sale.discount_total), lines, payments: linked, paid, cancelled, incomplete,
      paymentState: cancelled ? 'cancelled' : paid >= total && total > 0 ? 'paid' : paid > 0 ? 'partial' : ['cobrada', 'pagada', 'paid'].includes(text(sale.status).toLowerCase()) || (liveByVisit.get(text(sale.visit_id))?.length ?? 0) > 1 ? 'unknown' : 'unpaid' };
  }).filter(sale => sale.day && (sale.total > 0 || sale.lines.length > 0)).sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
}
export const reportMoney = (value: number) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(value);
export const reportNumber = (value: number) => new Intl.NumberFormat('es-MX', { maximumFractionDigits: 3 }).format(value);
export function reportDate(day: string, long = false) { return new Date(day + 'T12:00:00Z').toLocaleDateString('es-MX', { timeZone: 'UTC', day: 'numeric', month: long ? 'long' : 'short', year: 'numeric' }); }
export function periodBounds(day: string, period: string): [string, string] {
  const start = new Date(day + 'T12:00:00Z'), end = new Date(start);
  if (!Number.isFinite(start.getTime())) return ['', ''];
  if (period === 'week') { start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7); end.setTime(start.getTime()); end.setUTCDate(end.getUTCDate() + 6); }
  if (period === 'month') { start.setUTCDate(1); end.setUTCMonth(end.getUTCMonth() + 1, 0); }
  return [start.toISOString().slice(0, 10), end.toISOString().slice(0, 10)];
}
export const salesTotal = (sales: ReportSale[]) => sales.filter(s => !s.cancelled).reduce((n, s) => n + Math.round(s.total * 100), 0) / 100;
export function filterHistory(sales: ReportSale[], from: string, to: string, person: string, query: string, status: string) {
  const normalized = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return sales.filter(s => (!from || s.day >= from) && (!to || s.day <= to) && (person === 'all' || s.sellerId === person) && (status === 'all' || s.paymentState === status) && normalized(s.storeName + ' ' + s.folio).includes(normalized(query.trim())));
}

