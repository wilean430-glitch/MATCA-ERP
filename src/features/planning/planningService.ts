import { getProducts } from '@/domain/products/productsApi';
import { supabase } from '@/lib/supabase/client';
import { offlineDb } from '@/lib/offline/db';
import { readRemotePages } from '@/lib/offline/readRemotePages';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { getWarehouseScope } from '@/lib/offline/localWarehouseRepository';

type DataRow = Record<string, unknown>;

export type ProductPlanningRow = {
  productId: string;
  productName: string;
  currentStock: number;
  suggestedProduction: number;
  requiredProduction: number;
  projectedSurplus: number;
  historicalAverage: number;
  weightedAverage: number;
  trend: PlanningTrend;
  trendPercent: number;
  confidence: PlanningConfidence;
  confidenceWeeks: number;
  explanation: string;
  soldQuantity: number;
  changedDeliveredQuantity: number;
  changedReceivedQuantity: number;
};

export type RouteLoadSuggestionRow = {
  routeId: string;
  routeName: string;
  productId: string;
  productName: string;
  averageConsumption: number;
  weightedAverage: number;
  suggestedLoad: number;
  stockoutRiskCount: number;
  averageReturned: number;
  trend: PlanningTrend;
  trendPercent: number;
  confidence: PlanningConfidence;
  storeGrowthAdjustment: number;
  explanation: string;
  recommendation: string;
};

export type RouteConsumptionSummary = {
  routeId: string;
  routeName: string;
  products: Array<{
    productId: string;
    productName: string;
    averageWeeklyConsumption: number;
    totalConsumption: number;
  }>;
};

export type StoreConsumptionSummary = {
  storeId: string;
  storeName: string;
  routeName: string;
  totalConsumption: number;
  trend: PlanningTrend;
  trendPercent: number;
  confidence: PlanningConfidence;
  isNewStore: boolean;
  products: Array<{
    productId: string;
    productName: string;
    averageConsumption: number;
    totalConsumption: number;
  }>;
};

export type PlanningTrend = 'GROWING' | 'DECLINING' | 'STABLE';
export type PlanningConfidence = 'ALTA' | 'MEDIA' | 'BAJA';

export type PlanningAdjustmentContext = {
  seasons?: unknown[];
  holidays?: unknown[];
  promotions?: unknown[];
  weather?: unknown;
  specialEvents?: unknown[];
};

export type PlanningAlert = {
  severity: 'critical' | 'warning' | 'info';
  title: string;
  message: string;
  routeName?: string;
  productName?: string;
};

export type PlanningDashboardData = {
  generatedAt: string;
  historyStartDate: string;
  historyEndDate: string;
  historyDays: number;
  source: 'supabase' | 'indexeddb' | 'mixed';
  totals: {
    productsWithDemand: number;
    suggestedProductionUnits: number;
    requiredProductionUnits: number;
    criticalAlerts: number;
    surplusAlerts: number;
  };
  productionSuggestions: ProductPlanningRow[];
  routeLoadSuggestions: RouteLoadSuggestionRow[];
  routeConsumption: RouteConsumptionSummary[];
  storeConsumption: StoreConsumptionSummary[];
  alerts: PlanningAlert[];
  limitations: string[];
};

type DemandRecord = {
  productId: string;
  routeId: string;
  storeId: string;
  date: string;
  quantity: number;
  kind: 'sale' | 'change_delivered' | 'change_received';
};

const HISTORY_DAYS = 84;
const WEIGHTED_WEEKS = 4;
const WEEK_WEIGHTS = [0.5, 0.3, 0.15, 0.05] as const;
const TARGET_DAYS_TO_PRODUCE = 1;
const SAFETY_FACTOR = 1.15;
const STOCKOUT_THRESHOLD = 0.9;
const SURPLUS_THRESHOLD = 5;
const TREND_THRESHOLD_PERCENT = 5;

