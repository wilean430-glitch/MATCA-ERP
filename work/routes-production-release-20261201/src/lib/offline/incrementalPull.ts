import { requestSyncSnapshot } from '@/lib/offline/syncSnapshotRequest';
import { offlineDb, type SyncSourceRow } from '@/lib/offline/db';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { withSyncLease } from '@/lib/offline/syncLease';
import { projectSyncSnapshot } from '@/lib/offline/syncSnapshotProjection';
import { snapshotRowKey, snapshotScope, snapshotStateKey, syncSnapshotTables, type SnapshotOptions } from '@/lib/offline/syncSnapshotProtocol';

type Row = Record<string, unknown>;
type DeltaRow = { table: string; id: string; hash: string; row: Row };
type Delta = {
  protocol: 1; complete: true; scope: { userId: string; includeTeam: boolean; includePlanning: boolean };
  snapshotAt: string; totalRows: number; changes: DeltaRow[]; removed: Array<{ table: string; id: string }>;
};
const tables = new Set<string>(syncSnapshotTables);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hash = /^[0-9a-f]{32}$/;
const MAX_ROWS = 50000;
const MAX_BYTES = 20 * 1024 * 1024;
const object = (value: unknown): value is Row => !!value && typeof value === 'object' && !Array.isArray(value);

function invalid(): never {
  throw new Error('El servidor no confirmo una descarga completa y valida. La copia local y los pendientes se conservaron.');
}
function validateDelta(value: unknown, userId: string, options: SnapshotOptions, known: SyncSourceRow[]): Delta {
  if (!object(value) || value.protocol !== 1 || value.complete !== true || !object(value.scope)
    || value.scope.userId !== userId || value.scope.includeTeam !== !!options.includeTeam
    || value.scope.includePlanning !== !!options.includePlanning
    || typeof value.snapshotAt !== 'string' || !Number.isFinite(Date.parse(value.snapshotAt))
    || !Number.isSafeInteger(value.totalRows) || Number(value.totalRows) < 0 || Number(value.totalRows) > MAX_ROWS
    || !Array.isArray(value.changes) || !Array.isArray(value.removed)
    || value.changes.length + value.removed.length > MAX_ROWS * 2
    || new TextEncoder().encode(JSON.stringify(value)).byteLength > MAX_BYTES) invalid();
  const keys = new Set<string>();
  const existing = new Set(known.map(row => JSON.stringify([row.table, row.recordId])));
  for (const entry of value.changes) {
    if (!object(entry) || typeof entry.table !== 'string' || !tables.has(entry.table)
      || typeof entry.id !== 'string' || !uuid.test(entry.id) || typeof entry.hash !== 'string' || !hash.test(entry.hash)
      || !object(entry.row) || entry.row.id !== entry.id) invalid();
    const key = JSON.stringify([entry.table, entry.id]);
    if (keys.has(key)) invalid();
    keys.add(key); existing.add(key);
  }
  for (const entry of value.removed) {
    if (!object(entry) || typeof entry.table !== 'string' || !tables.has(entry.table)
      || typeof entry.id !== 'string' || !uuid.test(entry.id)) invalid();
    const key = JSON.stringify([entry.table, entry.id]);
    if (keys.has(key) || !existing.has(key)) invalid();
    keys.add(key); existing.delete(key);
  }
  if (existing.size !== value.totalRows) invalid();
  return value as Delta;
}

export async function pullSharedSnapshot(userId: string, options: SnapshotOptions = {}) {
  const identity = getSyncIdentity();
  assertSyncIdentity(identity);
  if (!userId || identity.userId !== userId) throw new Error('La cuenta cambio antes de descargar. No se modificaron los datos locales.');
  if (!navigator.onLine) throw new Error('Sin conexion. La copia local sigue disponible.');
  const scope = snapshotScope(options);
  const result = await withSyncLease(async owns => {
    const started = Date.now();
    const check = () => {
      assertSyncIdentity(identity);
      if (!owns()) throw new Error('Cambio el bloqueo de sincronizacion. La descarga no se confirmo.');
    };
    check();
    const known = (await offlineDb.syncSourceRows.where('[userId+scope]').equals([userId, scope]).toArray()).filter(row => row.available);
    const stateKey = snapshotStateKey(userId, scope);
    const revision = (await offlineDb.syncPullState.get(stateKey))?.revision ?? 0;
    if (known.length > MAX_ROWS) invalid();
    const { data, error } = await requestSyncSnapshot(
      known.map(row => ({ table: row.table, id: row.recordId, hash: row.hash })), options,
    );
    if (error) throw error;
    check();
    const delta = validateDelta(data, userId, options, known);
    await offlineDb.transaction('rw', offlineDb.tables, async () => {
      check();
      if (((await offlineDb.syncPullState.get(stateKey))?.revision ?? 0) !== revision) {
        throw new Error('Otra descarga ya confirmo una version mas reciente. No se reemplazo la copia local.');
      }
      for (const entry of delta.changes) await offlineDb.syncSourceRows.put({
        key: snapshotRowKey(userId, scope, entry.table, entry.id), userId, scope,
        table: entry.table, recordId: entry.id, hash: entry.hash, row: entry.row, available: true,
      });
      for (const entry of delta.removed) {
        await offlineDb.syncSourceRows.update(snapshotRowKey(userId, scope, entry.table, entry.id), { available: false });
      }
      const source = (await offlineDb.syncSourceRows.where('[userId+scope]').equals([userId, scope]).toArray()).filter(row => row.available);
      if (source.length !== delta.totalRows) invalid();
      const snapshot: Record<string, Row[]> = Object.fromEntries(syncSnapshotTables.map(table => [table, []]));
      for (const entry of source) snapshot[entry.table].push(entry.row);
      await projectSyncSnapshot(snapshot, { userId, scope, readStartedAt: started });
      check();
      await offlineDb.syncPullState.put({ key: stateKey, userId, scope, protocol: 1, revision: revision + 1,
        snapshotAt: delta.snapshotAt, lastSuccessAt: new Date().toISOString() });
    });
    check();
    return { warnings: [] as string[], changed: delta.changes.length, removed: delta.removed.length,
      totalRows: delta.totalRows, snapshotAt: delta.snapshotAt };
  }, null);
  if (!result) throw Object.assign(new Error('Otro proceso esta sincronizando. Los datos siguen guardados; vuelve a intentar en un momento.'), { code: 'SYNC_BUSY' });
  return result;
}
