import { supabase } from '@/lib/supabase/client';
import { offlineDb } from '@/lib/offline/db';
import { cacheRemoteRows } from '@/lib/offline/remoteCache';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { withLocalReadDeadline } from '@/lib/offline/localReadDeadline';
import { businessDateKey, latestJourney } from '@/domain/seller-operation/journeyPeriod';
import type { CombinationAdminData, CombinationPreview, CombinationSource, RouteCombination } from './model';
import type { RouteExecution } from '@/domain/routes/types';
import type { JourneyPeriod } from '@/domain/seller-operation/journeyPeriod';

const prefix = (viewer: string, seller: string) => 'route-combination:v1:' + viewer + ':' + seller + ':';
const requestIds = new Map<string, string>();
const historyReads = new Map<string, number>();
const epochs = new Map<string, number>();
const call = (name: string, args: Record<string, unknown>) =>
  withLocalReadDeadline(Promise.resolve(supabase.rpc(name, args)), 12000);
function clearConfirmed(ids: unknown) {
  if (!Array.isArray(ids)) return;
  const actor = getSyncIdentity().userId; if (!actor) return;
  const confirmed = new Set(ids), starts = 'matca:combination-request:' + actor + ':';
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key?.startsWith(starts) && confirmed.has(localStorage.getItem(key))) { localStorage.removeItem(key); requestIds.delete(key); }
    }
  } catch { /* Server receipts protect retries even if cleanup is unavailable. */ }
}
function throwError(error: { message: string; code?: string }) { throw Object.assign(new Error(error.message), { code: error.code }); }
function validPlan(p: unknown, seller: string, date: string): p is RouteCombination {
  const v = p as RouteCombination | null;
  return Boolean(v && v.id && v.seller_id === seller && v.work_date === date && v.operator_id && v.primary_route_id
    && ['confirmed', 'cancelled'].includes(v.status) && Array.isArray(v.stops) && Array.isArray(v.sources)
    && Number.isInteger(v.revision) && v.revision > 0
    && new Set(v.stops.map(s => s.store_id)).size === v.stops.length
    && v.stops.every(s => s.id && s.store_id && s.route_id === v.primary_route_id && Array.isArray(s.combination_sources)));
}
async function cachePlan(plan: RouteCombination, expectedEpoch?: number): Promise<RouteCombination | null> {
  const identity = getSyncIdentity(); if (!identity.userId) return null;
  const key = prefix(identity.userId, plan.seller_id) + plan.work_date;
  return offlineDb.transaction('rw', offlineDb.syncMetadata, async () => {
    assertSyncIdentity(identity);
    const previous = await offlineDb.syncMetadata.get(key);
    const old = previous?.value as RouteCombination | undefined;
    if (expectedEpoch !== undefined && epochs.get(key) !== expectedEpoch) return old ?? null;
    if (old?.id === plan.id && old.revision > plan.revision || old && Date.parse(old.created_at) > Date.parse(plan.created_at)) return old!;
    epochs.set(key, (epochs.get(key) ?? 0) + 1);
    await offlineDb.syncMetadata.put({ key, owner: identity.userId!, expiresAt: Number.MAX_SAFE_INTEGER, value: plan });
    return plan;
  });
}
export async function readCombinationDay(seller: string, date = businessDateKey(), localOnly = false): Promise<RouteCombination | null> {
  const identity = getSyncIdentity(); if (!identity.userId || !seller || !date) return null;
  const key = prefix(identity.userId, seller) + date;
  if (!localOnly && navigator.onLine) {
    const epoch = (epochs.get(key) ?? 0) + 1; epochs.set(key, epoch);
    try {
      const { data, error } = await call('route_combination_day', { p_seller: seller, p_date: date });
      assertSyncIdentity(identity);
      if (error) {
        if (error.code === 'PGRST202') throwError(error); // No new plan is invented on an older server.
        throwError(error);
      }
      if (data?.actor_id !== identity.userId) throwError({ message: 'La combinación recibida no corresponde a esta sesión.', code: 'COMBINATION_SCOPE' });
      clearConfirmed(data.confirmed_requests);
      if (data.plan !== null && !validPlan(data.plan, seller, date)) throwError({ message: 'No se recibió el recorrido completo. Actualiza antes de comenzar.', code: 'COMBINATION_SCOPE' });
      let resolved: RouteCombination | null = data.plan;
      if (resolved) resolved = await cachePlan(resolved, epoch);
      else {
        assertSyncIdentity(identity);
        await offlineDb.transaction('rw', offlineDb.syncMetadata, async () => {
          assertSyncIdentity(identity);
          if (epochs.get(key) === epoch) await offlineDb.syncMetadata.delete(key);
          else resolved = (await offlineDb.syncMetadata.get(key))?.value as RouteCombination ?? null;
        });
      }
      return (resolved as RouteCombination | null)?.status === 'confirmed' ? resolved : null;
    } catch (error) {
      assertSyncIdentity(identity);
      const code = String((error as { code?: string })?.code ?? '');
      if (code === '42501' || code.startsWith('PGRST30') || code === 'COMBINATION_SCOPE') {
        await offlineDb.syncMetadata.delete(key); throw error;
      }
      // Only a previously confirmed, account/date-scoped plan can be used offline.
    }
  }
  const cached = await offlineDb.syncMetadata.get(key); assertSyncIdentity(identity);
  const plan = cached?.owner === identity.userId ? cached.value : null;
  return validPlan(plan, seller, date) && plan.status === 'confirmed' ? plan : null;
}
export async function readCombinationAdmin(operator: string, date = businessDateKey()): Promise<CombinationAdminData> {
  const identity = getSyncIdentity();
  const { data, error } = await call('route_combination_admin', { p_operator: operator, p_date: date });
  assertSyncIdentity(identity);
  if (error) throwError(error.code === 'PGRST202' ? { message: 'La combinación de rutas aún necesita el parche de Supabase. No se cambió ningún dato.' } : error);
  if (data?.actor_id !== identity.userId || data.operator_id !== operator || !['staff', 'routes', 'plans'].every(k => Array.isArray(data[k]))) throw new Error('No se recibió la consulta completa de rutas.');
  clearConfirmed(data.confirmed_requests);
  return data;
}
export async function previewCombination(seller: string, date: string, sources: CombinationSource[]): Promise<CombinationPreview> {
  const identity = getSyncIdentity();
  if (!navigator.onLine) throw new Error('Conéctate para revisar las visitas pendientes.');
  const { data, error } = await call('route_combination_preview', { p_seller: seller, p_date: date, p_sources: sources.map(s => ({ route_id: s.route_id, source_date: s.source_date })) });
  assertSyncIdentity(identity); if (error) throwError(error);
  if (data?.actor_id !== identity.userId || data.seller_id !== seller || data.work_date !== date || !Array.isArray(data.stops) || !data.fingerprint) throw new Error('No se recibió la propuesta completa.');
  return data;
}
export async function combinationCommand(command: Record<string, unknown>) {
  const identity = getSyncIdentity(); if (!identity.userId || !navigator.onLine) throw new Error('Necesitas conexión para confirmar esta operación.');
  const key = 'matca:combination-request:' + identity.userId + ':' + JSON.stringify(command);
  let id: string;
  try { id = localStorage.getItem(key) ?? requestIds.get(key) ?? crypto.randomUUID(); localStorage.setItem(key, id); requestIds.set(key, id); }
  catch { throw new Error('No se pudo proteger el reintento. No se cambió el recorrido.'); }
  const { data, error } = await call('route_combination_command', { p_id: id, p_command: command });
  assertSyncIdentity(identity); if (error) throwError(error);
  if (data?.id !== id || data.actor_id !== identity.userId || data.ok !== true || !validPlan(data.plan, String(data.plan?.seller_id), String(data.plan?.work_date))) throw new Error('Falta la confirmación completa. Reintenta la misma solicitud.');
  await cachePlan(data.plan);
  // Both rows are server-confirmed. They are cached, never enqueued again as new rows.
  if (command.action === 'start') {
    if (!data.journey?.id || !data.execution?.id || data.journey.seller_id !== identity.userId || data.execution.seller_id !== identity.userId
      || data.journey.id !== data.plan.journey_id || data.execution.id !== data.plan.execution_id) throw new Error('No se recibió el inicio completo. Actualiza antes de continuar.');
    await cacheRemoteRows('sellerJourneys', [data.journey]);
    await cacheRemoteRows('routeExecutions', [data.execution]);
  }
  try { localStorage.removeItem(key); requestIds.delete(key); } catch { /* Server receipts still protect retries. */ }
  return data as { id: string; actor_id: string; ok: true; plan: RouteCombination; journey?: JourneyPeriod; execution?: RouteExecution };
}
export async function beginCombinationIfPresent(seller: string, operator: string | null | undefined, routeId: string | null | undefined) {
  if (!routeId || !operator) return null;
  const plan = await readCombinationDay(seller);
  if (!plan || plan.primary_route_id !== routeId || plan.operator_id !== operator) return null;
  const identity = getSyncIdentity();
  const local = latestJourney((await offlineDb.sellerJourneys.where('seller_id').equals(seller).toArray())
    .filter(j => !j.deleted_at && !j.sync_unavailable_at) as unknown as JourneyPeriod[]);
  assertSyncIdentity(identity);
  if (local?.status === 'active' && (local.operator_id !== operator || local.route_id !== routeId || businessDateKey(local.started_at) !== plan.work_date)) throw new Error('Hay otra jornada abierta. Revisa su cierre antes de iniciar el recorrido combinado.');
  if (!navigator.onLine) {
    if (plan.started_at && local?.status === 'active' && local.id === plan.journey_id) return local;
    throw new Error('Conéctate para iniciar la combinación por primera vez. Después puedes continuar sin señal.');
  }
  const result = await combinationCommand({ action: 'start', plan_id: plan.id });
  return result.journey ?? null;
}
export async function withCombinedTrialDates<T extends Record<string, unknown>>(rows: T[], seller: string): Promise<T[]> {
  const identity = getSyncIdentity(); if (!identity.userId) return rows;
  const historyKey = identity.userId + ':' + seller + ':' + identity.generation;
  if (navigator.onLine && Date.now() - (historyReads.get(historyKey) ?? 0) > 60000) {
    try {
    const { data, error } = await call('route_combination_history', { p_seller: seller });
    assertSyncIdentity(identity);
    if (error && (error.code === '42501' || String(error.code).startsWith('PGRST30'))) throwError(error);
    if (!error && data?.actor_id === identity.userId && Array.isArray(data.plans)) {
      for (const p of data.plans) {
        if (!validPlan(p, seller, String(p.work_date))) throw new Error('El historial de combinaciones está incompleto.');
        await cachePlan(p);
      }
      historyReads.set(historyKey, Date.now());
    }
    } catch (error) {
      assertSyncIdentity(identity);
      const code = String((error as { code?: string })?.code ?? '');
      if (code === '42501' || code.startsWith('PGRST30')) throw error;
      // A transient history read keeps the confirmed local calendar annotations.
    }
  }
  const cached = await offlineDb.syncMetadata.toArray(); assertSyncIdentity(identity);
  const plans = cached.filter(r => r.owner === identity.userId && r.key.startsWith(prefix(identity.userId!, seller)))
    .map(r => r.value as RouteCombination).filter(p => p.status === 'confirmed');
  const { dateOfCombinedTrial } = await import('./model');
  return rows.map(v => { const source = dateOfCombinedTrial(v, plans); return source ? { ...v, combination_calendar_date: source } : v; });
}


