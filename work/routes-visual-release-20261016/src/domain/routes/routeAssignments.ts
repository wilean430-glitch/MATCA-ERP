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
  const ownerOperatorId = await ensureSellerBelongsToRouteOwner(routeId, userId);

  const { error: rpcError } = await supabase.rpc('assign_fixed_route_to_user', {
    p_route_id: routeId,
    p_user_id: userId,
    p_assigned_date: assignedDate,
  });

  if (!rpcError) return;

  // Keep compatibility while the database migration is being rolled out.
  if (rpcError.code !== 'PGRST202' && rpcError.code !== '42883') throw rpcError;

  const { error: deactivateRouteError } = await supabase
    .from('route_assignments')
    .update({ is_active: false })
    .eq('route_id', routeId)
    .eq('assigned_date', assignedDate)
    .eq('is_active', true);

  if (deactivateRouteError) throw deactivateRouteError;

  const { data: operatorRoutes, error: operatorRoutesError } = await supabase
    .from('routes')
    .select('id')
    .eq('owner_operator_id', ownerOperatorId);

  if (operatorRoutesError) throw operatorRoutesError;

  const operatorRouteIds = (operatorRoutes ?? []).map((route) => String(route.id)).filter(Boolean);
  const { error: clearOtherFixedRoutesError } = await supabase
    .from('routes')
    .update({ default_seller_id: null })
    .eq('owner_operator_id', ownerOperatorId)
    .eq('default_seller_id', userId)
    .neq('id', routeId);

  if (clearOtherFixedRoutesError) throw clearOtherFixedRoutesError;

  const { error: setFixedRouteError } = await supabase
    .from('routes')
    .update({ default_seller_id: userId })
    .eq('id', routeId);

  if (setFixedRouteError) throw setFixedRouteError;

  const deactivateSellerQuery = supabase
    .from('route_assignments')
    .update({ is_active: false })
    .eq('user_id', userId)
    .eq('is_active', true);

  const { error: deactivateSellerError } = operatorRouteIds.length > 0
    ? await deactivateSellerQuery.in('route_id', operatorRouteIds)
    : await deactivateSellerQuery.eq('route_id', routeId);

  if (deactivateSellerError) throw deactivateSellerError;

  const { error } = await supabase.from('route_assignments').insert({
    route_id: routeId,
    user_id: userId,
    assigned_date: assignedDate,
    is_active: true,
  });

  if (error) throw error;
}

export async function clearSellerFromRoute(routeId: string) {
  const { error: rpcError } = await supabase.rpc('clear_fixed_route_user', {
    p_route_id: routeId,
  });

  if (!rpcError) return;
  if (rpcError.code !== 'PGRST202' && rpcError.code !== '42883') throw rpcError;

  const { error: routeError } = await supabase
    .from('routes')
    .update({ default_seller_id: null })
    .eq('id', routeId);
  if (routeError) throw routeError;

  const { error: assignmentError } = await supabase
    .from('route_assignments')
    .update({ is_active: false })
    .eq('route_id', routeId)
    .eq('is_active', true);
  if (assignmentError) throw assignmentError;
}

async function ensureSellerBelongsToRouteOwner(routeId: string, userId: string) {
  const { data: route, error: routeError } = await supabase
    .from('routes')
    .select('owner_operator_id')
    .eq('id', routeId)
    .maybeSingle();

  if (routeError) throw routeError;

  const ownerOperatorId = String(route?.owner_operator_id ?? '');
  if (!ownerOperatorId) {
    throw new Error('La ruta no tiene operador propietario asignado.');
  }

  const { data: membership, error: membershipError } = await supabase
    .from('user_operator_memberships')
    .select('id, active, is_primary')
    .eq('user_id', userId)
    .eq('operator_id', ownerOperatorId)
    .limit(1)
    .maybeSingle();

  if (membershipError) throw membershipError;
  const operationalRole = await getAssignableRouteRole(userId);
  if (!operationalRole) {
    throw new Error('El responsable debe ser Vendedor o Prospectista activo.');
  }

  if (membership) {
    if (membership.active !== true) {
      const { error: reactivateError } = await supabase
        .from('user_operator_memberships')
        .update({ active: true, role_label: operationalRole })
        .eq('id', membership.id);
      if (reactivateError) throw reactivateError;
    }
    return ownerOperatorId;
  }

  const { data: primaryMembership, error: primaryError } = await supabase
    .from('user_operator_memberships')
    .select('id')
    .eq('user_id', userId)
    .eq('active', true)
    .eq('is_primary', true)
    .limit(1)
    .maybeSingle();
  if (primaryError) throw primaryError;

  const { error: insertMembershipError } = await supabase
    .from('user_operator_memberships')
    .insert({
      user_id: userId,
      operator_id: ownerOperatorId,
      role_label: operationalRole,
      is_primary: !primaryMembership,
      active: true,
    });
  if (insertMembershipError) throw insertMembershipError;

  return ownerOperatorId;
}

async function getAssignableRouteRole(userId: string) {
  const { data, error } = await supabase
    .from('user_roles')
    .select('roles(name)')
    .eq('user_id', userId)
    .is('deleted_at', null);

  if (error) throw error;

  return (data ?? [])
    .map((row) => getRoleName(row.roles))
    .find((roleName) => ROUTE_ASSIGNABLE_ROLES.has(roleName)) ?? null;
}

function getRoleName(value: unknown) {
  if (Array.isArray(value)) return String((value[0] as { name?: unknown } | undefined)?.name ?? '');
  if (value && typeof value === 'object') return String((value as { name?: unknown }).name ?? '');
  return '';
}
