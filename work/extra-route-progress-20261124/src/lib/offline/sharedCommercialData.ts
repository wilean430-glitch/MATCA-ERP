import { supabase } from '@/lib/supabase/client';
import { offlineDb } from '@/lib/offline/db';
import { cacheRemoteProspects } from '@/lib/offline/localProspectRepository';
import { getSaleDocumentEvidence, saleDocumentSignature } from '@/lib/offline/saleDocumentEvidence';
import { cacheRemoteRows, type RemoteCacheOptions } from '@/lib/offline/remoteCache';
import { readRemotePages } from '@/lib/offline/readRemotePages';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { readProjectionPending } from '@/lib/offline/projectionQueueScope';

type ActivityTable = 'sales' | 'saleItems' | 'payments' | 'visits' | 'sellerJourneys' | 'routeExecutions'
  | 'routeClosures' | 'routeClosureItems' | 'routeReceptions' | 'routeReceptionItems' | 'routeLoads' | 'routeLoadItems';

export async function cacheRemoteActivityRows(tableName: ActivityTable, rows: Record<string, unknown>[], options: RemoteCacheOptions = {}) {
  const identity = getSyncIdentity();
  const table = offlineDb.table(tableName);
  await offlineDb.transaction('rw', table, offlineDb.syncQueue, async () => {
  await cacheRemoteRows(tableName, rows, (row, existing) => tableName === 'sales' ? {
    ...getSaleDocumentEvidence(existing), ...getSaleDocumentEvidence(row),
    document_evidence_synced_signature: saleDocumentSignature(row),
  } : tableName === 'routeClosureItems' ? { quantity: row.quantity ?? row.expected_quantity } : {}, options);
  if (tableName !== 'routeExecutions') {
    assertSyncIdentity(identity);
    return;
  }
  const pending = await readProjectionPending(options.projectionQueue);
  for (const row of rows) {
    if (!row.id) continue;
    const remoteId = String(row.id);
    const existing = await table.get(remoteId)
      ?? (await table.where('remote_id').equals(remoteId).first());
    // Downloading shared data must never replace a phone's unsent changes.
    if (existing && existing.sync_status !== 'synced') continue;
    if (tableName === 'routeExecutions' && row.status === 'completed') {
      const copies = await table.where('seller_id').equals(String(row.seller_id)).toArray();
      for (const copy of copies) {
        if (copy.local_id === existing?.local_id || copy.route_id !== row.route_id || copy.sync_status !== 'synced') continue;
        if (pending.some(item => item.localId === copy.local_id || item.payload.id === copy.id || item.payload.remote_id === copy.remote_id && copy.remote_id)) continue;
        const time = new Date(String(copy.started_at ?? '')).getTime();
        if (!Number.isFinite(time)) continue;
        if (time < new Date(String(row.started_at)).getTime() || time > new Date(String(row.completed_at)).getTime()) continue;
        await table.update(copy.local_id, { status: 'completed', completed_at: row.completed_at, remote_id: remoteId });
      }
    }
  }
  assertSyncIdentity(identity);
  });
}

async function readAllRows(tableName: string, field: string, ids: string[]) {
  const rows: Record<string, unknown>[] = [];
  const identity = getSyncIdentity();
  for (let offset = 0; offset < ids.length; offset += 100) {
    assertSyncIdentity(identity);
    rows.push(...await readRemotePages((from, to) => supabase.from(tableName).select('*').in(field, ids.slice(offset, offset + 100)).order('id').range(from, to)));
  }
  assertSyncIdentity(identity);
  return rows;
}

const activityRefreshes = new Map<string, Promise<void>>();

