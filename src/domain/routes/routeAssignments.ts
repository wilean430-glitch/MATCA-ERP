import { saveFixedRoute } from './fixedRouteEditor';
import { supabase } from '@/lib/supabase/client';
import { getTodayDateKey } from '@/domain/routes/routeExecution';
import { applyRouteOwnerScope } from '@/domain/routes/routeOwnership';

export type AssignableSeller = {
  user_id: string;
  full_name: string;
};

export type AdminRouteAssignmentRow = {
  routeId: string;
  routeCode: string;
  routeName: string;
  routeOwnerOperatorId: string | null;
  assignmentId: string | null;
  sellerId: string | null;
  sellerName: string | null;
  totalStores: number;
  completedStores: number;
  pendingStores: number;
  lastActivity: string | null;
};

type RouteRow = {
  id: string;
  code: string;
  name: string;
  owner_operator_id?: string | null;
};

type RouteAssignmentOptions = {
  operatorIds?: string[];
};

const ROUTE_ASSIGNABLE_ROLES = new Set(['Vendedor', 'Prospector']);

function normalizeOperatorIds(operatorIds?: string[]) {
  return [...new Set((operatorIds ?? []).filter(Boolean))];
}

async function getUserIdsForOperators(operatorIds: string[]) {
  const scopedOperatorIds = normalizeOperatorIds(operatorIds);
  if (scopedOperatorIds.length === 0) return [];

  const { data, error } = await supabase
    .from('user_operator_memberships')
    .select('user_id')
    .in('operator_id', scopedOperatorIds)
    .eq('active', true);

  if (error) throw error;

  return [...new Set((data ?? []).map((membership) => String(membership.user_id)).filter(Boolean))];
}

export async function getAssignableSellers(options: RouteAssignmentOptions = {}) {
  const scopedUserIds = await getUserIdsForOperators(options.operatorIds ?? []);

  const { data: profiles, error: profilesError } = await supabase
    .from('user_profiles')
    .select('user_id, full_name, is_active')
    .eq('is_active', true)
    .is('deleted_at', null)
    .order('full_name');

  if (profilesError) throw profilesError;

  const profileRows = profiles ?? [];
  const profileUserIds = profileRows.map((profile) => String(profile.user_id)).filter(Boolean);
  if (profileUserIds.length === 0) return [];

  const { data: roleRows, error: rolesError } = await supabase
    .from('user_roles')
    .select('user_id, roles(name)')
    .in('user_id', profileUserIds)
    .is('deleted_at', null);

  if (rolesError) throw rolesError;

  const assignableRoleUserIds = new Set(
    (roleRows ?? [])
      .filter((row) => ROUTE_ASSIGNABLE_ROLES.has(getRoleName(row.roles)))
      .map((row) => String(row.user_id))
      .filter(Boolean),
  );
  const scopedUserIdSet = new Set(scopedUserIds);

  const rows = profileRows.filter((profile) => {
    const userId = String(profile.user_id);
    return scopedUserIdSet.has(userId) || assignableRoleUserIds.has(userId);
  });

  return rows.map((profile) => ({
    user_id: profile.user_id,
    full_name: profile.full_name,
  })) as AssignableSeller[];
}

export async function getAdminRouteAssignmentRows(assignedDate = getTodayDateKey(), options: RouteAssignmentOptions = {}) {
  const [{ data: routes, error: routesError }, { data: assignments, error: assignmentsError }, { data: profiles, error: profilesError }] =
    await Promise.all([
      applyRouteOwnerScope(
        supabase.from('routes').select('id, code, name, owner_operator_id').is('deleted_at', null),
        options.operatorIds ?? [],
      ).order('name'),
      supabase
        .from('route_assignments')
        .select('id, route_id, user_id, assigned_date, is_active')
        .eq('assigned_date', assignedDate)
        .eq('is_active', true),
      supabase.from('user_profiles').select('user_id, full_name').is('deleted_at', null),
    ]);

  if (routesError) throw routesError;
  if (assignmentsError) throw assignmentsError;
  if (profilesError) throw profilesError;

  const scopedRoutes = (routes ?? []) as RouteRow[];
  const routeIds = scopedRoutes.map((route) => route.id);
  if (routeIds.length === 0) return [];

  const [{ data: routeStores, error: routeStoresError }, { data: visits, error: visitsError }] = await Promise.all([
    supabase.from('route_stores').select('route_id, store_id, is_active').in('route_id', routeIds).eq('is_active', true),
    supabase
      .from('visits')
      .select('route_id, seller_id, store_id, status, updated_at, created_at')
      .in('route_id', routeIds)
      .is('deleted_at', null),
  ]);

  if (routeStoresError) throw routeStoresError;
  if (visitsError) throw visitsError;

  return scopedRoutes.map((route) => {
    const assignment = (assignments ?? []).find((item) => item.route_id === route.id) ?? null;
    const seller = (profiles ?? []).find((profile) => profile.user_id === assignment?.user_id) ?? null;
    const totalStores = (routeStores ?? []).filter((item) => item.route_id === route.id).length;
    const routeVisits = (visits ?? []).filter(
      (visit) => visit.route_id === route.id && (!assignment?.user_id || visit.seller_id === assignment.user_id),
    );
    const completedStores = new Set(
      routeVisits.filter((visit) => visit.status === 'cerrada' || visit.status === 'completada').map((visit) => visit.store_id),
    ).size;
    const lastActivity =
      routeVisits
        .map((visit) => visit.updated_at ?? visit.created_at)
        .filter(Boolean)
        .sort()
        .at(-1) ?? null;

    return {
      routeId: route.id,
      routeCode: route.code,
      routeName: route.name,
      routeOwnerOperatorId: route.owner_operator_id ?? null,
      assignmentId: assignment?.id ?? null,
      sellerId: assignment?.user_id ?? null,
      sellerName: seller?.full_name ?? null,
      totalStores,
      completedStores,
      pendingStores: Math.max(totalStores - completedStores, 0),
      lastActivity,
    } satisfies AdminRouteAssignmentRow;
  });
}

export async function assignSellerToRoute(routeId: string, userId: string, assignedDate = getTodayDateKey()) {
  const { data, error } = await supabase.rpc('assign_fixed_route_to_user', { p_route_id: routeId, p_user_id: userId, p_assigned_date: assignedDate });
  if (error) throw new Error(error.message);
  if (!data || data.route_id !== routeId || data.user_id !== userId || data.assigned_date !== assignedDate) throw new Error('No se confirmó la preparación de la ruta.');
}

export async function clearSellerFromRoute(routeId: string) { await saveFixedRoute(routeId, null); }

function getRoleName(value: unknown) {
  if (Array.isArray(value)) return String((value[0] as { name?: unknown } | undefined)?.name ?? '');
  if (value && typeof value === 'object') return String((value as { name?: unknown }).name ?? '');
  return '';
}
