import { addCalendarDays, weekdayForDate } from '@/features/prospector/prospectTrial';
import { validCalendarDate } from './recoveryModel';

export function nextRecoveryWorkday(date: string) {
  const next = addCalendarDays(date, 1);
  return weekdayForDate(next) === 'domingo' ? addCalendarDays(next, 1) : next;
}

export function validRecoveryWorkday(date: string, min: string, max: string) {
  return validCalendarDate(date) && date >= min && date <= max && weekdayForDate(date) !== 'domingo';
}
