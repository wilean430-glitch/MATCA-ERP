import { applyRecoveryStops, withRecoveryVisitDates, type RecoveryRequest } from '@/features/recovery/recoveryModel';
import { rebuildReceivedInventory } from '@/domain/seller-operation/rebuildInventory';
import { businessDateKey, canonicalCommercialRows, isInJourneyPeriod, latestJourney, type JourneyPeriod } from '@/domain/seller-operation/journeyPeriod';
import { getOperationalRouteStoresForDate, normalizeVisitDay, ROUTE_VISIT_DAYS, type FixedRouteStore } from '@/domain/routes/fixedRoutePlanning';
import type { DeviceHealthRow } from '@/lib/offline/deviceTelemetryTypes';
import type { FieldLocation } from './locationTypes';
import type { RouteStoreStop, RouteSummary, RouteVisit } from '@/domain/routes/types';
import { buildProspectorDayStops } from '@/features/prospector/prospectorDayPlan';
import { applyItinerary, type ProspectorItinerary } from '@/features/prospector/itineraryModel';
import { applyDailyOrder, type DailyRouteOrder } from '@/features/routes/dailyRouteOrderModel';
import { routeMapStops } from '@/features/routes/routeMapModel';
import { effectiveRouteVisits } from '@/features/seller/operation/sellerRouteProgress';
import { validRoadRoute } from '@/features/routes/roadRouteModel';
import { combinationProgressStops, type RouteCombination } from '@/features/routes/combinations/model';

export type MonitorRow = Record<string, unknown> & { id: string };
export type MonitorWorker = { id: string; name: string; roles: string[] };
export type MonitorSnapshot = {
  protocol: 1; complete: true; userId: string; snapshotAt: string;
  workers: MonitorWorker[]; devices: DeviceHealthRow[];
  locations?: FieldLocation[];
  routePlanningProtocol?: 1;
  combinations?: RouteCombination[];
  recoveries?: RecoveryRequest[];
  recoveryError?: string;
  rows: Array<{ table: string; id: string; row: MonitorRow }>;
};

const text = (value: unknown) => String(value ?? '');
const number = (value: unknown) => Number.isFinite(Number(value)) ? Number(value) : 0;
const live = (row: MonitorRow) => !row.deleted_at;

/** Build shared indexes only for this confirmed server snapshot. No cross-account cache. */
function indexMonitorSnapshot(snapshot: MonitorSnapshot) {
  const tables = new Map<string, MonitorRow[]>();
  const bySeller = new Map<string, Map<string, MonitorRow[]>>();
  for (const entry of snapshot.rows) {
    if (!live(entry.row)) continue;
    if (!tables.has(entry.table)) tables.set(entry.table, []);
    tables.get(entry.table)!.push(entry.row);
    if (typeof entry.row.seller_id === 'string') {
      if (!bySeller.has(entry.table)) bySeller.set(entry.table, new Map());
      const sellers = bySeller.get(entry.table)!;
      if (!sellers.has(entry.row.seller_id)) sellers.set(entry.row.seller_id, []);
      sellers.get(entry.row.seller_id)!.push(entry.row);
    }
  }
  const rows = (table: string) => tables.get(table) ?? [];
  return { tables, bySeller, stores: new Map(rows('stores').map(row => [row.id, row])),
    products: new Map(rows('products').map(row => [row.id, row])),
    routes: new Map(rows('routes').map(row => [row.id, row])) };
}

/** Pure server-only projection. Never supplement with IndexedDB or outbox data. */
export function projectWorker(snapshot: MonitorSnapshot, workerId: string) {
  return projectWorkerFromIndex(snapshot, workerId, indexMonitorSnapshot(snapshot));
}

export function projectWorkers(snapshot: MonitorSnapshot, workerIds: readonly string[] = snapshot.workers.map(worker => worker.id)) {
  const index = indexMonitorSnapshot(snapshot);
  return new Map(workerIds.map(id => [id, projectWorkerFromIndex(snapshot, id, index)]));
}

