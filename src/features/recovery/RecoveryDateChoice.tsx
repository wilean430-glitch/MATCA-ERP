import { useState } from 'react';
import { businessDateKey } from '@/domain/seller-operation/journeyPeriod';
import { addCalendarDays } from '@/features/prospector/prospectTrial';

export function RecoveryDateChoice({ date, onChange, min = businessDateKey(), disabled = false }: {
  date: string; onChange: (date: string) => void; min?: string; disabled?: boolean;
}) {
  const tomorrow = addCalendarDays(businessDateKey(), 1);
  const [custom, setCustom] = useState(date !== tomorrow);
  return <div className="recovery-date-choice"><span>Regresar</span><div className="recovery-actions">
    <button type="button" className="recovery-secondary" aria-pressed={!custom && date === tomorrow} disabled={disabled || tomorrow < min}
      onClick={() => { setCustom(false); onChange(tomorrow); }}>Mañana</button>
    <button type="button" className="recovery-secondary" aria-pressed={custom} disabled={disabled} onClick={() => setCustom(true)}>Elegir fecha</button>
  </div>{custom && <label>Fecha de regreso<input aria-label="Fecha de regreso" type="date" min={min} value={date} disabled={disabled} onChange={e => onChange(e.target.value)}/></label>}</div>;
}
