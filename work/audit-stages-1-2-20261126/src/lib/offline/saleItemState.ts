// Old drafts represented removal as an all-zero row. Keep its audit identity,
// but never submit it as an active sold product.
export function isZeroSaleItem(row: Record<string, unknown>) {
  const numeric = (value: unknown) => (typeof value === 'number' || typeof value === 'string' && value.trim() !== '')
    && Number.isFinite(Number(value));
  return numeric(row.quantity) && Number(row.quantity) === 0
    && numeric(row.subtotal) && Number(row.subtotal) === 0
    && numeric(row.unit_price) && Number(row.unit_price) >= 0
    && (row.discount_amount == null || numeric(row.discount_amount) && Number(row.discount_amount) === 0);
}
