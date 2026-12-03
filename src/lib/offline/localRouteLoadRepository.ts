import { offlineDb } from '@/lib/offline/db';
import { createLocalId, nowIso } from '@/lib/offline/offlineTypes';
import { enqueueOfflineOperation } from '@/lib/offline/sync-engine';
import { applyRouteLoadToSellerInventory, getCachedProducts } from '@/lib/offline/localInventoryRepository';

function toRemotePayload(payload: Record<string, unknown>) {
  const {
    local_id,
    remote_id,
    sync_status,
    sync_error,
    created_offline_at,
    updated_offline_at,
    ...remotePayload
  } = payload;

  return remotePayload;
}

export async function saveLocalRouteLoad(payload: Record<string, unknown>) {
  return offlineDb.transaction('rw', offlineDb.routeLoads, offlineDb.syncQueue, async () => {
  const localId = String(payload.id ?? payload.local_id ?? createLocalId('route_load'));
  const now = nowIso();
  const existing = await offlineDb.routeLoads.get(localId);
  const syncPayload = toRemotePayload({ ...(existing ?? {}), ...payload, id: localId });
  const record = {
    ...(existing ?? {}),
    ...payload,
    id: localId,
    local_id: localId,
    remote_id: existing?.remote_id ?? null,
    sync_status: 'pending' as const,
    created_offline_at: String(existing?.created_offline_at ?? payload.created_at ?? now),
    updated_offline_at: now,
  };

  await offlineDb.routeLoads.put(record);
  await enqueueOfflineOperation({
    localId,
    entityName: 'route_load',
    tableName: 'seller_loads',
    operation: existing?.remote_id ? 'update' : 'upsert',
    payload: syncPayload,
  });

  return record;
  });
}

export async function saveLocalRouteLoadItem(payload: Record<string, unknown>) {
  return offlineDb.transaction('rw', offlineDb.routeLoadItems, offlineDb.syncQueue, async () => {
  const localId = String(payload.id ?? payload.local_id ?? createLocalId('route_load_item'));
  const now = nowIso();
  const existing = await offlineDb.routeLoadItems.get(localId);
  const syncPayload = toRemotePayload({ ...(existing ?? {}), ...payload, id: localId });
  const record = {
    ...(existing ?? {}),
    ...payload,
    id: localId,
    local_id: localId,
    remote_id: existing?.remote_id ?? null,
    sync_status: 'pending' as const,
    created_offline_at: String(existing?.created_offline_at ?? payload.created_at ?? now),
    updated_offline_at: now,
  };

  await offlineDb.routeLoadItems.put(record);
  await enqueueOfflineOperation({
    localId,
    entityName: 'route_load_item',
    tableName: 'seller_load_items',
    operation: existing?.remote_id ? 'update' : 'upsert',
    payload: syncPayload,
  });

  return record;
  });
}

export async function getCachedRouteLoadsBySeller(sellerId: string, operatorId?: string | null) {
  const loads = await offlineDb.routeLoads.where('seller_id').equals(sellerId).toArray();
  return loads
    .filter(row => !row.sync_unavailable_at)
    .filter((load) => !operatorId || !load.operator_id || String(load.operator_id) === operatorId)
    .sort((left, right) => getRouteLoadTimestamp(right) - getRouteLoadTimestamp(left));
}

function getRouteLoadTimestamp(record: Record<string, unknown>) {
  const value = record.updated_offline_at ?? record.updated_at ?? record.received_at ?? record.loaded_at ?? record.created_offline_at ?? record.created_at;
  if (!value) return 0;

  const time = new Date(String(value)).getTime();
  return Number.isFinite(time) ? time : 0;
}

