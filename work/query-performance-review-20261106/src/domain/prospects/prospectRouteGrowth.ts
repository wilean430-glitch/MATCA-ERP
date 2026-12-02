import { supabase } from '@/lib/supabase/client';

export type ProspectRouteGrowthResult = {
  status: 'added' | 'already_added' | 'pending_capacity' | 'no_fixed_route' | 'pending_review';
  routeId: string | null;
  routeName: string | null;
};

export async function incorporateProspectStoreIntoFixedRoute(input: {
  userId: string;
  storeId: string;
  suggestedRouteId?: string | null;
}): Promise<ProspectRouteGrowthResult> {
  const fixedRouteQuery = supabase
    .from('routes')
    .select('id, name, max_stores')
    .eq('default_seller_id', input.userId)
    .is('deleted_at', null)
    .order('name')
    .limit(1);

  const { data: fixedRoutes, error: routeError } = input.suggestedRouteId
    ? await fixedRouteQuery.eq('id', input.suggestedRouteId)
    : await fixedRouteQuery;

  if (routeError) throw routeError;

  let route = fixedRoutes?.[0] ?? null;
  if (!route && input.suggestedRouteId) {
    const { data: fallbackRoutes, error: fallbackError } = await supabase
      .from('routes')
      .select('id, name, max_stores')
      .eq('default_seller_id', input.userId)
      .is('deleted_at', null)
      .order('name')
      .limit(1);
    if (fallbackError) throw fallbackError;
    route = fallbackRoutes?.[0] ?? null;
  }

  if (!route) {
    return { status: 'no_fixed_route', routeId: null, routeName: null };
  }

  const { data: currentStops, error: stopsError } = await supabase
    .from('route_stores')
    .select('id, store_id, sequence')
    .eq('route_id', route.id)
    .eq('is_active', true)
    .order('sequence');

  if (stopsError) throw stopsError;

  const stops = currentStops ?? [];
  if (stops.some((stop) => String(stop.store_id) === input.storeId)) {
    return { status: 'already_added', routeId: route.id, routeName: route.name };
  }

  const maxStores = Number(route.max_stores ?? 0);
  if (maxStores > 0 && stops.length >= maxStores) {
    return { status: 'pending_capacity', routeId: route.id, routeName: route.name };
  }

  const nextSequence = stops.reduce((maximum, stop) => Math.max(maximum, Number(stop.sequence ?? 0)), 0) + 1;
  const { error: insertError } = await supabase.from('route_stores').insert({
    route_id: route.id,
    store_id: input.storeId,
    sequence: nextSequence,
    is_active: true,
  });

  if (insertError) throw insertError;

  return { status: 'added', routeId: route.id, routeName: route.name };
}
