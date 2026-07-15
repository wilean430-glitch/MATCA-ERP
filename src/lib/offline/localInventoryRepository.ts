import { offlineDb } from '@/lib/offline/db';
import { createLocalId, nowIso } from '@/lib/offline/offlineTypes';
import { enqueueOfflineOperation } from '@/lib/offline/sync-engine';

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

export async function adjustLocalInventory(
  productId: string,
  sellerId: string,
  delta: number,
  context: { storeId?: string | null; visitId?: string | null; reason?: string | null; notes?: string | null } = {},
) {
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

  const now = nowIso();
  const quantity = Number(existing?.quantity ?? 0) + delta;
  const record = {
    ...(existing ?? {}),
    local_id: String(existing?.local_id ?? createLocalId('inventory')),
    product_id: productId,
    seller_id: sellerId,
    quantity,
    sync_status: 'synced' as const,
    created_offline_at: String(existing?.created_offline_at ?? now),
    updated_offline_at: now,
  };

  await offlineDb.inventory.put(record);
  const movementId = createLocalId('movement');
  await enqueueOfflineOperation({
    localId: movementId,
    entityName: 'inventory',
    tableName: 'movements',
    operation: 'upsert',
    payload: toRemotePayload({
      id: movementId,
      store_id: context.storeId ?? null,
      visit_id: context.visitId ?? null,
      seller_id: sellerId,
      product_id: productId,
      quantity: delta,
      reason: context.reason ?? null,
      notes: context.notes ?? null,
      created_at: now,
    }),
  });

  return record;
}

export async function getLocalInventoryForSeller(sellerId: string) {
  return offlineDb.inventory.where('seller_id').equals(sellerId).toArray();
}

export async function cacheProducts(products: Record<string, unknown>[]) {
  const now = nowIso();
  await offlineDb.products.bulkPut(
    products.map((product) => ({
      ...product,
      local_id: String(product.id),
      remote_id: String(product.id),
      sync_status: 'synced' as const,
      created_offline_at: now,
      updated_offline_at: now,
    })),
  );
}

export async function getCachedProducts() {
  return offlineDb.products.orderBy('name').toArray();
}