export async function loadPlanningDashboardData(): Promise<PlanningDashboardData> {
  const identity=getSyncIdentity();
  const profile=identity.userId ? await offlineDb.authProfiles.get(identity.userId) : null;
  assertSyncIdentity(identity);
  const productionOnly=profile?.roles.includes('Produccion') && !profile.roles.includes('Administrador');
  const productionDemand=productionOnly ? await fetchProductionDemand() : null;
  const historyEnd = new Date();
  const historyStart = new Date(historyEnd);
  historyStart.setDate(historyStart.getDate() - HISTORY_DAYS);

  const [
    products,
    salesResult,
    saleItemsResult,
    visitsResult,
    routesResult,
    storesResult,
    changesResult,
    changeItemsResult,
    routeLoadsResult,
    routeLoadItemsResult,
    routeClosuresResult,
    routeClosureItemsResult,
  ] = await Promise.all([
    getProducts().catch(() => []),
    fetchRows('sales', 'sales'),
    fetchRows('sale_items', 'saleItems'),
    fetchRows('visits', 'visits'),
    fetchRows('routes', null),
    fetchRows('stores', 'stores'),
    fetchRows('change_headers', 'changes'),
    fetchRows('change_items', 'changeItems'),
    fetchRows('seller_loads', 'routeLoads'),
    fetchRows('seller_load_items', 'routeLoadItems'),
    fetchRows('route_closures', 'routeClosures'),
    fetchRows('route_closure_items', 'routeClosureItems'),
  ]);

  const sources = [
    salesResult.source,
    saleItemsResult.source,
    visitsResult.source,
    routesResult.source,
    storesResult.source,
    changesResult.source,
    changeItemsResult.source,
    routeLoadsResult.source,
    routeLoadItemsResult.source,
    routeClosuresResult.source,
    routeClosureItemsResult.source,
  ];
  const source = sources.every((item) => item === 'supabase') ? 'supabase' : sources.every((item) => item === 'indexeddb') ? 'indexeddb' : 'mixed';

  const productMap = buildProductMap(products as unknown as DataRow[]);
  const routeMap = buildNameMap(routesResult.rows, 'Ruta');
  const storeMap = buildNameMap(storesResult.rows, 'Tienda');
  for (const row of productionDemand?.rows ?? []) {
    if (row.route_id && row.route_name) routeMap.set(String(row.route_id),String(row.route_name));
    if (row.store_id && row.store_name) storeMap.set(String(row.store_id),String(row.store_name));
  }
  const visitsById = new Map(visitsResult.rows.map((visit) => [getId(visit), visit]));
  const salesById = new Map(salesResult.rows.map((sale) => [getId(sale), sale]));
  const changesById = new Map(changesResult.rows.map((change) => [getId(change), change]));

  const demand = (productionDemand ? productionDemand.rows.map(row=>({productId:String(row.product_id),routeId:String(row.route_id ?? 'sin-ruta'),
    storeId:String(row.store_id ?? 'sin-tienda'),date:String(row.date),quantity:Number(row.quantity),kind:String(row.kind) as DemandRecord['kind']})) : [
    ...buildSaleDemand(saleItemsResult.rows, salesById, visitsById),
    ...buildChangeDemand(changeItemsResult.rows, changesById, visitsById),
  ]).filter((record) => {
    const time = new Date(record.date).getTime();
    return Number.isFinite(time) && time >= historyStart.getTime() && time <= historyEnd.getTime();
  });

  const soldDemand = demand.filter((record) => record.kind !== 'change_received');
  const receivedChanges = demand.filter((record) => record.kind === 'change_received');
  const planningDate = new Date(historyEnd);
  planningDate.setDate(planningDate.getDate() + 1);
  const nextWeekday = planningDate.getDay();
  const adjustmentContext = createPlanningAdjustmentContext();
  const productionSuggestions = buildProductionSuggestions({
    products: productMap,
    demand: soldDemand,
    receivedChanges,
    nextWeekday,
    planningDate,
    adjustmentContext,
  });
  const routeLoadSuggestions = buildRouteLoadSuggestions({
    products: productMap,
    routes: routeMap,
    demand: soldDemand,
    receivedChanges,
    routeLoads: routeLoadsResult.rows,
    routeLoadItems: routeLoadItemsResult.rows,
    routeClosures: routeClosuresResult.rows,
    routeClosureItems: routeClosureItemsResult.rows,
    planningDate,
    nextWeekday,
    adjustmentContext,
  });
  const routeConsumption = buildRouteConsumption(productMap, routeMap, soldDemand);
  const storeConsumption = buildStoreConsumption(productMap, routeMap, storeMap, soldDemand, visitsById);
  const alerts = buildPlanningAlerts(routeLoadSuggestions, productionSuggestions);

  return {
    generatedAt: new Date().toISOString(),
    historyStartDate: historyStart.toISOString(),
    historyEndDate: historyEnd.toISOString(),
    historyDays: HISTORY_DAYS,
    source,
    totals: {
      productsWithDemand: productionSuggestions.filter((item) => item.weightedAverage > 0).length,
      suggestedProductionUnits: sum(productionSuggestions, 'suggestedProduction'),
      requiredProductionUnits: sum(productionSuggestions, 'requiredProduction'),
      criticalAlerts: alerts.filter((alert) => alert.severity === 'critical').length,
      surplusAlerts: alerts.filter((alert) => alert.title.includes('Excedente')).length,
    },
    productionSuggestions,
    routeLoadSuggestions,
    routeConsumption,
    storeConsumption,
    alerts,
    limitations: [
      'El calculo usa ventas, partidas de venta, visitas, rutas, tiendas, cambios, cargas y cierres existentes.',
      'La recomendacion principal aprende del mismo dia de la semana: si se planea viernes, usa viernes historicos.',
      'El promedio ponderado usa las ultimas cuatro semanas con pesos 50%, 30%, 15% y 5%.',
      'Si Supabase no entrega una tabla, se usa IndexedDB local como respaldo; no se generan datos simulados.',
      'Los productos recibidos en cambios se reportan como retorno/devolucion, pero no siempre se descuentan de produccion porque la razon del cambio puede no indicar si vuelve a inventario vendible.',
      'El riesgo de desabasto se infiere comparando demanda historica contra carga historica disponible por ruta/producto.',
      'La arquitectura queda preparada para temporadas, vacaciones, promociones, clima y eventos especiales mediante un contexto de ajustes aun no aplicado.',
    ],
  };
}

