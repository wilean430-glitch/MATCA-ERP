import Dexie, { type Transaction } from 'dexie';
import { offlineDb } from '@/lib/offline/db';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import type { SyncQueueRecord } from '@/lib/offline/offlineTypes';

declare const queueScopeBrand: unique symbol;
export type ProjectionQueueScope = { readonly [queueScopeBrand]: true };
type Captured = { root: Transaction; identity: ReturnType<typeof getSyncIdentity>; pending: readonly SyncQueueRecord[]; total: number; changed: boolean };
const scopes = new WeakMap<ProjectionQueueScope, Captured>();
function rootOf(transaction: Transaction) { while (transaction.parent) transaction = transaction.parent; return transaction; }
function invalid(): never { throw Object.assign(new Error('La cola cambió durante el guardado. Se conservaron los datos pendientes; vuelve a sincronizar.'), { code: 'SYNC_PROJECTION_QUEUE_CHANGED' }); }

export async function withProjectionQueue<T>(run: (scope: ProjectionQueueScope | undefined, pending: readonly SyncQueueRecord[]) => Promise<T>): Promise<T> {
  const transaction = Dexie.currentTransaction;
  if (!transaction || transaction.mode !== 'readwrite' || transaction.db !== offlineDb || !transaction.storeNames.includes('syncQueue')) invalid();
  const identity = getSyncIdentity(), root = rootOf(transaction);
  const rows = await offlineDb.syncQueue.toArray();
  assertSyncIdentity(identity);
  // With no historical payloads to clone, retain the original fresh-read path.
  if (!rows.length) return run(undefined, Object.freeze([]));
  const scope = {} as ProjectionQueueScope;
  const captured: Captured = { root, identity, pending: Object.freeze(rows.filter(row => row.status !== 'synced')), total: rows.length, changed: false };
  scopes.set(scope, captured);
  const changed = (tx: Transaction) => { if (rootOf(tx) === root) captured.changed = true; };
  const creating = (_key: unknown, _row: SyncQueueRecord, tx: Transaction) => { changed(tx); };
  const updating = (_changes: object, _key: unknown, _row: SyncQueueRecord, tx: Transaction) => { changed(tx); };
  const deleting = (_key: unknown, _row: SyncQueueRecord, tx: Transaction) => { changed(tx); };
  offlineDb.syncQueue.hook('creating', creating);
  offlineDb.syncQueue.hook('updating', updating);
  offlineDb.syncQueue.hook('deleting', deleting);
  try {
    const result = await run(scope, captured.pending);
    assertSyncIdentity(identity);
    if (captured.changed) invalid();
    return result;
  } finally {
    scopes.delete(scope);
    offlineDb.syncQueue.hook('creating').unsubscribe(creating);
    offlineDb.syncQueue.hook('updating').unsubscribe(updating);
    offlineDb.syncQueue.hook('deleting').unsubscribe(deleting);
  }
}

export function readProjectionPending(scope?: ProjectionQueueScope): Promise<readonly SyncQueueRecord[]> {
  if (!scope) return offlineDb.syncQueue.toArray().then(rows => rows.filter(row => row.status !== 'synced'));
  const captured = scopes.get(scope), transaction = Dexie.currentTransaction;
  if (!captured || !transaction || !transaction.active || transaction.mode !== 'readwrite' || rootOf(transaction) !== captured.root || captured.changed) invalid();
  assertSyncIdentity(captured.identity);
  // Keep an actual IndexedDB request even when there are no pending rows. This
  // preserves nested transaction liveness without cloning all outbox payloads.
  // Keep Dexie's promise/transaction zone rather than introducing a native
  // async wrapper between a nested transaction's request and its continuation.
  return offlineDb.syncQueue.count().then(total => {
    if (total !== captured.total || captured.changed) invalid();
    assertSyncIdentity(captured.identity);
    return captured.pending;
  });
}
