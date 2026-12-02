import { supabase } from '@/lib/supabase/client';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { businessDateKey } from '@/domain/seller-operation/journeyPeriod';

export type CompensationAccount = {
  userId: string; operatorId: string; name: string; startDate: string; openingBalance: number; reconciliation: string | null;
  generated: number; weeklyGenerated: number; weeklySupport: number; supportTotal: number;
  paid: number; weeklyPaid: number; pending: number; credit: number; overdue: number; incompleteSales: number;
  days: Array<{date: string; commission: number; pieces: number}>;
  supports: Array<{date: string; amount: number}>;
  payments: Array<{id: string; date: string; paid: number; requested: number; note: string; applies: boolean}>;
};
export type CompensationSnapshot = { protocol: 1; complete: true; actorId: string; snapshotAt: string; people: CompensationAccount[] };
const requests = new Map<string, Promise<CompensationSnapshot>>();
let revision = 0;
export const getCompensationRevision = () => revision;
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const amount = (n: unknown) => finite(n) && n >= 0;
const calendarDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
  && Number.isFinite(Date.parse(v)) && new Date(v + 'T12:00:00Z').toISOString().slice(0, 10) === v;

export function validateCompensation(value: unknown, actorId: string, target?: string | null): CompensationSnapshot {
  const result = value as CompensationSnapshot;
  if (!result || result.protocol !== 1 || result.complete !== true || result.actorId !== actorId || !Number.isFinite(Date.parse(result.snapshotAt))
    || !Array.isArray(result.people) || result.people.length > 5000 || new Set(result.people.map(p => p?.userId)).size !== result.people.length
    || result.people.some(p => !p || !p.userId || !p.operatorId || typeof p.name !== 'string' || !calendarDate(p.startDate)
      || target && p.userId !== target || !finite(p.openingBalance)
      || ![p.generated,p.weeklyGenerated,p.weeklySupport,p.supportTotal,p.paid,p.weeklyPaid,p.pending,p.credit,p.overdue,p.incompleteSales].every(amount)
      || !Number.isInteger(p.incompleteSales) || !Array.isArray(p.days) || !Array.isArray(p.supports) || !Array.isArray(p.payments)
      || new Set(p.days.map(d => d.date)).size !== p.days.length || new Set(p.payments.map(r => r.id)).size !== p.payments.length
      || p.days.some(d => !calendarDate(d.date) || !amount(d.commission) || !amount(d.pieces))
      || p.supports.some(s => !calendarDate(s.date) || !amount(s.amount))
      || p.payments.some(r => !r.id || !Number.isFinite(Date.parse(r.date)) || !amount(r.paid) || !amount(r.requested) || typeof r.applies !== 'boolean'))) {
    throw new Error('El servidor no confirmo el historial completo de comisiones.');
  }
  return result;
}

export function readCompensation(target: string | null, scope = '', force = false): Promise<CompensationSnapshot> {
  const identity = getSyncIdentity(), version = revision;
  const base = JSON.stringify([identity.userId, identity.generation, target, scope, version]);
  const key = base + (force ? ':forced' : ':normal');
  if (!identity.userId || !navigator.onLine) return Promise.reject(new Error('Sin conexion para confirmar las comisiones.'));
  // Share in-flight fresh reads, never a resolved financial cache.
  const existing = requests.get(base + ':forced') ?? (!force ? requests.get(key) : undefined);
  if (existing) return existing;
  const pending = (async () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const { data, error } = await Promise.race([
        Promise.resolve(supabase.rpc('prospectist_compensation_snapshot', { p_user_id: target })),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('No se pudo confirmar el saldo a tiempo.')), 12000); }),
      ]);
      assertSyncIdentity(identity);
      if (version !== revision) throw Object.assign(new Error('El saldo cambió durante la consulta.'), { code: 'COMPENSATION_STALE' });
      if (error) throw error;
      return validateCompensation(data, identity.userId!, target);
    } finally { if (timer) clearTimeout(timer); }
  })();
  requests.set(key, pending);
  void pending.finally(() => { if (requests.get(key) === pending) requests.delete(key); }).catch(() => {});
  return pending;
}

export function commissionWeekStart(value: Date | string = new Date()) {
  const key = businessDateKey(value); if (!key) return '';
  const d = new Date(key + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
  return d.toISOString().slice(0, 10);
}
export const commissionDateLabel = (value: string) => new Date(value + 'T12:00:00Z').toLocaleDateString('es-MX', {
  timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
});
export const compensationReminderRows = (snapshot: CompensationSnapshot) => snapshot.people.filter(p => p.overdue > 0)
  .sort((a, b) => b.overdue - a.overdue || a.name.localeCompare(b.name));
export const announceCompensationChange = () => {
  revision += 1;
  window.dispatchEvent(new CustomEvent('matca:compensation-updated'));
};
