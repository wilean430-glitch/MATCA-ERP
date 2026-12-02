import { businessDateKey } from '@/domain/seller-operation/journeyPeriod';
import { addCalendarDays, alignToTrialDay, calendarDate } from '@/features/prospector/prospectTrial';

export const routeDateLabel = (date: string) => new Date(date + 'T12:00:00Z').toLocaleDateString('es-MX', {
  timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
});
export function firstRouteVisit(day: string, preferred?: string | null, today = businessDateKey()) {
  return alignToTrialDay(preferred && preferred >= today ? preferred : today, day) ?? today;
}
export function validateRouteVisit(date: string, day: string, today = businessDateKey()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || calendarDate(date) !== date ||
    Number.isNaN(Date.parse(date)) || new Date(date + 'T12:00:00Z').toISOString().slice(0, 10) !== date || date < today)
    return 'Selecciona hoy o una fecha futura.';
  if (alignToTrialDay(date, day) !== date) return 'La fecha debe coincidir con el dia de la ruta.';
  return '';
}
export { addCalendarDays };
