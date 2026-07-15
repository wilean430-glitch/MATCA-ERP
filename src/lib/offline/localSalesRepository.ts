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
