import { supabase } from '@/lib/supabase/client';

export type RouteReference = { label: string; table: string; column: string; count: number };

// Route foreign keys in the current schema. Sales and receipts are linked through
// visits/closures, not through nonexistent route_id columns on those tables.
const referenceChecks = [
  ['visitas', 'visits'], ['asignaciones', 'route_assignments'], ['ejecuciones', 'route_executions'],
  ['planes de ruta', 'route_plans'], ['planes de carga', 'load_plans'],
  ['pedidos sugeridos', 'suggested_orders'], ['pronosticos', 'demand_forecasts'],
  ['sesiones de supervision', 'supervisor_sessions'], ['jornadas', 'seller_journeys'],
  ['cierres', 'route_closures'], ['propuestas de carga', 'route_load_proposals'],
  ['ordenes del dia', 'route_daily_orders'],
  ['recorridos del prospectista', 'prospector_day_itineraries'],
  ['permisos de recorrido', 'prospector_route_controls'],
  ['solicitudes de jornada adicional', 'additional_journey_requests'],
  ['prospectos vinculados', 'prospects', 'suggested_route_id'],
  ['tiendas vinculadas', 'stores'],
] as const;

export function routeRemovalError(error: unknown) {
  if (error && typeof error === 'object' && 'message' in error) return String(error.message);
  return 'No fue posible completar la operacion. La ruta se conserva.';
}

export async function getRouteHistoricalReferences(routeId: string): Promise<RouteReference[]> {
  const results = await Promise.all(referenceChecks.map(async ([label, table, column = 'route_id']) => {
    // Some route tables have composite keys and no id column. Count using the
    // actual reference column, including suggested_route_id for prospects.
    const { count, error } = await supabase.from(table).select(column, { count: 'exact', head: true }).eq(column, routeId);
    if (error) throw new Error(`No se pudo revisar ${label}: ${routeRemovalError(error)}`);
    if (typeof count !== 'number') throw new Error(`El servidor no confirmo la revision de ${label}. No se elimino la ruta.`);
    return { label, table, column, count };
  }));
  return results.filter(reference => reference.count > 0);
}

export async function deleteUnusedRoute(routeId: string) {
  if ((await getRouteHistoricalReferences(routeId)).length) {
    throw new Error('La ruta tiene historial. Debe archivarse; no se elimino ningun dato.');
  }
  // The FK cascades route_stores in the same statement. Never delete stops first:
  // a failed parent DELETE must leave the original route and its stops intact.
  const { data, error } = await supabase.from('routes').delete().eq('id', routeId).select('id');
  if (error) throw new Error(`No se pudo eliminar la ruta: ${routeRemovalError(error)}`);
  if (data?.length !== 1 || data[0].id !== routeId) throw new Error('El servidor no confirmo la eliminacion. Revisa tus permisos y vuelve a cargar las rutas.');
}

export async function archiveUsedRoute(routeId: string) {
  const { data, error } = await supabase.from('routes').update({ is_active: false, deleted_at: new Date().toISOString() }).eq('id', routeId).select('id');
  if (error) throw new Error(`No se pudo archivar la ruta: ${routeRemovalError(error)}`);
  if (data?.length !== 1 || data[0].id !== routeId) throw new Error('El servidor no confirmo el archivo de la ruta. Revisa tus permisos.');
}
