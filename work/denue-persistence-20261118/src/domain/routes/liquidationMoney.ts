import { canonicalCommercialRows, isInJourneyPeriod, type JourneyPeriod } from '@/domain/seller-operation/journeyPeriod';

type Row = Record<string, unknown>;
export type LiquidationMoney = {
  calculationVersion: 'explicit-credit-v1' | 'historical';
  salesAmount: number;
  cashSalesAmount: number;
  creditSalesAmount: number;
  registeredPayments: number;
  cashPayments: number;
  nonCashPayments: number;
  creditPayments: number;
  priorCollections: number;
  credits: number;
  pendingCashCollections: number;
  pendingCollections: number;
  unallocatedPayments: number;
  expectedCash: number;
};

function aliases(row: Row) {
  return [row.id, row.local_id, row.remote_id].filter(Boolean).map(String);
}

function normalized(value: unknown) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
}

function cents(value: unknown) {
  const amount = Number(value);
  const result = Math.round((amount + Number.EPSILON) * 100);
  if (!['number', 'string'].includes(typeof value) || String(value).trim() === '' || !Number.isFinite(amount) || amount < 0 || !Number.isSafeInteger(result)
    || Math.abs(amount * 100 - result) > 0.000001) {
    throw new Error('Hay un importe invalido en las ventas o cobros. Revisa los registros antes de liquidar.');
  }
  return result;
}

export function liquidationCashDifference(expected: number, received: number) {
  return (cents(received) - cents(expected)) / 100;
}

function isCredit(sale: Row) {
  return ['credito', 'credit'].includes(normalized(sale.sale_type ?? sale.payment_type ?? sale.seller_payment_type));
}

function isCash(payment: Row) {
  const method = normalized(payment.seller_payment_method ?? payment.payment_method ?? payment.method);
  if (['efectivo', 'cash'].includes(method)) return true;
  if (['transferencia', 'transfer', 'tarjeta', 'card'].includes(method)) return false;
  if (method) throw new Error('Un cobro tiene una forma de pago no reconocida. Revisa su desglose antes de liquidar.');
  // The deployed seller workflow only registers cash; old downloads omit its local-only method field.
  if (!payment.payment_method_id && (!payment.reference || /^EFECTIVO\b/i.test(String(payment.reference)))) return true;
  throw new Error('Falta identificar la forma de pago de un cobro. No se supuso que era efectivo.');
}

function saleForPayment(payment: Row, sales: Row[]) {
  if (payment.sale_id) return sales.find(sale => aliases(sale).includes(String(payment.sale_id)));
  const candidates = sales.filter(sale => sale.visit_id && String(sale.visit_id) === String(payment.visit_id));
  return candidates.length === 1 ? candidates[0] : undefined;
}

export function selectLiquidationRows(allSales: Row[], allPayments: Row[], visitIds: Set<string>, journey: JourneyPeriod | null, operatorId?: string | null) {
  const liveSales = canonicalCommercialRows(allSales);
  const knownSales = liveSales.filter(sale => !operatorId || !(sale.seller_operator_id ?? sale.operator_id)
    || String(sale.seller_operator_id ?? sale.operator_id) === operatorId);
  const inPeriod = (row: Row, fields: string[]) => {
    const timestamp = fields.map(field => row[field]).find(Boolean);
    return journey && timestamp ? isInJourneyPeriod(String(timestamp), journey) : visitIds.has(String(row.visit_id ?? ''));
  };
  const sales = knownSales.filter(sale => visitIds.has(String(sale.visit_id ?? '')) && inPeriod(sale, ['sold_at', 'created_at']));
  const payments = canonicalCommercialRows(allPayments).filter(payment => {
    const linked = saleForPayment(payment, liveSales);
    if (linked && !knownSales.includes(linked)) return false;
    return inPeriod(payment, ['paid_at', 'created_at']);
  });
  return { sales, payments, knownSales };
}