export async function receiveRouteLoad(routeLoadId: string, actor: string) {
  const routeLoad = await offlineDb.routeLoads.get(routeLoadId);
  if (!routeLoad) {
    throw new Error('No existe la carga de ruta local.');
  }

  if (routeLoad.delivery_review) {
    throw new Error('Esta entrega requiere revisión. Abre Inventario y confirma las cantidades allí. No se ha movido mercancía local.');
  }

  if (routeLoad.inventory_applied_at || routeLoad.inventoryAppliedAt) {
    return {
      routeLoad,
      applied: false,
      movementIds: Array.isArray(routeLoad.inventory_movement_ids) ? routeLoad.inventory_movement_ids : [],
    };
  }

  const sellerId = String(routeLoad.seller_id ?? '');
  if (!sellerId) {
    throw new Error('La carga no tiene vendedor asociado.');
  }

  const routeLoadItems = await offlineDb.routeLoadItems.where('seller_load_id').equals(routeLoadId).toArray();
  const cachedProducts = await getCachedProducts();
  const productById = new Map<string, Record<string, unknown>>();
  for (const product of cachedProducts) {
    const productId = String(product.id ?? product.local_id ?? product.remote_id ?? '');
    if (!productId) continue;
    productById.set(productId, product as Record<string, unknown>);
  }

  const normalizedItems = new Map<string, { quantity: number; productName: string; productSku: string; unit?: string }>();
  for (const item of routeLoadItems) {
    const productId = String(item.product_id ?? '');
    if (!productId) continue;

    const product =
      productById.get(productId) ??
      cachedProducts.find((entry) => String(entry.local_id ?? entry.remote_id ?? entry.id) === productId) ??
      null;

    const isRawMaterial = product
      ? product.is_raw_material === true || String(product.item_type ?? '') === 'MATERIA_PRIMA'
      : false;
    if (isRawMaterial) {
      continue;
    }

    const requestedQuantity = Number(item.quantity ?? item.planned_quantity ?? item.loaded_quantity ?? 0);
    if (!Number.isFinite(requestedQuantity) || requestedQuantity <= 0) {
      continue;
    }

    const current = normalizedItems.get(productId);
    normalizedItems.set(productId, {
      quantity: Number(current?.quantity ?? 0) + requestedQuantity,
      productName: String(product?.name ?? current?.productName ?? 'Producto'),
      productSku: String(product?.sku ?? current?.productSku ?? '-'),
      unit: String(product?.unit ?? current?.unit ?? ''),
    });
  }

  if (isFictitiousDevLoad(routeLoad)) {
    const now = nowIso();
    return offlineDb.transaction('rw', [
      offlineDb.inventory,
      offlineDb.routeLoads,
    ], async () => {
      for (const [productId, item] of normalizedItems.entries()) {
        const existing =
          (await offlineDb.inventory
            .where('[product_id+seller_id]')
            .equals([productId, sellerId])
            .first()
            .catch(() => null)) ??
          (await offlineDb.inventory
            .where('product_id')
            .equals(productId)
            .toArray()
            .then((rows) => rows.find((row) => row.seller_id === sellerId) ?? null));

        await offlineDb.inventory.put({
          ...(existing ?? {}),
          local_id: String(existing?.local_id ?? createLocalId('inventory')),
          product_id: productId,
          seller_id: sellerId,
          quantity: Number(existing?.quantity ?? 0) + Number(item.quantity),
          is_test_inventory: true,
          test_mode: true,
          sync_status: 'synced',
          created_offline_at: String(existing?.created_offline_at ?? now),
          updated_offline_at: now,
        });
      }

      const updatedRouteLoad = {
        ...routeLoad,
        inventory_applied_at: now,
        inventory_movement_ids: [],
        status: 'received',
        loaded_at: now,
        received_at: now,
        updated_at: now,
        updated_offline_at: now,
        sync_status: 'synced' as const,
      };
      await offlineDb.routeLoads.put(updatedRouteLoad);

      return {
        routeLoad: updatedRouteLoad,
        applied: true,
        movementIds: [],
      };
    });
  }

  const inventoryResult: { routeLoad: Record<string, unknown>; applied: boolean; movementIds: string[] } = await offlineDb.transaction('rw', [
    offlineDb.products,
    offlineDb.inventory,
    offlineDb.routeLoads,
    offlineDb.routeLoadItems,
    offlineDb.syncQueue,
    offlineDb.inventoryApplications,
    offlineDb.warehouseMovements,
  ], async () => {
    const currentLoad = await offlineDb.routeLoads.get(routeLoadId);
    if (currentLoad?.inventory_applied_at) return {
      routeLoad: currentLoad, applied: false,
      movementIds: Array.isArray(currentLoad.inventory_movement_ids) ? currentLoad.inventory_movement_ids as string[] : [],
    };
    const result = await applyRouteLoadToSellerInventory({
      routeLoadId,
      routeLoadNumber: String(routeLoad.load_number ?? routeLoad.id ?? routeLoadId),
      actor: actor.trim() || 'Sistema',
      sellerId,
      items: [...normalizedItems.entries()].map(([productId, item]) => ({
        productId,
        quantity: Number(item.quantity),
        productName: item.productName,
        productSku: item.productSku,
        unit: item.unit,
      })),
    });

    const updatedRouteLoad = await saveLocalRouteLoad({
      id: routeLoadId,
      inventory_applied_at: result.appliedAt,
      inventory_movement_ids: result.movementIds,
      status: 'received',
      loaded_at: result.appliedAt,
      received_at: result.appliedAt,
      updated_at: result.appliedAt,
    });

    for (const item of routeLoadItems) {
      const quantity = Number(item.quantity ?? item.expected_quantity ?? item.loaded_quantity ?? 0);
      await saveLocalRouteLoadItem({
        id: item.id ?? item.local_id,
        received_quantity: quantity,
        current_quantity: quantity,
        updated_at: result.appliedAt,
      });
    }

    return {
      routeLoad: updatedRouteLoad,
      applied: true,
      movementIds: result.movementIds,
    };
  });

  return inventoryResult;
}