export async function fetchProductionDemand(): Promise<{rows:DataRow[];source:'supabase'|'indexeddb'}> {
  const scope=await getWarehouseScope();
  const cached=async()=>{
    const profile=await offlineDb.authProfiles.get(scope.identity.userId!);
    assertSyncIdentity(scope.identity);
    if (profile?.planningDemand?.operatorId!==scope.operatorId) throw new Error('No hay una copia de demanda para este operador. Conectate para descargarla.');
    return {rows:profile.planningDemand.rows,source:'indexeddb' as const};
  };
  if (typeof navigator!=='undefined' && !navigator.onLine) return cached();
  try {
    const rows=asRows(await readRemotePages((from,to)=>supabase.rpc('get_production_demand',{p_operator:scope.operatorId,p_offset:from,p_limit:to-from+1})));
    assertSyncIdentity(scope.identity);
    await offlineDb.authProfiles.update(scope.identity.userId!,{planningDemand:{operatorId:scope.operatorId,rows}});
    assertSyncIdentity(scope.identity);
    return {rows,source:'supabase'};
  } catch {
    assertSyncIdentity(scope.identity);
    return cached();
  }
}

async function fetchRows(tableName: string, localTable: string | null): Promise<{ rows: DataRow[]; source: 'supabase' | 'indexeddb' }> {
  const identity = getSyncIdentity();
  try {
    const rows = await readRemotePages((from, to) => supabase.from(tableName).select('*').order('id').range(from, to));
    return { rows: asRows(rows), source: 'supabase' };
  } catch {
    assertSyncIdentity(identity);
    if (!localTable) return { rows: [], source: 'indexeddb' };
    const rows = await offlineDb.table(localTable).toArray().catch(() => []);
    assertSyncIdentity(identity);
    return { rows: asRows(rows), source: 'indexeddb' };
  }
}

function buildProductMap(products: DataRow[]) {
  const map = new Map<string, { id: string; name: string; currentStock: number }>();
  for (const product of products) {
    const id = getId(product);
    if (!id) continue;
    map.set(id, {
      id,
      name: getName(product, 'Producto'),
      currentStock: numberValue(product.current_stock ?? product.stock ?? product.quantity),
    });
  }
  return map;
}

function buildNameMap(rows: DataRow[], fallback: string) {
  const map = new Map<string, string>();
  for (const row of rows) {
    const id = getId(row);
    if (id) map.set(id, getName(row, fallback));
  }
  return map;
}

