import { offlineDb } from '@/lib/offline/db';
import { cacheProducts } from '@/lib/offline/localInventoryRepository';
import { createRouteLoad } from '@/lib/offline/localRouteLoadRepository';
import { getRouteAssignmentOfflineFirst } from '@/domain/routes/routeExecution';
import { cacheRouteAssignment } from '@/lib/offline/localRouteRepository';
import { createLocalId, nowIso } from '@/lib/offline/offlineTypes';
import { supabase } from '@/lib/supabase/client';

const OPERATIONAL_QUEUE_ENTITIES = new Set([
  'visit',
  'route_execution',
  'sale',
  'sale_item',
  'payment',
  'change',
  'change_item',
  'route_load',
  'route_load_item',
  'route_closure',
  'route_closure_item',
  'route_reception',
  'route_reception_item',
  'inventory',
]);

export type SellerTestFlowResetResult = {
  routeExecutions: number;
  visits: number;
  sales: number;
  saleItems: number;
  payments: number;
  changes: number;
  changeItems: number;
  routeLoads: number;
  routeLoadItems: number;
  routeClosures: number;
  routeClosureItems: number;
  routeReceptions: number;
  routeReceptionItems: number;
  inventoryItems: number;
  syncQueueItems: number;
};

export async function resetSellerTestFlow(sellerId: string): Promise<SellerTestFlowResetResult> {
  if (!import.meta.env.DEV) {
    throw new Error('Reiniciar flujo de pruebas solo esta disponible en modo desarrollo.');
  }

  const result = await offlineDb.transaction(
    'rw',
    [
      offlineDb.routeExecutions,
      offlineDb.visits,
      offlineDb.sales,
      offlineDb.saleItems,
      offlineDb.payments,
      offlineDb.changes,
      offlineDb.changeItems,
      offlineDb.inventory,
      offlineDb.routeLoads,
      offlineDb.routeLoadItems,
      offlineDb.routeClosures,
      offlineDb.routeClosureItems,
      offlineDb.routeReceptions,
      offlineDb.routeReceptionItems,
      offlineDb.syncQueue,
    ],
    async () => {
      const [
        routeExecutions,
        visits,
        sales,
        payments,
        changes,
        routeLoads,
        routeClosures,
        inventoryItems,
      ] = await Promise.all([
        offlineDb.routeExecutions.where('seller_id').equals(sellerId).toArray(),
        offlineDb.visits.where('seller_id').equals(sellerId).toArray(),
        offlineDb.sales.where('seller_id').equals(sellerId).toArray(),
        offlineDb.payments.where('seller_id').equals(sellerId).toArray(),
        offlineDb.changes.where('seller_id').equals(sellerId).toArray(),
        offlineDb.routeLoads.where('seller_id').equals(sellerId).toArray(),
        offlineDb.routeClosures.where('seller_id').equals(sellerId).toArray(),
        offlineDb.inventory.where('seller_id').equals(sellerId).toArray(),
      ]);

      const saleIds = toIdSet(sales);
      const changeIds = toIdSet(changes);
      const routeLoadIds = toIdSet(routeLoads);
      const routeClosureIds = toIdSet(routeClosures);

      const [saleItems, changeItems, routeLoadItems, routeClosureItems, routeReceptions] = await Promise.all([
        getRowsByIndexedParent(offlineDb.saleItems, 'sale_id', saleIds),
        getRowsByIndexedParent(offlineDb.changeItems, 'change_id', changeIds),
        getRowsByIndexedParent(offlineDb.routeLoadItems, 'seller_load_id', routeLoadIds),
        getRowsByIndexedParent(offlineDb.routeClosureItems, 'route_closure_id', routeClosureIds),
        getRowsByIndexedParent(offlineDb.routeReceptions, 'route_closure_id', routeClosureIds),
      ]);
      const routeReceptionIds = toIdSet(routeReceptions);
      const routeReceptionItems = await getRowsByIndexedParent(offlineDb.routeReceptionItems, 'route_reception_id', routeReceptionIds);

      const deletedLocalIds = new Set<string>([
        ...toIds(routeExecutions),
        ...toIds(visits),
        ...toIds(sales),
        ...toIds(saleItems),
        ...toIds(payments),
        ...toIds(changes),
        ...toIds(changeItems),
        ...toIds(routeLoads),
        ...toIds(routeLoadItems),
        ...toIds(routeClosures),
        ...toIds(routeClosureItems),
        ...toIds(routeReceptions),
        ...toIds(routeReceptionItems),
        ...toIds(inventoryItems),
      ]);

      const queueRows = await offlineDb.syncQueue.toArray();
      const queueIds = queueRows
        .filter((record) => isSellerOperationalQueueRecord(record, sellerId, deletedLocalIds, saleIds, changeIds, routeLoadIds, routeClosureIds, routeReceptionIds))
        .map((record) => record.id)
        .filter((id): id is number => typeof id === 'number');

      await Promise.all([
        bulkDeleteRows(offlineDb.routeExecutions, routeExecutions),
        bulkDeleteRows(offlineDb.visits, visits),
        bulkDeleteRows(offlineDb.sales, sales),
        bulkDeleteRows(offlineDb.saleItems, saleItems),
        bulkDeleteRows(offlineDb.payments, payments),
        bulkDeleteRows(offlineDb.changes, changes),
        bulkDeleteRows(offlineDb.changeItems, changeItems),
        bulkDeleteRows(offlineDb.routeLoads, routeLoads),
        bulkDeleteRows(offlineDb.routeLoadItems, routeLoadItems),
        bulkDeleteRows(offlineDb.routeClosures, routeClosures),
        bulkDeleteRows(offlineDb.routeClosureItems, routeClosureItems),
        bulkDeleteRows(offlineDb.routeReceptions, routeReceptions),
        bulkDeleteRows(offlineDb.routeReceptionItems, routeReceptionItems),
        bulkDeleteRows(offlineDb.inventory, inventoryItems),
        queueIds.length ? offlineDb.syncQueue.bulkDelete(queueIds) : Promise.resolve(),
      ]);

      return {
        routeExecutions: routeExecutions.length,
        visits: visits.length,
        sales: sales.length,
        saleItems: saleItems.length,
        payments: payments.length,
        changes: changes.length,
        changeItems: changeItems.length,
        routeLoads: routeLoads.length,
        routeLoadItems: routeLoadItems.length,
        routeClosures: routeClosures.length,
        routeClosureItems: routeClosureItems.length,
        routeReceptions: routeReceptions.length,
        routeReceptionItems: routeReceptionItems.length,
        inventoryItems: inventoryItems.length,
        syncQueueItems: queueIds.length,
      };
    },
  );

  clearSellerTestFlowSnapshots(sellerId);
  return result;
}

