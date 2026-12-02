import { supabase } from '@/lib/supabase/client';
import { offlineDb } from '@/lib/offline/db';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { readRemotePages } from '@/lib/offline/readRemotePages';
import { businessDateKey } from '@/domain/seller-operation/journeyPeriod';
import { normalizeVisitDay, ROUTE_VISIT_DAYS } from './fixedRoutePlanning';
import type { RouteAssignment, RouteSummary } from './types';
import { readCombinationDay } from '@/features/routes/combinations/api';
import { combinationAssignment, isCombinationFor } from '@/features/routes/combinations/model';

type FixedRoute = RouteSummary & { default_seller_id: string; is_active?: boolean; deleted_at?: string | null };
type Catalog = { userId: string; operators: string[]; routes: FixedRoute[]; daily: RouteAssignment[] };
const reads = new Map<string, number>();
const keyFor = (userId: string, operators: string[]) => `fixed-route-catalog:v1:${getSyncIdentity().userId}:${userId}:${[...operators].sort().join(',')}`;

export async function getCachedFixedRouteIds(userId: string, operators: string[]) {
  const identity = getSyncIdentity();
  const cached = await offlineDb.syncMetadata.get(keyFor(userId, operators));
  assertSyncIdentity(identity);
  const catalog = cached?.owner === identity.userId ? cached.value as Catalog | undefined : undefined;
  return catalog?.routes.filter(route => route.default_seller_id === userId && route.is_active !== false && !route.deleted_at && (!operators.length || operators.includes(route.owner_operator_id ?? ''))).map(route => route.id) ?? [];
}

export function assignmentsForDate(catalog: Catalog, date = businessDateKey()): RouteAssignment[] {
  const day = ROUTE_VISIT_DAYS[(new Date(date + 'T12:00:00Z').getUTCDay() + 6) % 7];
  const scoped = (route: RouteSummary | null) => Boolean(route && (!catalog.operators.length || catalog.operators.includes(route.owner_operator_id ?? '')) && normalizeVisitDay(route.visit_day) === day);
  const choices = new Map<string, RouteAssignment>();
  for (const route of catalog.routes) {
    if (route.default_seller_id !== catalog.userId || route.is_active === false || route.deleted_at || !scoped(route)) continue;
    choices.set(route.id, { id: `default-route-${route.id}-${date}`, route_id: route.id, user_id: catalog.userId, assigned_date: date, is_active: true, routes: route });
  }
  for (const row of catalog.daily) {
    if (row.user_id === catalog.userId && row.is_active && row.assigned_date === date && scoped(row.routes)) choices.set(row.route_id, row);
  }
  return [...choices.values()].sort((a, b) => (a.routes?.name ?? '').localeCompare(b.routes?.name ?? '', 'es') || a.route_id.localeCompare(b.route_id));
}

export async function getAssignedRoutesForDate(userId: string, operators: string[], localOnly = false, date = businessDateKey()) {
  const identity = getSyncIdentity();
  const combination = await readCombinationDay(userId, date, localOnly);
  assertSyncIdentity(identity);
  if (combination && isCombinationFor(combination, userId, date, operators)) {
    return [combinationAssignment(combination)];
  }
  const key = keyFor(userId, operators);
  if (!localOnly && navigator.onLine) {
    const token = (reads.get(key) ?? 0) + 1; reads.set(key, token);
    try {
      const [routes, daily] = await Promise.all([
        readRemotePages((from, to) => {
          const q = supabase.from('routes').select('id,code,name,owner_operator_id,visit_day,default_seller_id,is_active,deleted_at').eq('default_seller_id', userId).eq('is_active', true).is('deleted_at', null).order('id').range(from, to);
          return operators.length ? q.in('owner_operator_id', operators) : q;
        }),
        readRemotePages((from, to) => supabase.from('route_assignments').select('id,route_id,user_id,assigned_date,is_active,routes(id,code,name,owner_operator_id,visit_day,is_active,deleted_at)').eq('user_id', userId).eq('assigned_date', date).eq('is_active', true).order('id').range(from, to)),
      ]);
      assertSyncIdentity(identity);
      const catalog: Catalog = { userId, operators, routes: routes as FixedRoute[], daily: daily.map(row => ({ ...row, routes: Array.isArray(row.routes) ? row.routes[0] ?? null : row.routes })) as RouteAssignment[] };
      catalog.daily = catalog.daily.filter(row => { const route = row.routes as (RouteSummary & {is_active?: boolean;deleted_at?: string|null}) | null; return route && route.is_active !== false && !route.deleted_at; });
      await offlineDb.transaction('rw', offlineDb.syncMetadata, async () => {
        assertSyncIdentity(identity);
        if (reads.get(key) === token) await offlineDb.syncMetadata.put({ key, owner: identity.userId!, expiresAt: Number.MAX_SAFE_INTEGER, value: catalog });
      });
      if (reads.get(key) === token) return assignmentsForDate(catalog, date);
    } catch (error) {
      assertSyncIdentity(identity);
      const code = String((error as {code?: string})?.code ?? '');
      if (code === '42501' || code.startsWith('PGRST30')) {
        await offlineDb.syncMetadata.put({ key, owner: identity.userId!, expiresAt: Number.MAX_SAFE_INTEGER, value: { userId, operators, routes: [], daily: [] } });
        throw error;
      }
      throw error; // An online failure is not a confirmed empty assignment list.
    }
  }
  const cached = await offlineDb.syncMetadata.get(key);
  assertSyncIdentity(identity);
  if (cached?.owner === identity.userId) {
    const catalog = cached.value as Catalog;
    if (catalog.userId !== userId || !Array.isArray(catalog.routes) || !Array.isArray(catalog.daily) || JSON.stringify([...catalog.operators].sort()) !== JSON.stringify([...operators].sort())) throw new Error('El respaldo de rutas no corresponde a esta cuenta. Sincroniza de nuevo.');
    return assignmentsForDate(catalog, date);
  }
  // Compatibility for a phone upgrading with already-confirmed assignments.
  const daily = await offlineDb.routeAssignments.where('user_id').equals(userId).toArray();
  assertSyncIdentity(identity);
  return assignmentsForDate({ userId, operators, routes: [], daily: daily.filter(row => !row.sync_unavailable_at) as unknown as RouteAssignment[] }, date);
}
