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

export async function saveLocalChange(payload: Record<string, unknown>) {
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
}

export async function saveLocalChangeItem(payload: Record<string, unknown>) {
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
}

export async function getCachedChanges(storeId: string) {
  return offlineDb.changes.where('store_id').equals(storeId).toArray();
}

export async function getCachedChangeItems() {
  return offlineDb.changeItems.toArray();
}