function projectWorkerFromIndex(snapshot: MonitorSnapshot, workerId: string, index: ReturnType<typeof indexMonitorSnapshot>) {
  const rows = (table: string) => index.tables.get(table) ?? [];
  const own = (table: string) => index.bySeller.get(table)?.get(workerId) ?? [];
  const day = businessDateKey(snapshot.snapshotAt);
  const today = (value: unknown) => businessDateKey(text(value)) === day;
  const { stores, products } = index;
  const storeName = (id: unknown) => text(stores.get(text(id))?.name) || 'Tienda sin nombre';
  const journey = latestJourney(own('seller_journeys') as unknown as JourneyPeriod[]);
  const previousJourney = Boolean(journey?.status === 'active' && !today(journey.started_at));
  const currentJourney = journey && today(journey.started_at) ? journey : null;
  const visits = own('visits').filter(row => today(row.arrival_at ?? row.created_at)
    && (!currentJourney || isInJourneyPeriod(text(row.arrival_at ?? row.created_at), currentJourney)));
  const items = canonicalCommercialRows(rows('sale_items'));
  const sales = canonicalCommercialRows(own('sales')).filter(row => today(row.sold_at));
  const detailedSales = sales.map((sale): MonitorRow & { storeName: string; complete: boolean; detail: MonitorRow[] } => {
    const detail = items.filter(item => item.sale_id === sale.id);
    const gross = detail.reduce((sum, item) => sum + Math.round(number(item.quantity) * number(item.unit_price) * 100), 0);
    const discounts = detail.reduce((sum, item) => sum + Math.round(number(item.discount_amount) * 100), 0);
    const complete = detail.length > 0 && detail.every(item => number(item.quantity) > 0 && number(item.unit_price) >= 0
      && Math.round(number(item.subtotal) * 100) === Math.round((number(item.quantity) * number(item.unit_price) - number(item.discount_amount)) * 100))
      && gross === Math.round(number(sale.subtotal) * 100) && Math.round(number(sale.discount_total) * 100) >= discounts
      && gross - Math.round(number(sale.discount_total) * 100) === Math.round(number(sale.total) * 100);
    return { ...sale, storeName: storeName(sale.store_id), complete, detail };
  }).sort((a, b) => text(b.sold_at).localeCompare(text(a.sold_at)));
  const payments = canonicalCommercialRows(own('payments')).filter(row => today(row.paid_at));
  const loads = own('seller_loads').filter(row => row.received_at && row.is_test_load !== true && row.test_mode !== true)
    .map(row => ({ id: row.id, seller_id: row.seller_id, received_at: row.received_at,
      seller_load_items: rows('seller_load_items').filter(item => item.seller_load_id === row.id)
        .map(item => ({ product_id: item.product_id, received_quantity: item.received_quantity })) }));
  const closures = new Map(own('route_closures').map(row => [row.id, row]));
  const returns = rows('route_receptions').filter(row => row.inventory_returned_at && closures.has(text(row.route_closure_id)))
    .map(row => ({ seller_id: workerId, closed_through_at: text(row.inventory_closed_through_at),
      product_ids: rows('route_reception_items').filter(item => item.route_reception_id === row.id).map(item => text(item.product_id)) }));
  const inventory = rebuildReceivedInventory(own('movements'), loads, returns).map(row => ({ ...row,
    name: text(products.get(row.product_id)?.name) || 'Producto sin nombre', sku: text(products.get(row.product_id)?.sku),
  })).sort((a, b) => a.name.localeCompare(b.name));
  const calendar = new Date(`${day}T12:00:00`);
  const weekday = ROUTE_VISIT_DAYS[(calendar.getDay() + 6) % 7];
  const assignments = rows('route_assignments').filter(row => row.user_id === workerId && row.is_active !== false);
  const activeExecution = own('route_executions').filter(row => row.status === 'active' && today(row.started_at)
    && (!currentJourney || isInJourneyPeriod(text(row.started_at), currentJourney))
    && (!currentJourney?.operator_id || !row.operator_id || row.operator_id === currentJourney.operator_id))
    .sort((a, b) => text(b.started_at).localeCompare(text(a.started_at)))[0];
  const activeRouteId = text(activeExecution?.route_id ?? currentJourney?.route_id);
  const combined = snapshot.combinations?.find(p => p.seller_id === workerId && p.work_date === day && p.status === 'confirmed'
    && (!activeRouteId || activeRouteId === p.primary_route_id));
  const catalog = index.routes;
  const routes = new Map<string, MonitorRow>();
  for (const assignment of assignments) {
    const route = assignment.routes as MonitorRow | null;
    if (route) catalog.set(route.id, route);
    if (!activeRouteId && route && normalizeVisitDay(text(route.visit_day)) === weekday) routes.set(route.id, route);
  }
  // A live execution wins over old assignments and the route's usual weekday.
  if (activeRouteId && catalog.has(activeRouteId)) routes.set(activeRouteId, catalog.get(activeRouteId)!);
  if (!activeRouteId) {
    const extra = snapshot.recoveries?.find(r=>r.seller_id===workerId&&r.status==='approved'&&r.target_date===day);
    if(extra?.target_route_id&&catalog.has(extra.target_route_id)){routes.clear();routes.set(extra.target_route_id,catalog.get(extra.target_route_id)!);}
  }
  if (combined) {
    routes.clear(); routes.set(combined.primary_route_id, { id: combined.primary_route_id, name: combined.name, owner_operator_id: combined.operator_id });
  }
  const routeProgress = [...routes.values()].map(route => {
    const fixed = getOperationalRouteStoresForDate(rows('route_stores').filter(row => row.route_id === route.id).map(row => ({
      ...row, stores: stores.get(text(row.store_id)) ?? row.stores,
    })) as unknown as FixedRouteStore[], calendar);
    const daily = rows('route_daily_orders').find(p => p.route_id === route.id && p.seller_id === workerId
      && p.operator_id === route.owner_operator_id && p.work_date === day);
    const assigned = applyDailyOrder(fixed as unknown as RouteStoreStop[], daily as unknown as DailyRouteOrder ?? null, day);
    const isProspector = snapshot.workers.find(w => w.id === workerId)?.roles.includes('Prospector');
    const plannedStops = combined?.primary_route_id === route.id ? combinationProgressStops(combined) : isProspector && snapshot.routePlanningProtocol === 1 ? buildProspectorDayStops({
      userId: workerId, route: route as unknown as RouteSummary, stops: assigned, prospects: rows('prospects'),
      stores: rows('stores'), visits: withRecoveryVisitDates(own('visits'), snapshot.recoveries ?? []), workDate: day,
    }) : assigned;
    const dayStops = applyRecoveryStops(plannedStops, snapshot.recoveries ?? [], route as unknown as RouteSummary, workerId, day);
    const itinerary = rows('prospector_day_itineraries').find(p => p.route_id === route.id && p.seller_id === workerId
      && p.operator_id === route.owner_operator_id && p.work_date === day);
    const stops = applyItinerary(dayStops, isProspector ? itinerary as unknown as ProspectorItinerary ?? null : null);
    const unique = [...new Map(stops.map(stop => [stop.store_id, stop])).values()];
    const effectiveVisits = effectiveRouteVisits(visits as unknown as RouteVisit[]);
    const progress = unique.map(stop => {
      const visit = effectiveVisits.filter(v => v.store_id === stop.store_id && v.route_id === route.id)
        .sort((a, b) => text(b.arrival_at ?? b.created_at).localeCompare(text(a.arrival_at ?? a.created_at)))[0];
      const state = stop.combination_completed ? 'Finalizada' : !visit || visit.status === 'pendiente' ? 'Pendiente' : ['cerrada','completada','FINALIZADA'].includes(visit.status) ? 'Finalizada'
        : visit.status === 'reenviada_al_final' ? 'Al final' : 'En visita';
      return { storeId: stop.store_id, name: stop.stores?.name ?? storeName(stop.store_id), state,
        kind: stop.stop_kind ?? 'route', recoveryDate: stop.recovery_source_date, outcome: text((visit as unknown as MonitorRow)?.final_outcome), at: text(visit?.departure_at ?? visit?.arrival_at) };
    });
    const points = routeMapStops(unique, []), kinds = new Map(unique.map(s => [s.id, s.stop_kind ?? 'route']));
    const roadScope = { mode: 'prospector' as const, routeId: route.id, sellerId: workerId, operatorId: text(route.owner_operator_id), workDate: day };
    const roadStops = points.map(p => ({ storeId: p.storeId!, position: p.position }));
    const road = validRoadRoute(itinerary?.road_geometry, roadScope, roadStops)
      && JSON.stringify((itinerary!.road_geometry as {storeIds: string[]}).storeIds) === JSON.stringify(unique.map(s => s.store_id)) ? itinerary!.road_geometry : null;
    return { id: route.id, name: text(route.name), stops: progress, completed: progress.filter(stop => stop.state === 'Finalizada').length,
      road,
      mapStops: points.map((p, i) => ({ ...p, number: i + 1, kind: kinds.get(p.id) })),
      confirmedAt: text(itinerary?.updated_at ?? (daily?.enabled ? daily.updated_at : null)) };
  });
  return { journey, previousJourney, day, routes: routeProgress, visits, sales: detailedSales,
    salesAmount: detailedSales.filter(row => row.complete).reduce((sum, row) => sum + number(row.total), 0),
    incompleteSales: detailedSales.filter(row => !row.complete).length,
    collectedAmount: payments.reduce((sum, row) => sum + number(row.amount), 0), inventory,
    devices: snapshot.devices.filter(row => row.user_id === workerId),
  };
}
