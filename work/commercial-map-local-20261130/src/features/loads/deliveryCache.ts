import { offlineDb } from '@/lib/offline/db';
import { cacheRemoteRows } from '@/lib/offline/remoteCache';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import type { Delivery } from './deliveryApi';

export async function cacheDeliveryRows(deliveries: Delivery[]) {
  const identity = getSyncIdentity();
  await offlineDb.transaction('rw', [offlineDb.routeLoads, offlineDb.routeLoadItems, offlineDb.syncQueue], async () => {
    const reviewed = deliveries.filter(d => d.delivery_review);
    await cacheRemoteRows('routeLoads', reviewed.map(({ items: _items, ...header }) => header), () => ({ sync_unavailable_at: null }));
    await cacheRemoteRows('routeLoadItems', reviewed.flatMap(d => d.items.map(item => ({
      ...item, seller_load_id: d.id, quantity: item.expected_quantity, product_name: item.name,
    }))), () => ({ sync_unavailable_at: null }));
    const pending = (await offlineDb.syncQueue.toArray()).filter(row => !['synced', 'superseded'].includes(row.status));
    const pendingIds = new Set(pending.flatMap(row => [row.localId, String(row.payload.id ?? ''), String(row.payload.remote_id ?? '')]));
    for (const delivery of reviewed) {
      const accepted = new Set(delivery.items.map(item => item.id));
      const items = await offlineDb.routeLoadItems.where('seller_load_id').equals(delivery.id).toArray();
      for (const item of items) {
        if (!accepted.has(String(item.remote_id ?? item.id ?? item.local_id)) && item.sync_status === 'synced'
          && ![item.local_id, String(item.id ?? ''), String(item.remote_id ?? '')].some(id => pendingIds.has(id))) {
          await offlineDb.routeLoadItems.update(item.local_id, { sync_unavailable_at: new Date().toISOString() });
        }
      }
    }
    assertSyncIdentity(identity);
  });
}
