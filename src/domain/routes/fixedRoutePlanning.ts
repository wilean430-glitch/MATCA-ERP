import { getDistanceMeters } from '@/lib/gps/distance';
import { numberRouteStops } from '@/domain/routes/routeStopNumbering';

export const ROUTE_VISIT_DAYS = ['Lunes', 'Martes', 'Miercoles', 'Jueves', 'Viernes', 'Sabado', 'Domingo'] as const;

export type RouteVisitDay = (typeof ROUTE_VISIT_DAYS)[number];

export type FixedRoute = {
  id: string;
  name: string;
  visit_day?: string | null;
  max_stores?: number | null;
  default_seller_id?: string | null;
  owner_operator_id?: string | null;
};

export type FixedRouteStore = {
  visit_cycle_start_date?: string | null;
  id?: string;
  route_id: string;
  store_id: string;
  sequence?: number | null;
  is_active?: boolean | null;
  stores?: FixedStore | null;
};

export type FixedStoreLocation = {
  latitude: number | null;
  longitude: number | null;
  is_primary?: boolean | null;
};

export type FixedStore = {
  id: string;
  code?: string | null;
  name: string;
  visit_day?: string | null;
  visit_frequency?: string | null;
  visit_cycle_start_date?: string | null;
  operative_status?: string | null;
  owner_operator_id?: string | null;
  store_locations?: FixedStoreLocation[] | null;
};

export type RouteCapacityStatus = {
  used: number;
  max: number | null;
  remaining: number | null;
  isFull: boolean;
};

export type RouteSuggestion = {
  store: FixedStore;
  distanceMeters: number | null;
  dueThisWeek: boolean;
  withoutGps: boolean;
};

export type RouteOptimizationRecommendation = {
  store: FixedStore;
  recommendedRoute: FixedRoute | null;
  recommendedDistanceMeters: number | null;
  recommendedCapacity: RouteCapacityStatus | null;
  alternativeRoute: FixedRoute | null;
  alternativeDistanceMeters: number | null;
  status: 'recommended_available' | 'recommended_full' | 'pending_no_capacity' | 'manual_review';
  explanation: string;
};

export type RouteExchangeSuggestion = {
  canApply: boolean;
  reasonCode: 'not_needed' | 'missing_gps' | 'no_alternative_route' | 'no_candidate' | 'candidate_found';
  newStore: FixedStore;
  fullRoute: FixedRoute | null;
  targetRoute: FixedRoute | null;
  candidateStore: FixedStore | null;
  candidateRouteStoreId: string | null;
  candidateSequence: number | null;
  newStoreDistanceToFullRoute: number | null;
  newStoreDistanceToTargetRoute: number | null;
  candidateDistanceToFullRoute: number | null;
  candidateDistanceToTargetRoute: number | null;
  explanation: string;
};

export function normalizeVisitDay(value?: string | null): RouteVisitDay | null {
  const normalized = normalizeText(value);
  return ROUTE_VISIT_DAYS.find((day) => normalizeText(day) === normalized) ?? null;
}

export function getRouteCapacity(route: FixedRoute, assignedStores: FixedRouteStore[]): RouteCapacityStatus {
  const max = typeof route.max_stores === 'number' && route.max_stores > 0 ? route.max_stores : null;
  const used = assignedStores.filter((routeStore) => routeStore.route_id === route.id).length;
  const remaining = max === null ? null : Math.max(max - used, 0);

  return {
    used,
    max,
    remaining,
    isFull: max !== null && used >= max,
  };
}

