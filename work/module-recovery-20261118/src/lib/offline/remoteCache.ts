import { offlineDb } from '@/lib/offline/db';
import { nowIso } from '@/lib/offline/offlineTypes';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { readProjectionPending, type ProjectionQueueScope } from '@/lib/offline/projectionQueueScope';

type Row = Record<string, unknown>;
export type RemoteCacheOptions = { preserveUnchanged?: boolean; projectionQueue?: ProjectionQueueScope };

// Compare stored JSON values without treating a changed nested value, array
// order, missing property or value type as equal. Non-JSON objects are written.
function sameValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
  } else if (Object.prototype.toString.call(left) !== '[object Object]'
    || Object.prototype.toString.call(right) !== '[object Object]') return false;
  const a = left as Row, b = right as Row;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length
    && keys.every(key => Object.prototype.hasOwnProperty.call(b, key) && sameValue(a[key], b[key]));
}

function unchanged(local: Row, next: Row) {
  if (typeof local.updated_offline_at !== 'string' || !Number.isFinite(Date.parse(local.updated_offline_at))) return false;
  const { updated_offline_at: _previousRead, ...previous } = local;
  const { updated_offline_at: _nextRead, ...incoming } = next;
  return sameValue(previous, incoming);
}

export async function cacheRemoteRows(tableName: string, rows: Row[], merge?: (remote: Row, local: Row) => Row,
  options: RemoteCacheOptions = {}) {
  const identity = getSyncIdentity();
  const table = offlineDb.table(tableName);
  // The queue is also checked: some legacy writers left the cache marked synced.
  await offlineDb.transaction('rw', table, offlineDb.syncQueue, async () => {
    // Retain this read for empty collections too: nested snapshot transactions
    // must not become idle and commit before the remaining projection finishes.
    const pending = await readProjectionPending(options.projectionQueue);
    const pendingIds = new Set(pending.flatMap(item => [item.localId, String(item.payload.id ?? ''), String(item.payload.remote_id ?? '')]));
    const pendingWarehouseProducts = new Set(pending.filter(item => item.entityName === 'warehouse_movement').map(item => String(item.payload.product_id)));
    for (const row of rows) {
      if (!row.id) continue;
      const remoteId = String(row.id);
      if (tableName === 'products' && pendingWarehouseProducts.has(remoteId)) continue;
      const local = await table.get(remoteId) ?? await table.where('remote_id').equals(remoteId).first();
      const identities = new Set([remoteId, local?.local_id, local?.remote_id].filter(Boolean).map(String));
      if (local && local.sync_status !== 'synced') continue;
      if (local?.server_updated_at && row.updated_at && Date.parse(String(local.server_updated_at)) > Date.parse(String(row.updated_at))) continue;
      if ([...identities].some(id => pendingIds.has(id))) continue;
      const now = nowIso();
      const next = {
        ...local, ...row, ...(merge?.(row, local ?? {}) ?? {}),
        local_id: String(local?.local_id ?? remoteId), remote_id: remoteId,
        sync_status: 'synced', sync_error: null,
        server_updated_at: row.updated_at ?? null,
        created_offline_at: String(local?.created_offline_at ?? row.created_at ?? now),
        updated_offline_at: now,
      };
      // Only the lease-protected, all-table snapshot projection opts in. Direct
      // readers keep advancing updated_offline_at as a concurrent-read barrier.
      if (!options.preserveUnchanged || !local || !unchanged(local, next)) await table.put(next);
      assertSyncIdentity(identity);
    }
  });
}