function isFictitiousDevLoad(routeLoad: Record<string, unknown>) {
  return import.meta.env.DEV && (routeLoad.is_test_load === true || routeLoad.test_mode === true || routeLoad.skip_warehouse_validation === true);
}

export async function createRouteLoad(input: {
  sellerId: string;
  actor: string;
  operatorId?: string | null;
  routePlanId?: string | null;
  loadPlanId?: string | null;
  items: Array<{ productId: string; quantity: number; ownerOperatorId?: string | null; custodianOperatorId?: string | null }>;
}) {
  const now = nowIso();
  const cachedProducts = await getCachedProducts().catch(() => []);
  const productById = new Map(
    cachedProducts
      .map((product) => [String(product.id ?? product.local_id ?? product.remote_id ?? ''), product as Record<string, unknown>] as const)
      .filter(([productId]) => Boolean(productId)),
  );
  const routeLoad = await offlineDb.transaction('rw', [offlineDb.routeLoads, offlineDb.routeLoadItems, offlineDb.syncQueue], async () => {
    const createdRouteLoad = await saveLocalRouteLoad({
      seller_id: input.sellerId,
      operator_id: input.operatorId ?? null,
      route_plan_id: input.routePlanId ?? null,
      load_plan_id: input.loadPlanId ?? null,
      load_number: `CRG-${now.slice(0, 10)}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      status: 'pending',
      created_at: now,
      updated_at: now,
    });

    for (const item of input.items) {
      if (!Number.isFinite(item.quantity) || item.quantity <= 0) continue;
      const product = productById.get(item.productId);
      const inferredOwnerOperatorId = String(product?.owner_operator_id ?? input.operatorId ?? '');
      const ownerOperatorId = item.ownerOperatorId ?? (inferredOwnerOperatorId || null);
      const custodianOperatorId = item.custodianOperatorId ?? input.operatorId ?? null;

      await saveLocalRouteLoadItem({
        seller_load_id: createdRouteLoad.id,
        product_id: item.productId,
        owner_operator_id: ownerOperatorId,
        custodian_operator_id: custodianOperatorId,
        quantity: Number(item.quantity),
        planned_quantity: Number(item.quantity),
        loaded_quantity: Number(item.quantity),
        created_at: now,
        updated_at: now,
      });
    }

    return createdRouteLoad;
  });

  return {
    routeLoad,
    applied: false,
    movementIds: [],
  };
}

export async function createRouteLoadAndApplyInventory(input: {
  sellerId: string;
  actor: string;
  operatorId?: string | null;
  routePlanId?: string | null;
  loadPlanId?: string | null;
  items: Array<{ productId: string; quantity: number; ownerOperatorId?: string | null; custodianOperatorId?: string | null }>;
}) {
  const result = await createRouteLoad(input);
  return receiveRouteLoad(String(result.routeLoad.id), input.actor);
}

export async function createFictitiousRouteLoadAndApplyInventory(input: {
  sellerId: string;
  actor: string;
  productId: string;
  quantity: number;
  operatorId?: string | null;
}) {
  if (!import.meta.env.DEV) {
    throw new Error('Las cargas ficticias solo estan disponibles en desarrollo.');
  }

  const quantity = Math.max(1, Math.floor(Number(input.quantity) || 0));
  const now = nowIso();
  const routeLoadId = createLocalId('route_load_test');
  const routeLoadItemId = createLocalId('route_load_item_test');

  await offlineDb.transaction('rw', [offlineDb.routeLoads, offlineDb.routeLoadItems], async () => {
    await offlineDb.routeLoads.put({
      id: routeLoadId,
      local_id: routeLoadId,
      remote_id: null,
      seller_id: input.sellerId,
      operator_id: input.operatorId ?? null,
      load_number: `PRUEBA-${now.slice(0, 10)}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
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
    await offlineDb.routeLoadItems.put({
      id: routeLoadItemId,
      local_id: routeLoadItemId,
      remote_id: null,
      seller_load_id: routeLoadId,
      product_id: input.productId,
      owner_operator_id: input.operatorId ?? null,
      custodian_operator_id: input.operatorId ?? null,
      quantity,
      planned_quantity: quantity,
      loaded_quantity: quantity,
      test_mode: true,
      sync_status: 'synced',
      created_at: now,
      updated_at: now,
      created_offline_at: now,
      updated_offline_at: now,
    });
  });

  return receiveRouteLoad(routeLoadId, input.actor);
}

export async function applyRouteLoadInventoryIfNeeded(routeLoadId: string, actor: string) {
  return receiveRouteLoad(routeLoadId, actor);
}

export async function getCachedRouteLoadItems(routeLoadId: string) {
  return (await offlineDb.routeLoadItems.where('seller_load_id').equals(routeLoadId).toArray()).filter(row => !row.sync_unavailable_at);
}