function buildSaleDemand(saleItems: DataRow[], salesById: Map<string, DataRow>, visitsById: Map<string, DataRow>): DemandRecord[] {
  return saleItems.map((item) => {
    const sale = salesById.get(String(item.sale_id ?? '')) ?? {};
    const visit = visitsById.get(String(sale.visit_id ?? item.visit_id ?? '')) ?? {};
    return {
      productId: String(item.product_id ?? ''),
      routeId: String(sale.route_id ?? visit.route_id ?? visit.route_plan_id ?? 'sin-ruta'),
      storeId: String(sale.store_id ?? visit.store_id ?? 'sin-tienda'),
      date: String(sale.sold_at ?? sale.created_at ?? item.created_at ?? visit.created_at ?? new Date().toISOString()),
      quantity: numberValue(item.quantity),
      kind: 'sale' as const,
    };
  }).filter((record) => record.productId && record.quantity > 0);
}

function buildChangeDemand(changeItems: DataRow[], changesById: Map<string, DataRow>, visitsById: Map<string, DataRow>): DemandRecord[] {
  return changeItems.map((item) => {
    const change = changesById.get(String(item.change_id ?? '')) ?? {};
    const visit = visitsById.get(String(change.visit_id ?? item.visit_id ?? '')) ?? {};
    return {
      productId: String(item.product_id ?? ''),
      routeId: String(change.route_id ?? visit.route_id ?? visit.route_plan_id ?? 'sin-ruta'),
      storeId: String(change.store_id ?? visit.store_id ?? 'sin-tienda'),
      date: String(change.created_at ?? item.created_at ?? visit.created_at ?? new Date().toISOString()),
      quantity: numberValue(item.quantity),
      kind: isReceivedChange(item) ? 'change_received' as const : 'change_delivered' as const,
    };
  }).filter((record) => record.productId && record.quantity > 0);
}

function buildProductionSuggestions(input: {
  products: Map<string, { id: string; name: string; currentStock: number }>;
  demand: DemandRecord[];
  receivedChanges: DemandRecord[];
  nextWeekday: number;
  planningDate: Date;
  adjustmentContext: PlanningAdjustmentContext;
}): ProductPlanningRow[] {
  void input.adjustmentContext;
  const demandByProduct = groupBy(input.demand, (record) => record.productId);
  const receivedByProduct = groupBy(input.receivedChanges, (record) => record.productId);

  return [...input.products.values()].map((product) => {
    const productDemand = demandByProduct.get(product.id) ?? [];
    const weekdayDemand = productDemand.filter((record) => new Date(record.date).getDay() === input.nextWeekday);
    const baseDemand = weekdayDemand.length > 0 ? weekdayDemand : productDemand;
    const historicalAverage = calculateDailyAverage(baseDemand);
    const weightedAverage = calculateWeightedSameWeekdayAverage(baseDemand, input.planningDate);
    const trend = calculateTrend(weightedAverage, historicalAverage);
    const trendFactor = getTrendLoadFactor(trend.direction, trend.percent);
    const suggestedProduction = Math.ceil(weightedAverage * trendFactor * TARGET_DAYS_TO_PRODUCE);
    const confidenceWeeks = countHistoricalWeeks(baseDemand);
    const confidence = getConfidence(confidenceWeeks);
    const changedReceivedQuantity = (receivedByProduct.get(product.id) ?? []).reduce((total, record) => total + record.quantity, 0);

    return {
      productId: product.id,
      productName: product.name,
      currentStock: product.currentStock,
      suggestedProduction,
      requiredProduction: Math.max(0, suggestedProduction - product.currentStock),
      projectedSurplus: Math.max(0, product.currentStock - suggestedProduction),
      historicalAverage: round(historicalAverage),
      weightedAverage: round(weightedAverage),
      trend: trend.direction,
      trendPercent: trend.percent,
      confidence,
      confidenceWeeks,
      explanation: buildProductionExplanation({
        productName: product.name,
        suggestedProduction,
        currentStock: product.currentStock,
        requiredProduction: Math.max(0, suggestedProduction - product.currentStock),
        confidence,
        confidenceWeeks,
        trendPercent: trend.percent,
        planningWeekday: input.nextWeekday,
      }),
      soldQuantity: round(productDemand.filter((record) => record.kind === 'sale').reduce((total, record) => total + record.quantity, 0)),
      changedDeliveredQuantity: round(productDemand.filter((record) => record.kind === 'change_delivered').reduce((total, record) => total + record.quantity, 0)),
      changedReceivedQuantity: round(changedReceivedQuantity),
    };
  }).filter((row) => row.suggestedProduction > 0 || row.currentStock > 0)
    .sort((left, right) => right.requiredProduction - left.requiredProduction || right.suggestedProduction - left.suggestedProduction);
}

