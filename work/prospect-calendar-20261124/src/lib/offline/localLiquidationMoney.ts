import { offlineDb } from '@/lib/offline/db';
import { calculateLiquidationMoney, selectLiquidationRows } from '@/domain/routes/liquidationMoney';
import type { JourneyPeriod } from '@/domain/seller-operation/journeyPeriod';

export async function getLocalLiquidationMoney(sellerId: string, visitIds: Set<string>, journey: JourneyPeriod | null, operatorId?: string | null) {
  return offlineDb.transaction('r', [offlineDb.sales, offlineDb.payments], async () => {
    const [sales, payments] = await Promise.all([
      offlineDb.sales.where('seller_id').equals(sellerId).toArray(),
      offlineDb.payments.where('seller_id').equals(sellerId).toArray(),
    ]);
    const rows = selectLiquidationRows(sales, payments, visitIds, journey, operatorId);
    return { ...rows, money: calculateLiquidationMoney(rows.sales, rows.payments, rows.knownSales) };
  });
}
