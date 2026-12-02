import { useEffect, useId, useRef, useState } from 'react';
import { CalendarDays, X } from 'lucide-react';
import { VisitDatePicker } from './VisitDatePicker';
import { validateRouteVisit } from './visitCalendar';

export function RouteVisitScheduleDialog({ title, day, initialDate, stores, busy, error, onCancel, onConfirm }: {
  title: string; day: string; initialDate: string; stores: {id: string; name: string; frequency?: string | null}[];
  busy: boolean; error: string; onCancel: () => void; onConfirm: (date: string, ids: string[]) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null), id = useId();
  const [date, setDate] = useState(initialDate), [selected, setSelected] = useState(stores.map(s => s.id));
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="route-calendar-dialog" aria-labelledby={id} onCancel={e => { e.preventDefault(); if (!busy) onCancel(); }}>
    <header><h3 id={id}>{title}</h3><button type="button" className="route-icon" aria-label="Cerrar programacion" disabled={busy} onClick={onCancel}><X size={18} /></button></header>
    <div className="route-calendar-stores">{stores.map(store => <label key={store.id}>
      {stores.length > 1 && <input type="checkbox" disabled={busy} checked={selected.includes(store.id)} onChange={e => setSelected(ids => e.target.checked ? [...ids, store.id] : ids.filter(v => v !== store.id))} />}
      <span><strong>{store.name}</strong><small>{store.frequency ?? 'Sin frecuencia'}</small></span>
    </label>)}</div>
    <VisitDatePicker day={day} value={date} onChange={setDate} disabled={busy} />
    {error && <p role="alert">{error}</p>}
    <footer><button type="button" className="route-button" disabled={busy} onClick={onCancel}>Cancelar</button>
      <button type="button" className="route-button route-button-primary" disabled={busy || selected.length === 0 || Boolean(validateRouteVisit(date, day))}
        onClick={() => onConfirm(date, selected)}><CalendarDays size={16} />{busy ? 'Guardando...' : 'Confirmar programacion'}</button></footer>
  </dialog>;
}
