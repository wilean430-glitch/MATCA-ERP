export const saleDocumentFields = [
  'seller_flow_remission_printed_at',
  'seller_flow_remission_hash',
  'seller_flow_receipt_printed_at',
  'seller_flow_receipt_print_channel',
] as const;

export function getSaleDocumentEvidence(row: Record<string, unknown>) {
  return Object.fromEntries(saleDocumentFields.flatMap(field => {
    const value = row[field];
    if (typeof value !== 'string' || !value.trim()) return [];
    if (field.endsWith('_at') && !Number.isFinite(Date.parse(value))) return [];
    if (field.endsWith('_channel') && !['browser', 'rawbt'].includes(value)) return [];
    return [[field, value]];
  }));
}

export function saleDocumentSignature(row: Record<string, unknown>) {
  const evidence = getSaleDocumentEvidence(row);
  return Object.keys(evidence).length ? JSON.stringify(evidence) : '';
}
