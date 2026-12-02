import { offlineDb } from '@/lib/offline/db';
import { createLocalId, nowIso } from '@/lib/offline/offlineTypes';
import { enqueueOfflineOperation } from '@/lib/offline/sync-engine';
import { applyChangeReceptionToInventory, getCachedProducts } from '@/lib/offline/localInventoryRepository';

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

export async function saveLocalChange(payload: Record<string, unknown>) {
  return offlineDb.transaction('rw', offlineDb.changes, offlineDb.syncQueue, async () => {
  const localId = String(payload.id ?? payload.local_id ?? createLocalId('change'));
  const now = nowIso();
  const existing = await offlineDb.changes.get(localId);
  const syncPayload = toRemotePayload({ ...(existing ?? {}), ...payload, id: localId });
  const record = {
    ...(existing ?? {}),
    ...payload,
    id: localId,
    local_id: localId,
    remote_id: existing?.remote_id ?? null,
    sync_status: 'pending' as const,
    created_offline_at: String(payload.created_at ?? now),
    updated_offline_at: now,
  };

  await offlineDb.changes.put(record);
  await enqueueOfflineOperation({
    localId,
    entityName: 'change',
    tableName: 'change_headers',
    operation: existing?.remote_id ? 'update' : 'upsert',
    payload: syncPayload,
  });

  return record;
  });
}

export async function saveLocalChangeItem(payload: Record<string, unknown>) {
  return offlineDb.transaction('rw', offlineDb.changeItems, offlineDb.syncQueue, async () => {
  const localId = String(payload.id ?? payload.local_id ?? createLocalId('change_item'));
  const now = nowIso();
  const existing = await offlineDb.changeItems.get(localId);
  const syncPayload = toRemotePayload({ ...(existing ?? {}), ...payload, id: localId });
  const record = {
    ...(existing ?? {}),
    ...payload,
    id: localId,
    local_id: localId,
    remote_id: existing?.remote_id ?? null,
    sync_status: 'pending' as const,
    created_offline_at: String(payload.created_at ?? now),
    updated_offline_at: now,
  };

  await offlineDb.changeItems.put(record);
  await enqueueOfflineOperation({
    localId,
    entityName: 'change_item',
    tableName: 'change_items',
    operation: existing?.remote_id ? 'update' : 'upsert',
    payload: syncPayload,
  });

  return record;
  });
}

export async function getCachedChanges(storeId: string) {
  return (await offlineDb.changes.where('store_id').equals(storeId).toArray()).filter(row => !row.sync_unavailable_at);
}

export async function getCachedChangeItems() {
  return (await offlineDb.changeItems.toArray()).filter(row => !row.sync_unavailable_at);
}

export async function saveLocalChangeWithItems(input: { change: Record<string, unknown>; items: Record<string, unknown>[] }) {
  return offlineDb.transaction('rw', offlineDb.changes, offlineDb.changeItems, offlineDb.syncQueue, async () => {
    const change = await saveLocalChange(input.change);
    const items = [];
    for (const item of input.items) items.push(await saveLocalChangeItem({ ...item, change_id: change.id }));
    return { change, items };
  });
}

export async function applyChangeToInventoryIfNeeded(changeId: string, actor: string) {
  return offlineDb.transaction('rw', [offlineDb.changes, offlineDb.changeItems, offlineDb.products, offlineDb.inventory, offlineDb.inventoryApplications, offlineDb.warehouseMovements, offlineDb.syncQueue], async () => {
  const change = await offlineDb.changes.get(changeId);
  if (!change) {
    throw new Error('No existe el cambio local para aplicar inventario.');
  }

  if (change.inventory_applied_at || change.inventoryAppliedAt) {
    return {
      change,
      applied: false,
      movementIds: Array.isArray(change.inventory_movement_ids) ? change.inventory_movement_ids : [],
    };
  }

  const changeItems = await offlineDb.changeItems.where('change_id').equals(changeId).toArray();
  const cachedProducts = await getCachedProducts();
  const productById = new Map<string, Record<string, unknown>>();
  for (const product of cachedProducts) {
    const productId = String(product.id ?? product.local_id ?? product.remote_id ?? '');
    if (!productId) continue;
    productById.set(productId, product as Record<string, unknown>);
  }

  const normalizedItems = new Map<string, { quantity: number; productName: string; productSku: string; unit?: string }>();
  for (const item of changeItems) {
    if (String(item.direction ?? '') !== 'received') {
      continue;
    }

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

    const current = normalizedItems.get(productId);
    normalizedItems.set(productId, {
      quantity: Number(current?.quantity ?? 0) + Number(item.quantity ?? 0),
      productName: String(product?.name ?? current?.productName ?? 'Producto'),
      productSku: String(product?.sku ?? current?.productSku ?? '-'),
      unit: String(product?.unit ?? current?.unit ?? ''),
    });
  }

  const inventoryResult = await applyChangeReceptionToInventory({
    changeId,
    actor: actor.trim() || String(change.seller_id ?? 'Sistema'),
    sellerId: change.seller_id ? String(change.seller_id) : null,
    storeId: change.store_id ? String(change.store_id) : null,
    visitId: change.visit_id ? String(change.visit_id) : null,
    items: [...normalizedItems.entries()].map(([productId, item]) => ({
      productId,
      quantity: Number(item.quantity),
      productName: item.productName,
      productSku: item.productSku,
      unit: item.unit,
    })),
  });

  const updatedChange = await saveLocalChange({
    id: changeId,
    inventory_applied_at: inventoryResult.appliedAt,
    inventory_movement_ids: inventoryResult.movementIds,
  });

  return {
    change: updatedChange,
    applied: true,
    movementIds: inventoryResult.movementIds,
  };
  });
}