export function isStoreDueForWeek(store: FixedStore, date = new Date()) {
  const frequency = normalizeText(store.visit_frequency);
  const weekNumber = getWeekNumber(date);
  const monthWeek = Math.floor((date.getDate() - 1) / 7);
  const anchor = parseCalendarDate(store.visit_cycle_start_date);
  const currentDay = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  if (anchor !== null) {
    if (currentDay < anchor) return false;
    const monday = (day: number) => day - ((new Date(day).getUTCDay() + 6) % 7) * 86400000;
    if (frequency === normalizeText('Ocasional')) return monday(currentDay) === monday(anchor);
    if (frequency === normalizeText('Mensual')) {
      const start = new Date(anchor);
      return [0, -1].some(offset => {
        const month = new Date(Date.UTC(date.getFullYear(), date.getMonth() + offset, 1));
        const last = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0)).getUTCDate();
        const base = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), Math.min(start.getUTCDate(), last)));
        base.setUTCDate(base.getUTCDate() + (start.getUTCDay() - base.getUTCDay() + 7) % 7);
        return base.getTime() >= anchor && monday(base.getTime()) === monday(currentDay);
      });
    }
  }

  if (!frequency || frequency === normalizeText('Semanal')) return true;
  if (frequency === normalizeText('Quincenal')) {
    const cycleStart = parseCalendarDate(store.visit_cycle_start_date);
    if (cycleStart !== null) {
      const currentDay = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
      if (currentDay < cycleStart) return false;
      // Compare Monday-based calendar weeks, independent of DST and year changes.
      const startWeek = cycleStart - ((new Date(cycleStart).getUTCDay() + 6) % 7) * 86400000;
      const currentWeek = currentDay - ((date.getDay() + 6) % 7) * 86400000;
      return Math.round((currentWeek - startWeek) / (7 * 86400000)) % 2 === 0;
    }
    return weekNumber % 2 === 0;
  }
  if (frequency === normalizeText('Mensual')) return monthWeek === 0;
  if (frequency === normalizeText('Ocasional')) return false;

  return true;
}

export function isRouteStoreDueForWeek(stop: FixedRouteStore, date = new Date()) {
  return Boolean(stop.stores && isStoreDueForWeek({ ...stop.stores,
    visit_cycle_start_date: stop.visit_cycle_start_date ?? stop.stores.visit_cycle_start_date }, date));
}

export function getRouteSuggestions(input: {
  route: FixedRoute;
  routes: FixedRoute[];
  routeStores: FixedRouteStore[];
  stores: FixedStore[];
  selectedDay: RouteVisitDay;
  date?: Date;
}) {
  const routeStoreIds = new Set(input.routeStores.filter((routeStore) => routeStore.route_id === input.route.id).map((routeStore) => routeStore.store_id));
  const activeRouteIds = new Set(input.routes.map((route) => route.id));
  const assignedStoreIds = new Set(
    input.routeStores
      .filter((routeStore) => activeRouteIds.has(routeStore.route_id))
      .map((routeStore) => routeStore.store_id),
  );
  const assignedStores = input.stores.filter((store) => routeStoreIds.has(store.id));
  const routeCenter = calculateCenter(assignedStores);

  return input.stores
    .filter((store) => !assignedStoreIds.has(store.id))
    .filter((store) => normalizeVisitDay(store.visit_day) === input.selectedDay)
    .filter((store) => (store.operative_status ?? 'activa') === 'activa')
    .map((store) => {
      const location = getPrimaryLocation(store);
      const distanceMeters = routeCenter && location ? getDistanceMeters(routeCenter, location) : null;
      return {
        store,
        distanceMeters,
        dueThisWeek: isStoreDueForWeek(store, input.date),
        withoutGps: !location,
      } satisfies RouteSuggestion;
    })
    .sort((a, b) => {
      if (a.dueThisWeek !== b.dueThisWeek) return a.dueThisWeek ? -1 : 1;
      if (a.withoutGps !== b.withoutGps) return a.withoutGps ? 1 : -1;
      if (a.distanceMeters !== null && b.distanceMeters !== null) return a.distanceMeters - b.distanceMeters;
      return a.store.name.localeCompare(b.store.name);
    });
}

export function getAlternativeRouteWithCapacity(input: {
  currentRouteId: string;
  routes: FixedRoute[];
  routeStores: FixedRouteStore[];
  selectedDay: RouteVisitDay;
}) {
  return input.routes.find((route) => {
    if (route.id === input.currentRouteId) return false;
    if (normalizeVisitDay(route.visit_day) !== input.selectedDay) return false;
    return !getRouteCapacity(route, input.routeStores).isFull;
  }) ?? null;
}

export function getOperationalRouteStoresForDate<T extends FixedRouteStore & { stores?: FixedStore | null }>(
  routeStores: T[],
  date = new Date(),
) {
  return numberRouteStops(routeStores
    .filter((routeStore) => routeStore.is_active !== false)
    .filter((routeStore) => routeStore.stores)
    .filter((routeStore) => (routeStore.stores?.operative_status ?? 'activa') === 'activa')
    .filter((routeStore) => isRouteStoreDueForWeek(routeStore, date))
    .sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0)));
}

