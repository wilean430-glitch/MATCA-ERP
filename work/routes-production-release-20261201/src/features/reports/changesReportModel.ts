import { businessDateKey, canonicalCommercialRows } from '@/domain/seller-operation/journeyPeriod';
import type { ReportRow } from './salesReportModel';

export type ChangesSource = { headers: ReportRow[]; items: ReportRow[]; stores: ReportRow[]; products: ReportRow[]; profiles: ReportRow[]; fetchedAt: string };
export const changeReasons: Record<string, string> = { CAMBIO_SABOR: 'Cambio de sabor', PRODUCTO_DANADO: 'Producto dañado', PRODUCTO_VENCIDO: 'Producto vencido' };
export type ChangeLine = { id: string; productName: string; quantity: number | null; direction: string };
export type ReportChange = { id: string; date: string; day: string; storeName: string; sellerId: string; sellerName: string; reason: string; reasonCode: string; received: ChangeLine[]; delivered: ChangeLine[]; other: ChangeLine[]; receivedCount: number; deliveredCount: number; warnings: string[] };
const text = (value: unknown) => String(value ?? '').trim();
const aliases = (row: ReportRow) => [row.id, row.local_id, row.remote_id].filter(Boolean).map(String);
function index(rows: ReportRow[], keys = ['id', 'local_id', 'remote_id']) {
  const result = new Map<string, ReportRow>();
  for (const row of rows) for (const key of keys) if (row[key]) result.set(String(row[key]), row);
  return result;
}

export function buildChangesReport(source: ChangesSource): ReportChange[] {
  const stores = index(source.stores), products = index(source.products), people = index(source.profiles, ['user_id']);
  const byParent = new Map<string, ReportRow[]>();
  for (const item of canonicalCommercialRows(source.items)) {
    const key = text(item.change_id), group = byParent.get(key) ?? [];
    group.push(item); byParent.set(key, group);
  }
  return canonicalCommercialRows(source.headers).map(header => {
    const store = stores.get(text(header.store_id)), person = people.get(text(header.seller_id));
    const date = text(header.created_at), day = businessDateKey(date), reasonCode = text(header.change_type);
    const warnings: string[] = [];
    const lines = aliases(header).flatMap(id => byParent.get(id) ?? []).map(item => {
      const value = item.quantity, quantity = (typeof value === 'number' || typeof value === 'string' && value.trim() !== '') ? Number(value) : NaN;
      const valid = Number.isSafeInteger(quantity) && quantity > 0;
      const direction = text(item.direction);
      if (!valid) warnings.push('Hay una cantidad que no se puede confirmar.');
      if (!['received', 'delivered'].includes(direction)) warnings.push('Hay un producto sin indicar si se recogió o se entregó.');
      const product = products.get(text(item.product_id));
      return { id: text(item.remote_id ?? item.id ?? item.local_id), productName: text(product?.name) || 'Nombre de producto no disponible', quantity: valid ? quantity : null, direction };
    });
    // One line can be referenced by several local/remote aliases. Count it once.
    const unique = [...new Map(lines.map(line => [line.id, line])).values()];
    const received = unique.filter(line => line.direction === 'received'), delivered = unique.filter(line => line.direction === 'delivered');
    const other = unique.filter(line => !['received', 'delivered'].includes(line.direction));
    if (!received.length || !delivered.length) warnings.push('Falta el desglose de productos recogidos o entregados.');
    if (!day) warnings.push('La fecha del cambio no está disponible.');
    return { id: text(header.remote_id ?? header.id ?? header.local_id), date, day,
      storeName: text(store?.name) || text(store?.commercial_name) || text(header.store_name) || 'Nombre de tienda no disponible',
      sellerId: text(header.seller_id), sellerName: text(person?.display_name) || text(person?.full_name) || 'Nombre de persona no disponible',
      reasonCode, reason: changeReasons[reasonCode] ?? 'Motivo no disponible', received, delivered, other,
      receivedCount: received.reduce((n, line) => n + (line.quantity ?? 0), 0), deliveredCount: delivered.reduce((n, line) => n + (line.quantity ?? 0), 0),
      warnings: [...new Set(warnings)] };
  }).sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
}

export function filterChanges(rows: ReportChange[], from: string, to: string, person: string, reason: string, query: string) {
  const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const search = normalize(query.trim());
  return rows.filter(row => row.day >= from && row.day <= to && (person === 'all' || row.sellerId === person)
    && (reason === 'all' || row.reasonCode === reason) && normalize([row.storeName, ...row.received.map(line => line.productName), ...row.delivered.map(line => line.productName)].join(' ')).includes(search));
}
