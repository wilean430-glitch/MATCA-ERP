import { offlineDb } from '@/lib/offline/db';
import { businessDateKey, canonicalCommercialRows } from '@/domain/seller-operation/journeyPeriod';
import { reportDayStart } from '@/features/reports/reportDateRange';

export type HomeSignals = { pendingLiquidations: number; pendingLoads: number; syncIssues: number; inventoryRisks: number; salesToday: number };
type Row = Record<string, unknown>;
const closed = new Set(['closed', 'cerrada', 'received']);
export const pendingClosure = (row: Row) => !closed.has(String(row.status ?? '').toLowerCase())
  && !closed.has(String(row.reception_status ?? '').toLowerCase());
export const pendingLoad = (row: Row) => !row.inventory_applied_at && String(row.status ?? '').toLowerCase() !== 'received';
export const syncIssue = (row: Row) => ['error', 'failed'].includes(String(row.status ?? '').toLowerCase());
export const inventoryRisk = (row: Row) => Number(row.quantity ?? 0) <= 0;
export function countTodaySales(rows: Row[], now: Date = new Date()) {
  const today = businessDateKey(now);
  const tomorrow = new Date(Date.parse(today + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10);
  const start = Date.parse(reportDayStart(today)), end = Date.parse(reportDayStart(tomorrow));
  return canonicalCommercialRows(rows).filter(row => {
    const time = Date.parse(String(row.sold_at ?? row.created_at ?? row.createdAt ?? ''));
    return time >= start && time < end;
  }).length;
}

// Counts do not retain historical queue/inventory records in React state.
// Sales still need canonical reconciliation, including unsent local copies.
export async function readHomeSignals(): Promise<HomeSignals> {
  const [pendingLiquidations, pendingLoads, syncIssues, inventoryRisks, sales] = await Promise.all([
    offlineDb.routeClosures.filter(pendingClosure).count(),
    offlineDb.routeLoads.filter(pendingLoad).count(),
    offlineDb.syncQueue.filter(syncIssue).count(),
    offlineDb.inventory.filter(inventoryRisk).count(),
    offlineDb.sales.toArray(),
  ]);
  return { pendingLiquidations, pendingLoads, syncIssues, inventoryRisks, salesToday: countTodaySales(sales) };
}
