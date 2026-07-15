import { supabase } from '@/lib/supabase/client';
import { getTodayDateKey } from '@/domain/routes/routeExecution';

export type AssignableSeller = {
  user_id: string;
  full_name: string;
};

export type AdminRouteAssignmentRow = {
  routeId: string;
  routeCode: string;
  routeName: string;
  assignmentId: string | null;
  sellerId: string | null;
  sellerName: string | null;
  totalStores: number;
  completedStores: number;
  pendingStores: number;
  lastActivity: string | null;
};

export async function getAssignableSellers() {
  const { data, error } = await supabase
    .from('user_profiles')
    .select('user_id, full_name, is_active')
    .eq('is_active', true)
    .is('deleted_at', null)
    .order('full_name');

  if (error) throw error;

  return (data ?? []).map((profile) => ({
    user_id: profile.user_id,
    full_name: profile.full_name,
  })) as AssignableSeller[];
}

export async function getAdminRouteAssignmentRows(assignedDate = getTodayDateKey()) {
  const [{ data: routes, error: routesError }, { data: assignments, error: assignmentsError }, { data: profiles, error: profilesError }] =
    await Promise.all([
      supabase.from('routes').select('id, code, name').is('deleted_at', null).order('name'),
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

  const routeIds = (routes ?? []).map((route) => route.id);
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

  return (routes ?? []).map((route) => {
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
  const { error: deactivateRouteError } = await supabase
    .from('route_assignments')
    .update({ is_active: false })
    .eq('route_id', routeId)
    .eq('assigned_date', assignedDate)
    .eq('is_active', true);

  if (deactivateRouteError) throw deactivateRouteError;

  const { error: deactivateSellerError } = await supabase
    .from('route_assignments')
    .update({ is_active: false })
    .eq('user_id', userId)
    .eq('assigned_date', assignedDate)
    .eq('is_active', true);

  if (deactivateSellerError) throw deactivateSellerError;

  const { error } = await supabase.from('route_assignments').insert({
    route_id: routeId,
    user_id: userId,
    assigned_date: assignedDate,
    is_active: true,
  });

  if (error) throw error;
}