// Field screens join the app's upload/download cycle instead of downloading
// the same historical tables separately. Legacy explicit readers remain fresh.
export async function refreshSellerActivityInBackground(sellerIds: string[],
  scope: { includeTeam?: boolean; includePlanning?: boolean } = {}) {
  const ids = [...new Set(sellerIds.filter(Boolean))];
  if (!navigator.onLine || !ids.length) return;
  const identity = getSyncIdentity();
  if (!identity.userId) throw new Error('Inicia sesion para actualizar la actividad.');
  const { runSyncCycle } = await import('@/lib/offline/syncCoordinator');
  assertSyncIdentity(identity);
  const result = await runSyncCycle(identity.userId, {
    automatic: true, includeTeam: !!scope.includeTeam || ids.some(id => id !== identity.userId),
    includePlanning: !!scope.includePlanning,
  });
  assertSyncIdentity(identity);
  if (result.download?.error) throw Object.assign(new Error(result.download.error), { code: result.download.errorCode });
}

export async function refreshSharedSellerActivity(sellerIds: string[]) {
  const identity = getSyncIdentity();
  const ids = [...new Set(sellerIds.filter(Boolean))].sort();
  const key = JSON.stringify([identity.userId, identity.generation, ids]);
  const pending = activityRefreshes.get(key);
  if (pending) return pending;
  const task = downloadSharedSellerActivity(ids);
  activityRefreshes.set(key, task);
  try { await task; } finally { if (activityRefreshes.get(key) === task) activityRefreshes.delete(key); }
}

async function downloadSharedSellerActivity(sellerIds: string[]) {
  const ids = [...new Set(sellerIds.filter(Boolean))];
  if (!navigator.onLine || ids.length === 0) return;
  const identity = getSyncIdentity();
  const read = async (table: string, field: string, values = ids) => {
    assertSyncIdentity(identity);
    const rows = await readAllRows(table, field, values);
    assertSyncIdentity(identity);
    return rows;
  };
  const [sales, closures, loads] = await Promise.all([
    read('sales', 'seller_id'), read('route_closures', 'seller_id'), read('seller_loads', 'seller_id'),
  ]);
  const saleIds = sales.map((sale) => String(sale.id));
  const closureIds = closures.map(closure => String(closure.id));
  const [receptions, saleItems, payments, visits, journeys, executions, closureItems, loadItems, prospects] = await Promise.all([
    read('route_receptions', 'route_closure_id', closureIds), read('sale_items', 'sale_id', saleIds),
    read('payments', 'seller_id'), read('visits', 'seller_id'), read('seller_journeys', 'seller_id'),
    read('route_executions', 'seller_id'), read('route_closure_items', 'route_closure_id', closureIds),
    read('seller_load_items', 'seller_load_id', loads.map(load => String(load.id))), read('prospects', 'prospectist_user_id'),
  ]);
  const snapshot: Array<[ActivityTable, Record<string, unknown>[]]> = [
    ['sales', sales],
    ['saleItems', saleItems],
    ['payments', payments],
    ['visits', visits],
    ['sellerJourneys', journeys],
    ['routeExecutions', executions],
    ['routeClosures', closures],
    ['routeClosureItems', closureItems],
    ['routeReceptions', receptions],
    ['routeReceptionItems', await read('route_reception_items', 'route_reception_id', receptions.map(reception => String(reception.id)))],
    ['routeLoads', loads],
    ['routeLoadItems', loadItems],
  ];
  // A failed child download must not publish headers without their line items.
  await offlineDb.transaction('rw', [...snapshot.map(([name]) => offlineDb.table(name)), offlineDb.prospects, offlineDb.syncQueue], async () => {
    assertSyncIdentity(identity);
    for (const [table, rows] of snapshot) await cacheRemoteActivityRows(table, rows);
    await cacheRemoteProspects(prospects);
    assertSyncIdentity(identity);
  });
}

export async function refreshAccessibleSellerActivity() {
  if (!navigator.onLine) return;
  const identity = getSyncIdentity();
  if (!identity.userId) throw new Error('Inicia sesion para actualizar la actividad.');
  // Liquidation must read a complete, atomic snapshot, including changes and raw movements.
  // Keep the import deferred: snapshot projection also reuses this module's cache writer.
  const { refreshSharedData } = await import('@/lib/offline/sharedRefresh');
  const result = await refreshSharedData(identity.userId, true, true);
  assertSyncIdentity(identity);
  if (result.error) throw new Error(result.error);
}