function clearSellerTestFlowSnapshots(sellerId: string) {
  if (typeof window === 'undefined') return;

  const visitPrefix = `matca:visit-flow:${sellerId}:`;
  const inventoryPrefix = 'matca:paid-visit-inventory:';
  for (const storage of [window.localStorage, window.sessionStorage]) {
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter(
      (key): key is string => Boolean(key),
    );
    for (const key of keys) {
      if (key.startsWith(visitPrefix) || key.startsWith(inventoryPrefix)) storage.removeItem(key);
    }
  }
}

export async function createFallbackTestLoadForSeller(sellerId: string, operatorId?: string | null) {
  if (!import.meta.env.DEV) return false;

  const assignment = await getRouteAssignmentOfflineFirst(sellerId, operatorId ?? null).catch(() => null);
  if (!assignment) return false;
  const routeOperatorId = assignment.routes?.owner_operator_id ?? operatorId ?? null;

  const { data, error } = await supabase.from('products').select('*').order('name').limit(50);
  if (error) return false;

  const products = ((data ?? []) as Record<string, unknown>[]).filter(isDevSellableProduct);
  if (products.length === 0) return false;

  await cacheProducts(data as Record<string, unknown>[]);
  await createRouteLoad({
    sellerId,
    actor: 'Modo de pruebas',
    operatorId: routeOperatorId,
    routePlanId: assignment.route_id,
    loadPlanId: null,
    items: products.slice(0, 3).map((product) => ({
      productId: String(product.id),
      quantity: Math.max(1, Math.min(5, Math.floor(Number(product.current_stock ?? 3)) || 3)),
    })),
  });

  return true;
}

