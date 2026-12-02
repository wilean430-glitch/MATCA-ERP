import { useId } from 'react';
import { businessDateKey } from '@/domain/seller-operation/journeyPeriod';
import { addCalendarDays, firstRouteVisit, routeDateLabel, validateRouteVisit } from './visitCalendar';

export function VisitDatePicker({ day, value, onChange, disabled = false, label = 'Proxima visita' }: {
  day: string; value: string; onChange: (value: string) => void; disabled?: boolean; label?: string;
}) {
  const id = useId(), first = firstRouteVisit(day), next = addCalendarDays(first, 7);
  const error = value ? validateRouteVisit(value, day) : '';
  return <fieldset className="route-date-picker" disabled={disabled}>
    <legend>{label}</legend>
    {[first, next].map(date => <label key={date}><input type="radio" name={id} checked={value === date}
      onChange={() => onChange(date)} /><span>{date === businessDateKey() ? 'Hoy · ' : ''}{routeDateLabel(date)}</span></label>)}
    <label htmlFor={id}>Elegir fecha<input id={id} type="date" min={businessDateKey()} required value={value} onChange={e => onChange(e.target.value)} /></label>
    {error && <div role="alert">{error}{value >= businessDateKey() && <button type="button" onClick={() => onChange(firstRouteVisit(day, value))}>
      Usar {routeDateLabel(firstRouteVisit(day, value))}</button>}</div>}
  </fieldset>;
}
