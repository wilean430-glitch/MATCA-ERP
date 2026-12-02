import { offlineDb } from '@/lib/offline/db';
import { confirmCurrentDataEpoch, isCurrentDataEpochConfirmed } from '@/lib/offline/dataEpoch';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';

export async function initializeEmptyDeviceEpoch() {
  if (isCurrentDataEpochConfirmed()) return;
  const identity = getSyncIdentity();
  if (!identity.userId) return;
  const empty = await offlineDb.transaction('r',offlineDb.tables,async () => {
    for (const table of offlineDb.tables) {
      if (['authProfiles','syncMetadata','syncSourceRows','syncPullState'].includes(table.name)) continue;
      if (await table.count()) return false;
    }
    return true;
  });
  assertSyncIdentity(identity);
  for (let i = 0; i < window.localStorage.length; i++) {
    const key = window.localStorage.key(i) ?? '';
    if (key.startsWith('matca:visit-flow:') || ['matca-production-orders','matca-purchase-orders','matca-recipes'].includes(key)) return;
  }
  // An upgrade with existing data is never treated as a new installation.
  if (empty) confirmCurrentDataEpoch();
}

export async function assertLocalResetSafe() {
  for (const table of offlineDb.tables) {
    if (['authProfiles','syncMetadata','syncSourceRows','syncPullState'].includes(table.name)) continue;
    for (const row of await table.toArray()) {
      if (table.name === 'syncQueue' && row.status !== 'synced'
        || row.sync_status && row.sync_status !== 'synced'
        || table.name === 'liquidationDrafts'
        || table.name === 'recoverySnapshots') throw new Error('Hay movimientos o capturas locales protegidos. No se permite borrarlos; conserva un respaldo desde Sync.');
    }
  }
}