export async function createFictitiousTestLoadForSeller(sellerId: string, operatorId?: string | null) {
  if (!import.meta.env.DEV) return false;

  const assignment = await getRouteAssignmentOfflineFirst(sellerId, operatorId ?? null).catch(() => null);
  if (!assignment) return false;
  const routeOperatorId = assignment.routes?.owner_operator_id ?? operatorId ?? null;

  const { data, error } = await supabase.from('products').select('*').order('name').limit(50);
  if (error) return false;

  const products = ((data ?? []) as Record<string, unknown>[]).filter(isDevSellableProduct);
  if (products.length === 0) return false;

  await cacheProducts(data as Record<string, unknown>[]);
  const now = nowIso();
  const existingLoads = await offlineDb.routeLoads.where('seller_id').equals(sellerId).toArray();
  const existingLoadIds = toIds(existingLoads);
  const existingItems = existingLoadIds.length
    ? await getRowsByIndexedParent(offlineDb.routeLoadItems, 'seller_load_id', new Set(existingLoadIds))
    : [];
  const fakeLoadId = createLocalId('route_load');

  await offlineDb.transaction('rw', [offlineDb.routeLoads, offlineDb.routeLoadItems, offlineDb.routeAssignments, offlineDb.syncQueue], async () => {
    await bulkDeleteRows(offlineDb.routeLoads, existingLoads);
    await bulkDeleteRows(offlineDb.routeLoadItems, existingItems);
    await deleteQueueByLocalIds(new Set([...existingLoadIds, ...toIds(existingItems)]));

    await offlineDb.routeLoads.put({
      id: fakeLoadId,
      local_id: fakeLoadId,
      remote_id: null,
      seller_id: sellerId,
      operator_id: routeOperatorId,
      route_plan_id: assignment.route_id,
      load_plan_id: null,
      load_number: 'Carga de prueba',
      status: 'pending',
      is_test_load: true,
      test_mode: true,
      skip_warehouse_validation: true,
      sync_status: 'synced',
      created_at: now,
      updated_at: now,
      created_offline_at: now,
      updated_offline_at: now,
    });

    for (const product of products.slice(0, 3)) {
      const itemId = createLocalId('route_load_item');
      const quantity = Math.max(1, Math.min(5, Math.floor(Number(product.current_stock ?? 3)) || 3));
      await offlineDb.routeLoadItems.put({
        id: itemId,
        local_id: itemId,
        remote_id: null,
        seller_load_id: fakeLoadId,
        product_id: String(product.id),
        owner_operator_id: String(product.owner_operator_id ?? routeOperatorId ?? '') || null,
        custodian_operator_id: routeOperatorId,
        product_name: String(product.name ?? 'Producto de prueba'),
        quantity,
        planned_quantity: quantity,
        loaded_quantity: quantity,
        is_test_load: true,
        test_mode: true,
        sync_status: 'synced',
        created_at: now,
        updated_at: now,
        created_offline_at: now,
        updated_offline_at: now,
      });
    }

    await cacheRouteAssignment({ ...assignment, seller_load_id: fakeLoadId });
  });

  return true;
}

async function getRowsByIndexedParent<T extends Record<string, unknown>>(
  table: { where: (field: string) => { anyOf: (values: string[]) => { toArray: () => Promise<T[]> } } },
  field: string,
  parentIds: Set<string>,
) {
  const ids = [...parentIds];
  if (ids.length === 0) return [];
  return table.where(field).anyOf(ids).toArray();
}

async function bulkDeleteRows(
  table: { bulkDelete: (keys: string[]) => Promise<unknown> },
  rows: Record<string, unknown>[],
) {
  const ids = toIds(rows);
  if (ids.length === 0) return;
  await table.bulkDelete(ids);
}

async function deleteQueueByLocalIds(localIds: Set<string>) {
  if (localIds.size === 0) return;

  const rows = await offlineDb.syncQueue.toArray();
  const queueIds = rows
    .filter((record) => localIds.has(String(record.localId ?? '')))
    .map((record) => record.id)
    .filter((id): id is number => typeof id === 'number');
  if (queueIds.length > 0) await offlineDb.syncQueue.bulkDelete(queueIds);
}

function isSellerOperationalQueueRecord(
  record: Record<string, unknown>,
  sellerId: string,
  deletedLocalIds: Set<string>,
  saleIds: Set<string>,
  changeIds: Set<string>,
  routeLoadIds: Set<string>,
  routeClosureIds: Set<string>,
  routeReceptionIds: Set<string>,
) {
  if (!OPERATIONAL_QUEUE_ENTITIES.has(String(record.entityName ?? ''))) return false;
  if (deletedLocalIds.has(String(record.localId ?? ''))) return true;

  const payload = (record.payload && typeof record.payload === 'object' ? record.payload : {}) as Record<string, unknown>;
  if (String(payload.seller_id ?? payload.sellerId ?? '') === sellerId) return true;
  if (saleIds.has(String(payload.sale_id ?? ''))) return true;
  if (changeIds.has(String(payload.change_id ?? ''))) return true;
  if (routeLoadIds.has(String(payload.seller_load_id ?? payload.route_load_id ?? ''))) return true;
  if (routeClosureIds.has(String(payload.route_closure_id ?? ''))) return true;
  if (routeReceptionIds.has(String(payload.route_reception_id ?? ''))) return true;

  return false;
}

function toIdSet(rows: Record<string, unknown>[]) {
  return new Set(toIds(rows));
}

function toIds(rows: Record<string, unknown>[]) {
  return rows
    .map((row) => row.local_id ?? row.id)
    .filter((value): value is string => typeof value === 'string' && value.length > 0);
}

function isDevSellableProduct(product: Record<string, unknown>) {
  if (!product.id) return false;
  if (product.is_active === false || product.active === false) return false;
  if (product.is_raw_material === true || product.raw_material === true) return false;

  const type = String(product.item_type ?? product.product_type ?? product.type ?? '').toUpperCase();
  if (type.includes('MATERIA_PRIMA') || type.includes('RAW_MATERIAL') || type.includes('INSUMO')) return false;

  return true;
}
