import { useState } from 'react';
import { businessDateKey } from '@/domain/seller-operation/journeyPeriod';
import { addCalendarDays } from '@/features/prospector/prospectTrial';
import { nextRecoveryWorkday } from './recoveryWorkday';

export function RecoveryDateChoice({ date, onChange, min = businessDateKey(), disabled = false, workingDaysOnly = false }: {
  date: string; onChange: (date: string) => void; min?: string; disabled?: boolean; workingDaysOnly?: boolean;
}) {
  const calendarTomorrow = addCalendarDays(businessDateKey(), 1);
  const tomorrow = workingDaysOnly ? nextRecoveryWorkday(businessDateKey()) : calendarTomorrow;
  const [custom, setCustom] = useState(date !== tomorrow);
  return <div className="recovery-date-choice"><span>Regresar</span><div className="recovery-actions">
    <button type="button" className="recovery-secondary" aria-pressed={!custom && date === tomorrow} disabled={disabled || tomorrow < min}
      onClick={() => { setCustom(false); onChange(tomorrow); }}>{tomorrow === calendarTomorrow ? 'Mañana' : 'Próximo día laborable'}</button>
    <button type="button" className="recovery-secondary" aria-pressed={custom} disabled={disabled} onClick={() => setCustom(true)}>Elegir fecha</button>
  </div>{custom && <label>Fecha de regreso<input aria-label="Fecha de regreso" type="date" min={min} value={date} disabled={disabled} onChange={e => onChange(e.target.value)}/></label>}</div>;
}