export function getRouteOptimizationRecommendation(input: {
  store: FixedStore;
  routes: FixedRoute[];
  routeStores: FixedRouteStore[];
  stores: FixedStore[];
  selectedDay: RouteVisitDay;
}): RouteOptimizationRecommendation {
  const storeLocation = getPrimaryLocation(input.store);
  const dayRoutes = input.routes.filter((route) => normalizeVisitDay(route.visit_day) === input.selectedDay);

  if (dayRoutes.length === 0) {
    return {
      store: input.store,
      recommendedRoute: null,
      recommendedDistanceMeters: null,
      recommendedCapacity: null,
      alternativeRoute: null,
      alternativeDistanceMeters: null,
      status: 'manual_review',
      explanation: 'No hay rutas configuradas para este dia.',
    };
  }

  if (!storeLocation) {
    const routeWithSpace = dayRoutes.find((route) => !getRouteCapacity(route, input.routeStores).isFull) ?? null;
    return {
      store: input.store,
      recommendedRoute: routeWithSpace,
      recommendedDistanceMeters: null,
      recommendedCapacity: routeWithSpace ? getRouteCapacity(routeWithSpace, input.routeStores) : null,
      alternativeRoute: null,
      alternativeDistanceMeters: null,
      status: routeWithSpace ? 'manual_review' : 'pending_no_capacity',
      explanation: routeWithSpace
        ? `Sin GPS: revisar manualmente. Ruta con espacio: ${routeWithSpace.name}.`
        : 'Sin GPS y sin rutas con espacio disponible.',
    };
  }

  const rankedRoutes = dayRoutes
    .map((route) => {
      const routeStoreIds = new Set(input.routeStores.filter((routeStore) => routeStore.route_id === route.id).map((routeStore) => routeStore.store_id));
      const assignedStores = input.stores.filter((store) => routeStoreIds.has(store.id));
      const routeCenter = calculateCenter(assignedStores);
      const distanceMeters = routeCenter ? getDistanceMeters(routeCenter, storeLocation) : null;
      return {
        route,
        capacity: getRouteCapacity(route, input.routeStores),
        distanceMeters,
      };
    })
    .sort((a, b) => {
      if (a.distanceMeters !== null && b.distanceMeters !== null) return a.distanceMeters - b.distanceMeters;
      if (a.distanceMeters !== null) return -1;
      if (b.distanceMeters !== null) return 1;
      return a.route.name.localeCompare(b.route.name);
    });

  const recommended = rankedRoutes[0] ?? null;
  const alternative = rankedRoutes.find((item) => item.route.id !== recommended?.route.id && !item.capacity.isFull) ?? null;

  if (!recommended) {
    return {
      store: input.store,
      recommendedRoute: null,
      recommendedDistanceMeters: null,
      recommendedCapacity: null,
      alternativeRoute: null,
      alternativeDistanceMeters: null,
      status: 'manual_review',
      explanation: 'No hay una ruta comparable para esta tienda.',
    };
  }

  if (recommended.distanceMeters === null) {
    const routeWithSpace = rankedRoutes.find((item) => !item.capacity.isFull) ?? null;
    return {
      store: input.store,
      recommendedRoute: routeWithSpace?.route ?? recommended.route,
      recommendedDistanceMeters: null,
      recommendedCapacity: routeWithSpace?.capacity ?? recommended.capacity,
      alternativeRoute: null,
      alternativeDistanceMeters: null,
      status: routeWithSpace ? 'manual_review' : 'pending_no_capacity',
      explanation: routeWithSpace
        ? `No hay base GPS en rutas del dia; revisar manualmente. Ruta con espacio: ${routeWithSpace.route.name}.`
        : 'No hay base GPS y todas las rutas del dia estan llenas.',
    };
  }

  if (!recommended.capacity.isFull) {
    return {
      store: input.store,
      recommendedRoute: recommended.route,
      recommendedDistanceMeters: recommended.distanceMeters,
      recommendedCapacity: recommended.capacity,
      alternativeRoute: null,
      alternativeDistanceMeters: null,
      status: 'recommended_available',
      explanation: `Mas cercana a ${recommended.route.name}.`,
    };
  }

  if (alternative) {
    return {
      store: input.store,
      recommendedRoute: recommended.route,
      recommendedDistanceMeters: recommended.distanceMeters,
      recommendedCapacity: recommended.capacity,
      alternativeRoute: alternative.route,
      alternativeDistanceMeters: alternative.distanceMeters,
      status: 'recommended_full',
      explanation: `${recommended.route.name} es la mas cercana, pero esta llena. Alternativa con espacio: ${alternative.route.name}.`,
    };
  }

  return {
    store: input.store,
    recommendedRoute: recommended.route,
    recommendedDistanceMeters: recommended.distanceMeters,
    recommendedCapacity: recommended.capacity,
    alternativeRoute: null,
    alternativeDistanceMeters: null,
    status: 'pending_no_capacity',
    explanation: `${recommended.route.name} es la mas cercana, pero todas las rutas del dia estan llenas. Revisar intercambio futuro.`,
  };
}

