import { offlineDb } from '@/lib/offline/db';
import { createLocalId, nowIso } from '@/lib/offline/offlineTypes';
import { enqueueOfflineOperation } from '@/lib/offline/sync-engine';

export async function saveLocalRouteClosure(payload: Record<string, unknown>) {
  const localId = String(payload.id ?? payload.local_id ?? createLocalId('route_closure'));
  const now = nowIso();
  const existing = await offlineDb.routeClosures.get(localId);
  const syncPayload = { ...(existing ?? {}), ...payload, id: localId };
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

  await offlineDb.routeClosures.put(record);
  await enqueueOfflineOperation({
    localId,
    entityName: 'route_closure',
    tableName: 'route_closures',
    operation: existing ? 'update' : 'insert',
    payload: syncPayload,
  });

  return record;
}

export async function saveLocalRouteClosureItem(payload: Record<string, unknown>) {
  const localId = String(payload.id ?? payload.local_id ?? createLocalId('route_closure_item'));
  const now = nowIso();
  const existing = await offlineDb.routeClosureItems.get(localId);
  const syncPayload = { ...(existing ?? {}), ...payload, id: localId };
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

  await offlineDb.routeClosureItems.put(record);
  await enqueueOfflineOperation({
    localId,
    entityName: 'route_closure_item',
    tableName: 'route_closure_items',
    operation: existing ? 'update' : 'insert',
    payload: syncPayload,
  });

  return record;
}