function buildRouteLoadSuggestions(input: {
  products: Map<string, { id: string; name: string; currentStock: number }>;
  routes: Map<string, string>;
  demand: DemandRecord[];
  receivedChanges: DemandRecord[];
  routeLoads: DataRow[];
  routeLoadItems: DataRow[];
  routeClosures: DataRow[];
  routeClosureItems: DataRow[];
  planningDate: Date;
  nextWeekday: number;
  adjustmentContext: PlanningAdjustmentContext;
}): RouteLoadSuggestionRow[] {
  void input.adjustmentContext;
  const loadByRouteProduct = buildAverageLoadedByRouteProduct(input.routeLoads, input.routeLoadItems);
  const returnedByRouteProduct = buildReturnedByRouteProduct(input.routeClosures, input.routeClosureItems, input.receivedChanges);
  const storeGrowthByRouteProduct = buildStoreGrowthAdjustmentByRouteProduct(input.demand, input.planningDate);
  const grouped = groupBy(input.demand.filter((record) => new Date(record.date).getDay() === input.nextWeekday), (record) => `${record.routeId}:${record.productId}`);

  return [...grouped.entries()].map(([key, records]) => {
    const [routeId, productId] = key.split(':');
    const routeName = input.routes.get(routeId) ?? routeId;
    const product = input.products.get(productId);
    const averageConsumption = calculateDailyAverage(records);
    const weightedAverage = calculateWeightedSameWeekdayAverage(records, input.planningDate);
    const trend = calculateTrend(weightedAverage, averageConsumption);
    const trendFactor = getTrendLoadFactor(trend.direction, trend.percent);
    const confidenceWeeks = countHistoricalWeeks(records);
    const confidence = getConfidence(confidenceWeeks);
    const averageLoaded = loadByRouteProduct.get(key) ?? 0;
    const averageReturned = returnedByRouteProduct.get(key) ?? 0;
    const storeGrowthAdjustment = storeGrowthByRouteProduct.get(key) ?? 0;
    const stockoutRiskCount = averageLoaded > 0
      ? records.filter((record) => record.quantity >= averageLoaded * STOCKOUT_THRESHOLD).length
      : 0;
    const riskFactor = stockoutRiskCount > 0 ? SAFETY_FACTOR : 1;
    const confidenceFactor = confidence === 'BAJA' ? 1.05 : 1;
    const suggestedLoad = Math.ceil((weightedAverage + storeGrowthAdjustment) * trendFactor * riskFactor * confidenceFactor);

    return {
      routeId,
      routeName,
      productId,
      productName: product?.name ?? productId,
      averageConsumption: round(averageConsumption),
      weightedAverage: round(weightedAverage),
      suggestedLoad,
      stockoutRiskCount,
      averageReturned: round(averageReturned),
      trend: trend.direction,
      trendPercent: trend.percent,
      confidence,
      storeGrowthAdjustment: round(storeGrowthAdjustment),
      explanation: buildRouteLoadExplanation({
        routeName,
        productName: product?.name ?? productId,
        suggestedLoad,
        weightedAverage,
        trendPercent: trend.percent,
        confidence,
        stockoutRiskCount,
        averageReturned,
      }),
      recommendation: buildRouteRecommendation(stockoutRiskCount, averageReturned, trend.direction),
    };
  }).filter((row) => row.suggestedLoad > 0)
    .sort((left, right) => left.routeName.localeCompare(right.routeName) || right.suggestedLoad - left.suggestedLoad);
}

function buildAverageLoadedByRouteProduct(loads: DataRow[], loadItems: DataRow[]) {
  const loadRoute = new Map(loads.map((load) => [getId(load), String(load.route_plan_id ?? load.route_id ?? load.routePlanId ?? 'sin-ruta')]));
  const totals = new Map<string, number[]>();

  for (const item of loadItems) {
    const loadId = String(item.seller_load_id ?? item.route_load_id ?? '');
    const routeId = loadRoute.get(loadId) ?? 'sin-ruta';
    const productId = String(item.product_id ?? '');
    if (!productId) continue;
    const key = `${routeId}:${productId}`;
    totals.set(key, [...(totals.get(key) ?? []), numberValue(item.quantity ?? item.loaded_quantity ?? item.planned_quantity)]);
  }

  return averageMap(totals);
}

