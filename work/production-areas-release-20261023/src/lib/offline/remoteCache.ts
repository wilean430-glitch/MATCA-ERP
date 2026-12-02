import { offlineDb } from '@/lib/offline/db';
import { nowIso } from '@/lib/offline/offlineTypes';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';

type Row = Record<string, unknown>;

export async function cacheRemoteRows(tableName: string, rows: Row[], merge?: (remote: Row, local: Row) => Row) {
  const identity = getSyncIdentity();
  const table = offlineDb.table(tableName);
  // The queue is also checked: some legacy writers left the cache marked synced.
  await offlineDb.transaction('rw', table, offlineDb.syncQueue, async () => {
    const pending = (await offlineDb.syncQueue.toArray()).filter(row => row.status !== 'synced');
    for (const row of rows) {
      if (!row.id) continue;
      const remoteId = String(row.id);
      if (tableName === 'products' && pending.some(item => item.entityName === 'warehouse_movement'
        && String(item.payload.product_id) === remoteId)) continue;
      const local = await table.get(remoteId) ?? await table.where('remote_id').equals(remoteId).first();
      const identities = new Set([remoteId, local?.local_id, local?.remote_id].filter(Boolean).map(String));
      if (local && local.sync_status !== 'synced') continue;
      if (local?.server_updated_at && row.updated_at && Date.parse(String(local.server_updated_at)) > Date.parse(String(row.updated_at))) continue;
      if (pending.some(item => identities.has(item.localId) || identities.has(String(item.payload.id ?? '')) || identities.has(String(item.payload.remote_id ?? '')))) continue;
      const now = nowIso();
      await table.put({
        ...local, ...row, ...(merge?.(row, local ?? {}) ?? {}),
        local_id: String(local?.local_id ?? remoteId), remote_id: remoteId,
        sync_status: 'synced', sync_error: null,
        server_updated_at: row.updated_at ?? null,
        created_offline_at: String(local?.created_offline_at ?? row.created_at ?? now),
        updated_offline_at: now,
      });
      assertSyncIdentity(identity);
    }
  });
}