export function getRouteExchangeSuggestion(input: {
  recommendation: RouteOptimizationRecommendation;
  routes: FixedRoute[];
  routeStores: FixedRouteStore[];
  stores: FixedStore[];
  selectedDay: RouteVisitDay;
}): RouteExchangeSuggestion {
  const fullRoute = input.recommendation.recommendedRoute;
  const newStore = input.recommendation.store;

  if (!fullRoute || !input.recommendation.recommendedCapacity?.isFull) {
    return buildNoExchangeSuggestion(newStore, fullRoute, 'not_needed', 'La ruta recomendada tiene espacio; no se necesita intercambio.');
  }

  const fullRouteCenter = getRouteCenter(fullRoute.id, input.routeStores, input.stores);
  const newStoreLocation = getPrimaryLocation(newStore);

  if (!fullRouteCenter || !newStoreLocation) {
    return buildNoExchangeSuggestion(newStore, fullRoute, 'missing_gps', 'Ruta recomendada llena; no hay GPS suficiente para sugerir intercambio.');
  }

  const alternatives = input.routes
    .filter((route) => route.id !== fullRoute.id)
    .filter((route) => normalizeVisitDay(route.visit_day) === input.selectedDay)
    .filter((route) => route.owner_operator_id === undefined || fullRoute.owner_operator_id === undefined || route.owner_operator_id === fullRoute.owner_operator_id)
    .map((route) => ({
      route,
      capacity: getRouteCapacity(route, input.routeStores),
      center: getRouteCenter(route.id, input.routeStores, input.stores),
    }))
    .filter((item): item is { route: FixedRoute; capacity: RouteCapacityStatus; center: { latitude: number; longitude: number } } => !item.capacity.isFull && Boolean(item.center));

  if (alternatives.length === 0) {
    return buildNoExchangeSuggestion(newStore, fullRoute, 'no_alternative_route', 'Ruta recomendada llena; no hay otra ruta del mismo dia con espacio y GPS base.');
  }

  const candidateRows = input.routeStores
    .filter((routeStore) => routeStore.route_id === fullRoute.id)
    .filter((routeStore) => routeStore.is_active !== false)
    .map((routeStore) => ({
      routeStore,
      store: input.stores.find((store) => store.id === routeStore.store_id) ?? null,
    }))
    .filter((item): item is { routeStore: FixedRouteStore; store: FixedStore } => Boolean(item.store))
    .filter((item) => (item.store.operative_status ?? 'activa') === 'activa')
    .filter((item) => normalizeText(item.store.visit_frequency) !== normalizeText('Ocasional'))
    .filter((item) => item.store.owner_operator_id === undefined || fullRoute.owner_operator_id === undefined || item.store.owner_operator_id === fullRoute.owner_operator_id)
    .filter((item) => Boolean(getPrimaryLocation(item.store)));

  const newToFull = getDistanceMeters(fullRouteCenter, newStoreLocation);
  const options = candidateRows.flatMap((candidate) => {
    const candidateLocation = getPrimaryLocation(candidate.store);
    if (!candidateLocation) return [];

    return alternatives.flatMap((alternative) => {
      const newToAlternative = getDistanceMeters(alternative.center, newStoreLocation);
      const candidateToFull = getDistanceMeters(fullRouteCenter, candidateLocation);
      const candidateToAlternative = getDistanceMeters(alternative.center, candidateLocation);
      const newStoreFitsFullRouteBetter = newToFull < newToAlternative;
      const candidateFitsAlternative = candidateToAlternative <= Math.max(candidateToFull * 1.35, 2500);

      if (!newStoreFitsFullRouteBetter || !candidateFitsAlternative) return [];

      return [{
        candidate,
        alternative,
        newToAlternative,
        candidateToFull,
        candidateToAlternative,
        score: candidateToAlternative + Math.max(candidateToAlternative - candidateToFull, 0),
      }];
    });
  }).sort((a, b) => a.score - b.score);

  const best = options[0];
  if (!best) {
    return buildNoExchangeSuggestion(newStore, fullRoute, 'no_candidate', 'Ruta recomendada llena; no se encontro intercambio conveniente.');
  }

  return {
    canApply: Boolean(best.candidate.routeStore.id),
    reasonCode: 'candidate_found',
    newStore,
    fullRoute,
    targetRoute: best.alternative.route,
    candidateStore: best.candidate.store,
    candidateRouteStoreId: best.candidate.routeStore.id ?? null,
    candidateSequence: best.candidate.routeStore.sequence ?? null,
    newStoreDistanceToFullRoute: newToFull,
    newStoreDistanceToTargetRoute: best.newToAlternative,
    candidateDistanceToFullRoute: best.candidateToFull,
    candidateDistanceToTargetRoute: best.candidateToAlternative,
    explanation: `Agregar ${newStore.name} a ${fullRoute.name} y mover ${best.candidate.store.name} a ${best.alternative.route.name}.`,
  };
}