function buildReturnedByRouteProduct(routeClosures: DataRow[], routeClosureItems: DataRow[], receivedChanges: DemandRecord[]) {
  const closureRoute = new Map(routeClosures.map((closure) => [getId(closure), String(closure.route_id ?? closure.route_plan_id ?? 'sin-ruta')]));
  const totals = new Map<string, number[]>();

  for (const item of routeClosureItems) {
    const closureId = String(item.route_closure_id ?? '');
    const routeId = closureRoute.get(closureId) ?? 'sin-ruta';
    const productId = String(item.product_id ?? '');
    if (!productId) continue;
    const key = `${routeId}:${productId}`;
    totals.set(key, [...(totals.get(key) ?? []), numberValue(item.quantity)]);
  }

  for (const record of receivedChanges) {
    const key = `${record.routeId}:${record.productId}`;
    totals.set(key, [...(totals.get(key) ?? []), record.quantity]);
  }

  return averageMap(totals);
}

function buildRouteConsumption(
  products: Map<string, { id: string; name: string; currentStock: number }>,
  routes: Map<string, string>,
  demand: DemandRecord[],
): RouteConsumptionSummary[] {
  const byRoute = groupBy(demand, (record) => record.routeId);
  return [...byRoute.entries()].map(([routeId, records]) => {
    const byProduct = groupBy(records, (record) => record.productId);
    return {
      routeId,
      routeName: routes.get(routeId) ?? routeId,
      products: [...byProduct.entries()].map(([productId, productRecords]) => ({
        productId,
        productName: products.get(productId)?.name ?? productId,
        averageWeeklyConsumption: round(productRecords.reduce((total, record) => total + record.quantity, 0) / Math.max(1, HISTORY_DAYS / 7)),
        totalConsumption: round(productRecords.reduce((total, record) => total + record.quantity, 0)),
      })).sort((left, right) => right.averageWeeklyConsumption - left.averageWeeklyConsumption),
    };
  }).sort((left, right) => left.routeName.localeCompare(right.routeName));
}

function buildStoreConsumption(
  products: Map<string, { id: string; name: string; currentStock: number }>,
  routes: Map<string, string>,
  stores: Map<string, string>,
  demand: DemandRecord[],
  visitsById: Map<string, DataRow>,
): StoreConsumptionSummary[] {
  void visitsById;
  const byStore = groupBy(demand, (record) => record.storeId);
  return [...byStore.entries()].map(([storeId, records]) => {
    const byProduct = groupBy(records, (record) => record.productId);
    const routeId = records[0]?.routeId ?? 'sin-ruta';
    const weightedAverage = calculateWeightedSameWeekdayAverage(records, new Date());
    const historicalAverage = calculateDailyAverage(records);
    const trend = calculateTrend(weightedAverage, historicalAverage);
    const confidenceWeeks = countHistoricalWeeks(records);
    return {
      storeId,
      storeName: stores.get(storeId) ?? storeId,
      routeName: routes.get(routeId) ?? routeId,
      totalConsumption: round(records.reduce((total, record) => total + record.quantity, 0)),
      trend: trend.direction,
      trendPercent: trend.percent,
      confidence: getConfidence(confidenceWeeks),
      isNewStore: confidenceWeeks < 4,
      products: [...byProduct.entries()].map(([productId, productRecords]) => ({
        productId,
        productName: products.get(productId)?.name ?? productId,
        averageConsumption: round(productRecords.reduce((total, record) => total + record.quantity, 0) / Math.max(1, uniqueDays(productRecords).length)),
        totalConsumption: round(productRecords.reduce((total, record) => total + record.quantity, 0)),
      })).sort((left, right) => right.totalConsumption - left.totalConsumption),
    };
  }).sort((left, right) => right.totalConsumption - left.totalConsumption);
}

function buildPlanningAlerts(routeLoads: RouteLoadSuggestionRow[], production: ProductPlanningRow[]): PlanningAlert[] {
  const stockoutAlerts = routeLoads
    .filter((row) => row.stockoutRiskCount > 0)
    .map((row): PlanningAlert => ({
      severity: row.stockoutRiskCount >= 3 ? 'critical' : 'warning',
      title: 'Riesgo de desabasto',
      message: `${row.explanation} En el historial reciente alcanzo o supero el 90% de la carga estimada en ${row.stockoutRiskCount} ocasion(es).`,
      routeName: row.routeName,
      productName: row.productName,
    }));

  const surplusAlerts = routeLoads
    .filter((row) => row.averageReturned >= SURPLUS_THRESHOLD)
    .map((row): PlanningAlert => ({
      severity: 'info',
      title: 'Excedente recurrente',
      message: `${row.routeName} devuelve o recibe en cambios un promedio de ${row.averageReturned} piezas de ${row.productName}. Conviene revisar si la carga puede disminuir.`,
      routeName: row.routeName,
      productName: row.productName,
    }));

  const productionAlerts = production
    .filter((row) => row.requiredProduction > 0)
    .slice(0, 8)
    .map((row): PlanningAlert => ({
      severity: row.currentStock === 0 ? 'critical' : 'warning',
      title: 'Produccion necesaria',
      message: row.explanation,
      productName: row.productName,
    }));

  return [...stockoutAlerts, ...surplusAlerts, ...productionAlerts];
}

