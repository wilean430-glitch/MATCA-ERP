import { offlineDb } from '@/lib/offline/db';
import { createUuidV4 } from '@/lib/offline/offlineTypes';

const KEY = 'outbox';
const LEASE_MS = 90000;

export async function withSyncLease<T>(run: (ownsLease: () => boolean) => Promise<T>, unavailable: T): Promise<T> {
  const owner = createUuidV4();
  const acquired = await offlineDb.transaction('rw', offlineDb.syncMetadata, async () => {
    const current = await offlineDb.syncMetadata.get(KEY);
    if (current && current.expiresAt > Date.now()) return false;
    await offlineDb.syncMetadata.put({ key: KEY, owner, expiresAt: Date.now() + LEASE_MS });
    return true;
  });
  if (!acquired) return unavailable;
  let held = true;
  let expiresAt = Date.now() + LEASE_MS;
  const timer = setInterval(() => {
    void offlineDb.transaction('rw', offlineDb.syncMetadata, async () => {
      const current = await offlineDb.syncMetadata.get(KEY);
      if (current?.owner !== owner || current.expiresAt <= Date.now()) { held = false; return; }
      expiresAt = Date.now() + LEASE_MS;
      await offlineDb.syncMetadata.put({ key: KEY, owner, expiresAt });
    }).catch(() => { held = false; });
  }, LEASE_MS / 3);
  try {
    return await run(() => held && Date.now() < expiresAt);
  } finally {
    held = false;
    clearInterval(timer);
    await offlineDb.transaction('rw', offlineDb.syncMetadata, async () => {
      if ((await offlineDb.syncMetadata.get(KEY))?.owner === owner) await offlineDb.syncMetadata.delete(KEY);
    });
  }
}
