export type RelatedLiquidation = {
  closureId: string; journeyId: string | null; sellerId: string; operatorId: string;
  routeName: string; startedAt: string | null; finishedAt: string | null; receivedAt: string | null;
  confirmed: boolean; archived?: boolean; receiptId?: string | null;
  reason: 'RETURN_RANGE_REVIEW' | 'PENDING_HISTORICAL_RETURN';
  cashExpected: number | null; cashReceived: number | null;
  products: Array<{productId: string; productName: string; expectedQuantity: number | null; receivedQuantity: number | null}>;
};
export type LiquidationComparisonSource = {
  closureId: string; sellerName: string; routeName: string; startedAt: string | null; finishedAt: string | null;
  cashExpected: number; products: Array<{productId: string; productName: string; expectedQuantity: number}>;
};
const uuid = (value: unknown): value is string => typeof value === 'string' && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(value);
const date = (value: unknown) => value === null || typeof value === 'string' && Number.isFinite(Date.parse(value));
const amount = (value: unknown) => value === null || typeof value === 'number' && Number.isFinite(value)
  && value >= 0 && Number.isSafeInteger(Math.round(value * 100)) && Math.abs(value * 100 - Math.round(value * 100)) < .000001;
const quantity = (value: unknown) => value === null || typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

// Never derive navigation targets from an arbitrary URL supplied in a message.
export function parseRelatedLiquidations(value: unknown, context: {closureId: string; sellerId: string; operatorId: string}): RelatedLiquidation[] {
  if (value === undefined) return [];
  const invalid = () => new Error('No pudimos comprobar las referencias de las otras liquidaciones. Actualiza antes de compararlas; tu captura se conserva.');
  if (!Array.isArray(value) || value.length > 1000) throw invalid();
  const seen = new Set<string>();
  for (const row of value) {
    if (!row || !uuid(row.closureId) || row.closureId === context.closureId || seen.has(row.closureId)
      || row.journeyId !== null && !uuid(row.journeyId) || row.sellerId !== context.sellerId || row.operatorId !== context.operatorId
      || typeof row.routeName !== 'string' || !row.routeName.trim() || typeof row.confirmed !== 'boolean'
      || row.archived !== undefined && typeof row.archived !== 'boolean'
      || row.receiptId !== undefined && row.receiptId !== null && !uuid(row.receiptId)
      || !['RETURN_RANGE_REVIEW', 'PENDING_HISTORICAL_RETURN'].includes(row.reason)
      || ![row.startedAt, row.finishedAt, row.receivedAt].every(date)
      || row.startedAt && row.finishedAt && Date.parse(row.startedAt) > Date.parse(row.finishedAt)
      || !amount(row.cashExpected) || !amount(row.cashReceived) || !Array.isArray(row.products)
      || row.products.length > 1000 || new Set(row.products.map((p: {productId: unknown}) => p?.productId)).size !== row.products.length
      || row.products.some((p: RelatedLiquidation['products'][number]) => !p || !uuid(p.productId) || typeof p.productName !== 'string'
        || !p.productName.trim() || !quantity(p.expectedQuantity) || !quantity(p.receivedQuantity))) throw invalid();
    seen.add(row.closureId);
  }
  return value as RelatedLiquidation[];
}