function buildRouteRecommendation(stockoutRiskCount: number, averageReturned: number, trend: PlanningTrend) {
  if (stockoutRiskCount > 0) return 'Incrementar carga sugerida por riesgo de desabasto.';
  if (trend === 'GROWING') return 'Incrementar carga por tendencia creciente.';
  if (trend === 'DECLINING') return 'Revisar disminucion gradual por tendencia a la baja.';
  if (averageReturned >= SURPLUS_THRESHOLD) return 'Revisar posible disminucion por excedente recurrente.';
  return 'Mantener carga segun promedio historico.';
}

function createPlanningAdjustmentContext(): PlanningAdjustmentContext {
  return {
    seasons: [],
    holidays: [],
    promotions: [],
    weather: null,
    specialEvents: [],
  };
}

function calculateWeightedSameWeekdayAverage(records: DemandRecord[], planningDate: Date) {
  const dailyTotals = buildDailyTotals(records);
  const sameWeekdayDays = [...dailyTotals.entries()]
    .filter(([dateKey]) => new Date(`${dateKey}T12:00:00`).getDay() === planningDate.getDay())
    .sort((left, right) => right[0].localeCompare(left[0]))
    .slice(0, WEIGHTED_WEEKS);

  if (sameWeekdayDays.length === 0) return 0;

  let weightedTotal = 0;
  let weightTotal = 0;
  sameWeekdayDays.forEach(([, quantity], index) => {
    const weight = WEEK_WEIGHTS[index] ?? 0;
    weightedTotal += quantity * weight;
    weightTotal += weight;
  });

  return weightTotal > 0 ? weightedTotal / weightTotal : 0;
}

function calculateDailyAverage(records: DemandRecord[]) {
  const dailyTotals = buildDailyTotals(records);
  const values = [...dailyTotals.values()];
  return values.length > 0 ? values.reduce((total, value) => total + value, 0) / values.length : 0;
}

function buildDailyTotals(records: DemandRecord[]) {
  const totals = new Map<string, number>();
  for (const record of records) {
    const dateKey = new Date(record.date).toISOString().slice(0, 10);
    totals.set(dateKey, Number(totals.get(dateKey) ?? 0) + record.quantity);
  }
  return totals;
}

function calculateTrend(weightedAverage: number, historicalAverage: number): { direction: PlanningTrend; percent: number } {
  if (historicalAverage <= 0 || weightedAverage <= 0) return { direction: 'STABLE', percent: 0 };

  const percent = round(((weightedAverage - historicalAverage) / historicalAverage) * 100);
  if (percent > TREND_THRESHOLD_PERCENT) return { direction: 'GROWING', percent };
  if (percent < -TREND_THRESHOLD_PERCENT) return { direction: 'DECLINING', percent };
  return { direction: 'STABLE', percent };
}

function getTrendLoadFactor(trend: PlanningTrend, trendPercent: number) {
  if (trend === 'GROWING') return 1 + Math.min(Math.abs(trendPercent), 25) / 100;
  if (trend === 'DECLINING') return 1 - Math.min(Math.abs(trendPercent), 15) / 100;
  return 1;
}

function countHistoricalWeeks(records: DemandRecord[]) {
  return new Set(records.map((record) => getYearWeekKey(record.date))).size;
}

function getConfidence(weeks: number): PlanningConfidence {
  if (weeks > 8) return 'ALTA';
  if (weeks >= 4) return 'MEDIA';
  return 'BAJA';
}

