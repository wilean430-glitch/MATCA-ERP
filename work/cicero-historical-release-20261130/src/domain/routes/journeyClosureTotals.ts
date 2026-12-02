type Manifest = Record<string, unknown>;

// Totals and evidence are captured from the very same transaction.
export function journeyClosureTotals(manifest: Manifest) {
  const rows = (key: string) => {
    const value = manifest[key];
    if (!Array.isArray(value) || value.some(row => !Array.isArray(row))) {
      throw new Error('Falta completar la lista de la jornada antes de terminarla. Tus datos se conservan.');
    }
    return value as unknown[][];
  };
  const sum = (key: string, column: number, pieces = false) => rows(key).reduce((total, row) => {
    const value = row[column], amount = Number(value), units = pieces ? amount : Math.round(amount * 100);
    if (!['number', 'string'].includes(typeof value) || String(value).trim() === ''
      || !Number.isFinite(amount) || amount < 0 || !Number.isSafeInteger(units)
      || (!pieces && Math.abs(amount * 100 - units) > .000001)) {
      throw new Error('Hay una cantidad o importe por revisar antes de terminar la jornada. Tus datos se conservan.');
    }
    const next = total + units;
    if (!Number.isSafeInteger(next)) throw new Error('El total de la jornada necesita revisión.');
    return next;
  }, 0) / (pieces ? 1 : 100);
  return { sales_count: rows('sales').length, total_sold: sum('sales', 6),
    total_collected: sum('payments', 3), pieces_sold: sum('saleItems', 2, true) };
}