export function calculateLiquidationMoney(currentSales: Row[], currentPayments: Row[], knownSales: Row[] = currentSales): LiquidationMoney {
  const sales = canonicalCommercialRows(currentSales);
  const payments = canonicalCommercialRows(currentPayments);
  const known = canonicalCommercialRows([...knownSales, ...sales]);
  const allocations = new Map<Row, { cash: number; other: number }>();
  let cashPayments = 0, nonCashPayments = 0, priorCollections = 0, unallocatedPayments = 0, extraCash = 0;
  for (const payment of payments) {
    const amount = cents(payment.amount);
    const cash = isCash(payment);
    if (cash) cashPayments += amount; else nonCashPayments += amount;
    const linked = saleForPayment(payment, known);
    const current = linked && sales.find(sale => aliases(sale).some(id => aliases(linked).includes(id)));
    if (current) {
      const allocation = allocations.get(current) ?? { cash: 0, other: 0 };
      if (cash) allocation.cash += amount; else allocation.other += amount;
      allocations.set(current, allocation);
    } else {
      if (cash) extraCash += amount;
      if (linked) priorCollections += amount; else unallocatedPayments += amount;
    }
  }
  let salesAmount = 0, cashSalesAmount = 0, creditSalesAmount = 0, creditPayments = 0;
  let credits = 0, pendingCashCollections = 0, expectedCash = extraCash;
  for (const sale of sales) {
    const amount = cents(sale.total);
    const paid = allocations.get(sale) ?? { cash: 0, other: 0 };
    const balance = Math.max(amount - paid.cash - paid.other, 0);
    salesAmount += amount;
    if (isCredit(sale)) {
      creditSalesAmount += amount;
      credits += balance;
      creditPayments += paid.cash + paid.other;
      expectedCash += paid.cash;
    } else {
      cashSalesAmount += amount;
      pendingCashCollections += balance;
      expectedCash += Math.max(amount - paid.other, 0);
    }
  }
  const result = { salesAmount, cashSalesAmount, creditSalesAmount, registeredPayments: cashPayments + nonCashPayments,
    cashPayments, nonCashPayments, creditPayments, priorCollections, credits, pendingCashCollections,
    pendingCollections: credits + pendingCashCollections, unallocatedPayments, expectedCash };
  if (Object.values(result).some(value => !Number.isSafeInteger(value))) throw new Error('Los importes exceden el limite permitido para liquidar.');
  return { calculationVersion: 'explicit-credit-v1', ...Object.fromEntries(Object.entries(result).map(([key, value]) => [key, value / 100])) } as LiquidationMoney;
}

export function confirmedLiquidationMoney(current: LiquidationMoney, closure: Row, receipt: Row | null): LiquidationMoney {
  if (closure.daily_closure_status !== 'closed' && !closure.daily_closure_closed_at) return current;
  const snapshot = closure.daily_closure_snapshot as { money?: Row; totals?: Row } | undefined;
  const saved = snapshot?.money ?? {};
  const number = (values: unknown[], fallback: number) => {
    const found = values.find(value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)));
    return found === undefined ? fallback : Number(found);
  };
  // Confirmed amounts are historical evidence, never a target for the new calculation rule.
  return { ...current,
    ...Object.fromEntries(Object.keys(current).filter(key => key !== 'calculationVersion')
      .map(key => [key, number([saved[key]], current[key as keyof LiquidationMoney] as number)])),
    salesAmount: number([saved.salesAmount, snapshot?.totals?.saleAmount, closure.total_sold], current.salesAmount),
    registeredPayments: number([saved.registeredPayments, closure.total_collected], current.registeredPayments),
    expectedCash: number([saved.expectedCash, receipt?.cash_expected, closure.total_collected], current.expectedCash),
    calculationVersion: saved.calculationVersion === 'explicit-credit-v1' ? 'explicit-credit-v1' : 'historical',
  };
}