function buildStoreGrowthAdjustmentByRouteProduct(records: DemandRecord[], planningDate: Date) {
  const byRouteProductStore = groupBy(records, (record) => `${record.routeId}:${record.productId}:${record.storeId}`);
  const adjustments = new Map<string, number>();

  for (const [key, storeRecords] of byRouteProductStore.entries()) {
    const [routeId, productId] = key.split(':');
    const sameWeekdayRecords = storeRecords.filter((record) => new Date(record.date).getDay() === planningDate.getDay());
    const weightedAverage = calculateWeightedSameWeekdayAverage(sameWeekdayRecords, planningDate);
    const historicalAverage = calculateDailyAverage(sameWeekdayRecords);
    const trend = calculateTrend(weightedAverage, historicalAverage);
    if (trend.direction !== 'GROWING') continue;

    const routeProductKey = `${routeId}:${productId}`;
    const increment = Math.max(0, weightedAverage - historicalAverage);
    adjustments.set(routeProductKey, Number(adjustments.get(routeProductKey) ?? 0) + increment);
  }

  return adjustments;
}

function buildProductionExplanation(input: {
  productName: string;
  suggestedProduction: number;
  currentStock: number;
  requiredProduction: number;
  confidence: PlanningConfidence;
  confidenceWeeks: number;
  trendPercent: number;
  planningWeekday: number;
}) {
  return `${input.productName}: produce ${input.suggestedProduction} porque los ${weekdayName(input.planningWeekday)} historicos indican esa demanda ponderada. Existencia actual: ${input.currentStock}. Produccion necesaria: ${input.requiredProduction}. Confianza: ${input.confidence}, basada en ${input.confidenceWeeks} semana(s) con historial. Tendencia: ${formatTrendPercent(input.trendPercent)}.`;
}

function buildRouteLoadExplanation(input: {
  routeName: string;
  productName: string;
  suggestedLoad: number;
  weightedAverage: number;
  trendPercent: number;
  confidence: PlanningConfidence;
  stockoutRiskCount: number;
  averageReturned: number;
}) {
  const riskText = input.stockoutRiskCount > 0 ? ` Riesgo de desabasto detectado ${input.stockoutRiskCount} vez/veces.` : '';
  const surplusText = input.averageReturned >= SURPLUS_THRESHOLD ? ` Excedente promedio: ${round(input.averageReturned)}.` : '';
  return `${input.routeName} / ${input.productName}: cargar ${input.suggestedLoad} por promedio ponderado de ${round(input.weightedAverage)}, tendencia ${formatTrendPercent(input.trendPercent)} y confianza ${input.confidence}.${riskText}${surplusText}`;
}

function formatTrendPercent(value: number) {
  if (value > 0) return `+${value}%`;
  return `${value}%`;
}

function weekdayName(day: number) {
  return ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'][day] ?? 'dia';
}

function getYearWeekKey(date: string) {
  const current = new Date(date);
  const firstDay = new Date(current.getFullYear(), 0, 1);
  const diffDays = Math.floor((current.getTime() - firstDay.getTime()) / 86400000);
  return `${current.getFullYear()}-${Math.floor(diffDays / 7)}`;
}

function isReceivedChange(item: DataRow) {
  const direction = String(item.direction ?? item.movement_type ?? item.type ?? '').toLowerCase();
  return direction.includes('recib') || direction.includes('in') || direction.includes('entrada');
}

function averageMap(input: Map<string, number[]>) {
  const output = new Map<string, number>();
  for (const [key, values] of input.entries()) {
    const useful = values.filter((value) => Number.isFinite(value) && value > 0);
    output.set(key, useful.length > 0 ? useful.reduce((sum, value) => sum + value, 0) / useful.length : 0);
  }
  return output;
}

function groupBy<T>(items: T[], keyFactory: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyFactory(item);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return groups;
}

function uniqueDays(records: Array<{ date: string }>) {
  return [...new Set(records.map((record) => new Date(record.date).toISOString().slice(0, 10)))];
}

function getId(row: DataRow) {
  return String(row.id ?? row.remote_id ?? row.local_id ?? '');
}

function getName(row: DataRow, fallback: string) {
  return String(row.name ?? row.display_name ?? row.full_name ?? row.code ?? getId(row) ?? fallback);
}

function numberValue(value: unknown) {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
}

function sum<T extends Record<string, unknown>>(items: T[], key: keyof T) {
  return Math.round(items.reduce((total, item) => total + numberValue(item[key]), 0));
}

function round(value: number) {
  return Math.round(value * 100) / 100;
}

function asRows(value: unknown): DataRow[] {
  return Array.isArray(value) ? value.filter((row): row is DataRow => Boolean(row) && typeof row === 'object') : [];
}
