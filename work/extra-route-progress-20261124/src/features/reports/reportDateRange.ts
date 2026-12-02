export type SalesDateRange = { from?: string; to?: string };

function calendarDay(day: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day + 'T12:00:00Z'))
    || new Date(day + 'T12:00:00Z').toISOString().slice(0, 10) !== day) throw new Error('Revisa las fechas del reporte.');
  return day;
}

// Resolve local midnight using the same business timezone as the report model.
// Compute both boundaries independently: historical DST days need not be 24 h.
export function reportDayStart(day: string) {
  const target = Date.parse(calendarDay(day) + 'T00:00:00Z');
  const format = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  let instant = target;
  for (let attempt = 0; attempt < 4; attempt++) {
    const parts = format.formatToParts(new Date(instant));
    const part = (name: string) => parts.find(p => p.type === name)?.value;
    const observed = Date.parse(`${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}:${part('second')}Z`);
    const offset = target - observed;
    if (!offset) return new Date(instant).toISOString();
    instant += offset;
  }
  throw new Error('No fue posible confirmar la zona horaria de esas fechas.');
}

export function salesDateFilter({ from, to }: SalesDateRange = {}) {
  if (from) calendarDay(from);
  if (to) calendarDay(to);
  if (from && to && from > to) throw new Error('La fecha de inicio debe ser anterior o igual a la fecha final.');
  const sold: string[] = [], created: string[] = ['sold_at.is.null'];
  if (from) { const start = reportDayStart(from); sold.push('sold_at.gte.' + start); created.push('created_at.gte.' + start); }
  if (to) {
    const next = new Date(Date.parse(to + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10);
    const end = reportDayStart(next);
    sold.push('sold_at.lt.' + end); created.push('created_at.lt.' + end);
  }
  return sold.length ? `and(${sold.join(',')}),and(${created.join(',')})` : '';
}