export function formatDistance(distanceMeters: number | null) {
  if (distanceMeters === null) return 'Sin GPS';
  if (distanceMeters < 1000) return `${Math.round(distanceMeters)} m`;
  return `${(distanceMeters / 1000).toFixed(1)} km`;
}

function getPrimaryLocation(store: FixedStore) {
  const locations = store.store_locations ?? [];
  const location = locations.find((item) => item.is_primary) ?? locations[0];
  if (!location || location.latitude === null || location.longitude === null) return null;
  return {
    latitude: Number(location.latitude),
    longitude: Number(location.longitude),
  };
}

function calculateCenter(stores: FixedStore[]) {
  const locations = stores.map(getPrimaryLocation).filter((location): location is { latitude: number; longitude: number } => Boolean(location));
  if (locations.length === 0) return null;

  return {
    latitude: locations.reduce((sum, location) => sum + location.latitude, 0) / locations.length,
    longitude: locations.reduce((sum, location) => sum + location.longitude, 0) / locations.length,
  };
}

function getRouteCenter(routeId: string, routeStores: FixedRouteStore[], stores: FixedStore[]) {
  const routeStoreIds = new Set(routeStores.filter((routeStore) => routeStore.route_id === routeId).map((routeStore) => routeStore.store_id));
  return calculateCenter(stores.filter((store) => routeStoreIds.has(store.id)));
}

function buildNoExchangeSuggestion(
  newStore: FixedStore,
  fullRoute: FixedRoute | null,
  reasonCode: RouteExchangeSuggestion['reasonCode'],
  explanation: string,
): RouteExchangeSuggestion {
  return {
    canApply: false,
    reasonCode,
    newStore,
    fullRoute,
    targetRoute: null,
    candidateStore: null,
    candidateRouteStoreId: null,
    candidateSequence: null,
    newStoreDistanceToFullRoute: null,
    newStoreDistanceToTargetRoute: null,
    candidateDistanceToFullRoute: null,
    candidateDistanceToTargetRoute: null,
    explanation,
  };
}

function parseCalendarDate(value?: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const timestamp = Date.UTC(year, month - 1, day);
  return new Date(timestamp).toISOString().slice(0, 10) === value ? timestamp : null;
}

function getWeekNumber(date: Date) {
  const firstDay = new Date(date.getFullYear(), 0, 1);
  const days = Math.floor((date.getTime() - firstDay.getTime()) / 86400000);
  return Math.ceil((days + firstDay.getDay() + 1) / 7);
}

function normalizeText(value?: string | null) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}
