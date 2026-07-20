import { offlineDb } from '@/lib/offline/db';
import { createLocalId, nowIso } from '@/lib/offline/offlineTypes';
import { enqueueOfflineOperation } from '@/lib/offline/sync-engine';
import { applySaleConfirmationToInventory, getCachedProducts } from '@/lib/offline/localInventoryRepository';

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

function normalizeSaleStatus(status: unknown) {
  return status === 'capturado' || !status ? 'capturada' : status;
}

export async function saveLocalSale(payload: Record<string, unknown>) {
  const localId = String(payload.id ?? payload.local_id ?? createLocalId('sale'));
  const now = nowIso();
  const existing = await offlineDb.sales.get(localId);
  const syncPayload = toRemotePayload({
    ...(existing ?? {}),
    ...payload,
    id: localId,
    status: normalizeSaleStatus(payload.status ?? existing?.status),
    sale_type: payload.sale_type ?? existing?.sale_type ?? 'contado',
    sold_at: payload.sold_at ?? existing?.sold_at ?? now,
  });
  const record = {
    ...(existing ?? {}),
    ...payload,
    id: localId,
    status: normalizeSaleStatus(payload.status ?? existing?.status),
    sale_type: payload.sale_type ?? existing?.sale_type ?? 'contado',
    sold_at: payload.sold_at ?? existing?.sold_at ?? now,
    local_id: localId,
    remote_id: existing?.remote_id ?? null,
    sync_status: 'pending' as const,
    created_offline_at: String(payload.created_at ?? now),
    updated_offline_at: now,
  };

  await offlineDb.sales.put(record);
  await enqueueOfflineOperation({
    localId,
    entityName: 'sale',
    tableName: 'sales',
    operation: existing?.remote_id ? 'update' : 'upsert',
    payload: syncPayload,
  });

  return record;
}

export async function saveLocalSaleItem(payload: Record<string, unknown>) {
  const localId = String(payload.id ?? payload.local_id ?? createLocalId('sale_item'));
  const now = nowIso();
  const existing = await offlineDb.saleItems.get(localId);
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

  await offlineDb.saleItems.put(record);
  await enqueueOfflineOperation({
    localId,
    entityName: 'sale_item',
    tableName: 'sale_items',
    operation: existing?.remote_id ? 'update' : 'upsert',
    payload: syncPayload,
  });

  return record;
}

export async function getCachedSales(storeId: string) {
  return offlineDb.sales.where('store_id').equals(storeId).toArray();
}

export async function getCachedSaleItems() {
  return offlineDb.saleItems.toArray();
}

export async function saveLocalPayment(payload: Record<string, unknown>) {
  const localId = String(payload.id ?? payload.local_id ?? createLocalId('payment'));
  const now = nowIso();
  const existing = await offlineDb.payments.get(localId);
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

  await offlineDb.payments.put(record);
  await enqueueOfflineOperation({
    localId,
    entityName: 'payment',
    tableName: 'payments',
    operation: existing?.remote_id ? 'update' : 'upsert',
    payload: syncPayload,
  });

  return record;
}

export async function getCachedPayments(storeId: string) {
  return offlineDb.payments.where('store_id').equals(storeId).toArray();
}

export async function applySaleToInventoryIfNeeded(saleId: string, actor: string) {
  const sale = await offlineDb.sales.get(saleId);
  if (!sale) {
    throw new Error('No existe la venta local para aplicar inventario.');
  }

  if (sale.inventory_applied_at || sale.inventoryAppliedAt) {
    return {
      sale,
      applied: false,
      movementIds: Array.isArray(sale.inventory_movement_ids) ? sale.inventory_movement_ids : [],
    };
  }

  const saleItems = await offlineDb.saleItems.where('sale_id').equals(saleId).toArray();
  const cachedProducts = await getCachedProducts();
  const productById = new Map<string, Record<string, unknown>>();
  for (const product of cachedProducts) {
    const productId = String(product.id ?? product.local_id ?? product.remote_id ?? '');
    if (!productId) continue;
    productById.set(productId, product as Record<string, unknown>);
  }

  const normalizedItems = new Map<string, { quantity: number; productName: string; productSku: string; unit?: string }>();
  for (const item of saleItems) {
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

  const inventoryResult = await applySaleConfirmationToInventory({
    saleId,
    saleNumber: String(sale.sale_number ?? sale.id ?? saleId),
    actor: actor.trim() || String(sale.seller_id ?? 'Sistema'),
    sellerId: sale.seller_id ? String(sale.seller_id) : null,
    storeId: sale.store_id ? String(sale.store_id) : null,
    visitId: sale.visit_id ? String(sale.visit_id) : null,
    items: [...normalizedItems.entries()].map(([productId, item]) => ({
      productId,
      quantity: Number(item.quantity),
      productName: item.productName,
      productSku: item.productSku,
      unit: item.unit,
    })),
  });

  const updatedSale = await saveLocalSale({
    id: saleId,
    inventory_applied_at: inventoryResult.appliedAt,
    inventory_movement_ids: inventoryResult.movementIds,
  });

  return {
    sale: updatedSale,
    applied: true,
    movementIds: inventoryResult.movementIds,
  };
}
