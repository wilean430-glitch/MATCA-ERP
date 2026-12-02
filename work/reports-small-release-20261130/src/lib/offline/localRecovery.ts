import { offlineDb } from '@/lib/offline/db';
import { entityLocalTables, getSyncRecordOwner } from '@/lib/offline/sync-engine';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { withSyncLease } from '@/lib/offline/syncLease';
import { syncEntities } from '@/lib/offline/syncProcessor';
import { MATCA_DATA_EPOCH } from '@/config/dataEpoch';
import { parseDenueRecoverySnapshot } from '@/lib/offline/denueRecoverySnapshot';
import type { SyncQueueRecord } from '@/lib/offline/offlineTypes';

type Row = Record<string, unknown>;
export type RecoveryBackup = {
  format: 'matca-recovery'; formatVersion: 1; version: string; exportedAt: string;
  userId: string; databaseVersion: number; dataEpoch: string;
  records: SyncQueueRecord[]; liquidationDrafts: Row[]; tables: Record<string, Row[]>;
  checksum: string;
};
const excluded = new Set(['authProfiles', 'syncMetadata', 'syncQueue', 'syncSourceRows', 'syncPullState']);
const legacyDocuments = ['matca-production-orders','matca-purchase-orders','matca-recipes'];
const owners = ['seller_id', 'prospectist_user_id', 'supervisor_id', 'assigned_user_id', 'actor_user_id', 'created_by', 'user_id'];
const naturalKeys: Record<string, string[][]> = {
  inventory: [['product_id','seller_id']],
  operatorInventoryStock: [['product_id','owner_operator_id','custodian_operator_id']],
  sales: [['visit_id'],['idempotency_key']], saleItems: [['sale_id','product_id']],
  payments: [['idempotency_key']],
  routeClosures: [['journey_id'],['route_execution_id']],
  routeReceptions: [['route_closure_id']], routeReceptionItems: [['route_reception_id','product_id']],
  routeLoads: [['load_plan_id','seller_id']], routeLoadItems: [['seller_load_id','product_id']],
};
// Only business parent relationships expand the snapshot; shared routes never pull other sellers.
const parents: Array<[string, string, string]> = [
  ['saleItems','sale_id','sales'], ['sales','visit_id','visits'], ['payments','visit_id','visits'],
  ['changeItems','change_id','changes'], ['changes','visit_id','visits'],
  ['routeLoadItems','seller_load_id','routeLoads'], ['routeClosures','journey_id','sellerJourneys'],
  ['routeClosures','route_execution_id','routeExecutions'], ['routeClosures','seller_load_id','routeLoads'],
  ['routeClosureItems','route_closure_id','routeClosures'], ['routeReceptions','route_closure_id','routeClosures'],
  ['routeReceptionItems','route_reception_id','routeReceptions'], ['prospectFollowups','prospect_id','prospects'],
  ['visits','prospect_id','prospects'], ['smartProductionOrderItems','production_order_id','smartProductionOrders'],
  ['routeLoadProposals','production_order_id','smartProductionOrders'], ['routeLoadProposalItems','proposal_id','routeLoadProposals'],
  ['settlementItems','settlement_id','settlements'],
];
function aliases(row: Row) { return [row.local_id, row.remote_id, row.id].filter(Boolean).map(String); }
function rowKey(table: string, row: Row) { return String(row[table === 'inventoryApplications' || table === 'liquidationDrafts' || table === 'recoverySnapshots' ? 'key' : 'local_id'] ?? ''); }
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().filter(key => (value as Row)[key] !== undefined)
    .map(key => JSON.stringify(key) + ':' + canonical((value as Row)[key])).join(',') + '}';
  return JSON.stringify(value) ?? 'null';
}
async function checksum(value: unknown) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical(value)));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2,'0')).join('');
}
function identity() {
  const current = getSyncIdentity();
  if (!current.userId) throw new Error('Inicia sesion antes de respaldar o recuperar datos.');
  return current;
}
export async function createRecoveryBackup(version: string): Promise<RecoveryBackup> {
  const current = identity(), userId = current.userId!;
  const snapshot = await offlineDb.transaction('r', offlineDb.tables, async () => {
    const all: Record<string, Row[]> = {};
    for (const table of offlineDb.tables) if (!excluded.has(table.name)) all[table.name] = await table.toArray();
    const records: SyncQueueRecord[] = [];
    for (const record of await offlineDb.syncQueue.toArray()) {
      const owner = await getSyncRecordOwner(record);
      if (owner === userId || !owner) records.push({ ...record, actorUserId: record.actorUserId ?? owner });
    }
    const selected = new Map<string, Set<Row>>(Object.keys(all).map(name => [name, new Set<Row>()]));
    for (const [table, rows] of Object.entries(all)) for (const row of rows) {
      if (owners.some(field => row[field] === userId) || (table === 'liquidationDrafts' || table === 'recoverySnapshots') && row.userId === userId) selected.get(table)!.add(row);
    }
    for (const record of records) {
      const table = entityLocalTables[record.entityName];
      for (const row of all[table] ?? []) if (aliases(row).includes(record.localId)) selected.get(table)!.add(row);
    }
    let changed = true;
    while (changed) {
      changed = false;
      for (const [child, field, parent] of parents) for (const row of all[child] ?? []) {
        const matching = (all[parent] ?? []).filter(candidate => aliases(candidate).includes(String(row[field] ?? '')));
        for (const candidate of matching) {
          if (selected.get(child)!.has(row) || selected.get(parent)!.has(candidate)) {
            if (!selected.get(child)!.has(row)) { selected.get(child)!.add(row); changed = true; }
            if (!selected.get(parent)!.has(candidate)) { selected.get(parent)!.add(candidate); changed = true; }
          }
        }
      }
    }
    const businessRows = [...selected.values()].flatMap(rows => [...rows]);
    const ids = new Set(businessRows.flatMap(aliases));
    const productIds = new Set(businessRows.map(row => String(row.product_id ?? '')).filter(Boolean));
    const storeIds = new Set(businessRows.map(row => String(row.store_id ?? '')).filter(Boolean));
    const routeIds = new Set(businessRows.map(row => String(row.route_id ?? '')).filter(Boolean));
    const operatorIds = new Set((all.userOperatorMemberships ?? []).filter(row => row.user_id === userId && row.active !== false).map(row => String(row.operator_id)));
    for (const [table, rows] of Object.entries(all)) for (const row of rows) {
      if (table === 'products' && (aliases(row).some(id => productIds.has(id)) || operatorIds.has(String(row.owner_operator_id)))
        || table === 'stores' && aliases(row).some(id => storeIds.has(id))
        || table === 'routeStops' && routeIds.has(String(row.route_id))
        || table === 'operators' && aliases(row).some(id => operatorIds.has(id))
        || table === 'operatorProducts' && operatorIds.has(String(row.operator_id))
        || table === 'operatorInventoryStock' && (operatorIds.has(String(row.owner_operator_id)) || operatorIds.has(String(row.custodian_operator_id)))
        || table === 'commercialAgreements' && (operatorIds.has(String(row.owner_operator_id)) || operatorIds.has(String(row.seller_operator_id)))
        || table === 'inventoryApplications' && [...ids].some(id => String(row.key).startsWith('production:' + id + ':')
          || ['sale:','change:','route-load:','purchase:'].some(prefix => row.key === prefix + id))) selected.get(table)!.add(row);
    }
    for (const row of selected.get('routeStops') ?? []) storeIds.add(String(row.store_id ?? ''));
    for (const row of selected.get('operatorProducts') ?? []) productIds.add(String(row.product_id ?? ''));
    for (const row of all.stores ?? []) if (aliases(row).some(id => storeIds.has(id))) selected.get('stores')!.add(row);
    for (const row of all.products ?? []) if (aliases(row).some(id => productIds.has(id))) selected.get('products')!.add(row);
    const tables = Object.fromEntries([...selected].map(([name, rows]) => [name, [...rows]]));
    for (const entity of syncEntities) for (const row of tables[entity.localTable] ?? []) {
      if (row.sync_status === 'synced' || !row.sync_status) continue;
      const localId = String(row.local_id ?? row.id ?? '');
      if (!localId || records.some(record => record.entityName === entity.entityName && record.localId === localId && record.status !== 'synced')) continue;
      const now = new Date().toISOString();
      const intent: SyncQueueRecord = { localId, entityName: entity.entityName, tableName: entity.tableName,
        operation: row.remote_id ? 'update' : 'upsert', payload: { ...row, id: row.id ?? localId }, status: 'error',
        retryCount: 0, createdAt: String(row.created_offline_at ?? now), updatedAt: now };
      const owner = await getSyncRecordOwner(intent);
      if (!owner || owner === userId) records.push({ ...intent, actorUserId: owner });
    }
    assertSyncIdentity(current);
    return { tables, records };
  });
  const flows = new Map(snapshot.tables.recoverySnapshots.map(row => [String(row.key), row]));
  const visitIds = new Set(snapshot.tables.visits.flatMap(aliases));
  for (const storage of [window.localStorage, window.sessionStorage]) for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key && (key.startsWith('matca:visit-flow:' + userId + ':') || key.startsWith('matca:paid-visit-inventory:') && visitIds.has(key.slice('matca:paid-visit-inventory:'.length)))) {
      const value = storage.getItem(key);
      if (value !== null) flows.set(key, { key, userId, value });
    }
  }
  snapshot.tables.recoverySnapshots = [...flows.values()];
  for (const row of snapshot.tables.recoverySnapshots) {
    if (String(row.key).startsWith('denue:') && !parseDenueRecoverySnapshot(row, userId)) {
      throw new Error('Hay una captura de recorrido extra que necesita revisión. Los datos se conservaron; no se generó un respaldo incompleto.');
    }
  }
  // Unattributed legacy documents remain archived, never replayed as new stock or sales.
  for (const key of legacyDocuments) {
    const value = window.localStorage.getItem(key);
    if (value !== null) flows.set('matca:legacy-recovery:' + userId + ':' + key, { key: 'matca:legacy-recovery:' + userId + ':' + key, userId, value });
  }
  snapshot.tables.recoverySnapshots = [...flows.values()];
  const body = { format: 'matca-recovery' as const, formatVersion: 1 as const, version, exportedAt: new Date().toISOString(),
    userId, databaseVersion: offlineDb.verno, dataEpoch: MATCA_DATA_EPOCH, ...snapshot,
    liquidationDrafts: snapshot.tables.liquidationDrafts };
  const result = { ...body, checksum: await checksum(body) };
  // Export and restore share one contract: never offer a file our importer rejects.
  await validateRecoveryBackup(result);
  assertSyncIdentity(current);
  return result;
}
function object(value: unknown): value is Row { return !!value && typeof value === 'object' && !Array.isArray(value); }
export async function validateRecoveryBackup(input: unknown): Promise<RecoveryBackup> {
  const current = identity();
  if (!object(input) || input.format !== 'matca-recovery' || input.formatVersion !== 1) throw new Error('Este archivo no es un respaldo recuperable. Los respaldos antiguos requieren revision; no se modifico nada.');
  if (input.userId !== current.userId) throw new Error('El respaldo pertenece a otra cuenta. Inicia sesion con la cuenta original.');
  // v19 adds only derived server snapshots; v18 recovery documents have the same business tables.
  if (input.dataEpoch !== MATCA_DATA_EPOCH || input.databaseVersion !== offlineDb.verno
    && !(offlineDb.verno === 19 && input.databaseVersion === 18)) throw new Error('La version del respaldo no coincide con este equipo. Conserva el archivo para revision.');
  if (!object(input.tables) || !Array.isArray(input.records) || !Array.isArray(input.liquidationDrafts) || typeof input.checksum !== 'string'
    || typeof input.version !== 'string' || typeof input.exportedAt !== 'string' || !Number.isFinite(Date.parse(input.exportedAt))) throw new Error('El respaldo esta incompleto.');
  const { checksum: stored, ...body } = input;
  if (await checksum(body) !== stored) throw new Error('El respaldo esta alterado o incompleto. No se recupero ningun registro.');
  const allowed = offlineDb.tables.filter(table => !excluded.has(table.name)).map(table => table.name);
  const tables = input.tables;
  if (Object.keys(tables).length !== allowed.length || allowed.some(name => !Object.prototype.hasOwnProperty.call(tables,name))) throw new Error('Faltan tablas del respaldo.');
  for (const [name, rows] of Object.entries(input.tables)) {
    if (!allowed.includes(name) || !Array.isArray(rows)) throw new Error('Tabla no permitida en el respaldo.');
    const keys = new Set<string>();
    for (const row of rows) {
      if (!object(row) || typeof row[name === 'inventoryApplications' || name === 'liquidationDrafts' || name === 'recoverySnapshots' ? 'key' : 'local_id'] !== 'string'
        || !rowKey(name,row) || keys.has(rowKey(name,row))) throw new Error('El respaldo contiene registros invalidos o repetidos.');
      keys.add(rowKey(name,row));
      if ((name === 'recoverySnapshots' || name === 'liquidationDrafts') && row.userId !== current.userId) throw new Error('El respaldo contiene capturas de otra cuenta.');
      if (name === 'recoverySnapshots' && (typeof row.value !== 'string' || !(parseDenueRecoverySnapshot(row, current.userId!) || String(row.key).startsWith('matca:visit-flow:' + current.userId + ':')
        || String(row.key).startsWith('matca:paid-visit-inventory:')
        || String(row.key).startsWith('matca:confirmed-sync-repair:' + current.userId + ':')
        || String(row.key).startsWith('matca:withdrawn-execution-recovery:' + current.userId + ':')
          && /^\d+:\d+$/.test(String(row.key).slice(('matca:withdrawn-execution-recovery:' + current.userId + ':').length))
        || legacyDocuments.some(key => row.key === 'matca:legacy-recovery:' + current.userId + ':' + key)))) throw new Error('Captura recuperada invalida.');
    }
  }
  const activeIntents = new Set<string>();
  for (const record of input.records) {
    if (!object(record) || !object(record.payload) || typeof record.localId !== 'string' || !record.localId
      || !Number.isSafeInteger(record.retryCount) || Number(record.retryCount) < 0
      || typeof record.createdAt !== 'string' || !Number.isFinite(Date.parse(record.createdAt))
      || typeof record.updatedAt !== 'string' || !Number.isFinite(Date.parse(record.updatedAt))
      || !Object.prototype.hasOwnProperty.call(entityLocalTables,String(record.entityName))
      || !['insert','upsert','update','delete'].includes(String(record.operation))
      || !['pending','syncing','synced','error','waiting_for_dependency'].includes(String(record.status))
      || !syncEntities.some(entity => entity.entityName === record.entityName && entity.tableName === record.tableName)
      || record.actorUserId && record.actorUserId !== current.userId) throw new Error('El respaldo contiene movimientos invalidos o de otra cuenta.');
    const key = canonical([record.entityName,record.localId]);
    if (record.status !== 'synced') {
      if (activeIntents.has(key)) throw new Error('El respaldo contiene movimientos pendientes repetidos. Conserva el archivo para revision.');
      activeIntents.add(key);
    }
  }
  if (canonical(input.liquidationDrafts) !== canonical(input.tables.liquidationDrafts)) throw new Error('Las capturas del respaldo no coinciden.');
  assertSyncIdentity(current);
  return input as RecoveryBackup;
}
async function inspectRows(backup: RecoveryBackup, insert: boolean) {
  let added = 0, unchanged = 0;
  for (const [name, rows] of Object.entries(backup.tables)) {
    const table = offlineDb.table(name);
    const currentRows: Row[] = await table.toArray();
    for (const row of rows) {
      const key = rowKey(name,row);
      const existing = await table.get(key);
      const duplicate = !existing && currentRows.some(candidate =>
        aliases(row).some(id => aliases(candidate).includes(id))
        || (naturalKeys[name] ?? []).some(fields => fields.every(field => row[field] !== null && row[field] !== undefined && row[field] !== '' && candidate[field] === row[field]))
        || ['sellerJourneys','routeExecutions'].includes(name) && row.status === 'active' && candidate.status === 'active'
          && !row.deleted_at && !candidate.deleted_at && row.seller_id && row.seller_id === candidate.seller_id);
      if (duplicate || existing && canonical(existing) !== canonical(row)) throw new Error('Hay datos distintos en ' + name + '. No se sobrescribio nada; conserva el respaldo para conciliar.');
      if (existing) unchanged++;
      else { if (insert) await table.add(row); currentRows.push(row); added++; }
    }
  }
  const queued = await offlineDb.syncQueue.toArray();
  for (const record of backup.records) {
    if (record.status === 'synced') { unchanged++; continue; }
    const existing = queued.filter(row => row.entityName === record.entityName && row.localId === record.localId);
    const active = existing.filter(row => row.status !== 'synced');
    if ((active.length ? active : existing).some(row => canonical(row.payload) !== canonical(record.payload) || row.operation !== record.operation)) throw new Error('Hay movimientos distintos en la cola. No se sobrescribio nada.');
    if (existing.length) { unchanged++; continue; }
    const { id: _oldId, ...intent } = record;
    if (insert) await offlineDb.syncQueue.add({ ...intent, status: 'error', nextAttemptAt: null,
      errorMessage: 'Respaldo recuperado. Revisa los datos y sincroniza para confirmar el envio. | code=SYNC_RECOVERY_REVIEW' });
    added++;
  }
  return { added, unchanged };
}
export async function inspectRecoveryBackup(input: unknown) {
  const current = identity(), backup = await validateRecoveryBackup(input);
  const result = await offlineDb.transaction('r', offlineDb.tables, () => inspectRows(backup,false));
  assertSyncIdentity(current);
  return { ...result, pending: backup.records.filter(row => row.status !== 'synced').length, exportedAt: backup.exportedAt,
    legacyDocuments: backup.tables.recoverySnapshots.filter(row => String(row.key).startsWith('matca:legacy-recovery:')).length };
}
export async function restoreRecoveryBackup(input: unknown) {
  const current = identity(), backup = await validateRecoveryBackup(input);
  const result = await withSyncLease(async owns => offlineDb.transaction('rw',offlineDb.tables,async () => {
    if (!owns()) throw new Error('La sincronizacion esta ocupada. Intenta recuperar despues.');
    assertSyncIdentity(current);
    const restored = await inspectRows(backup,true);
    assertSyncIdentity(current);
    if (!owns()) throw new Error('Cambio el bloqueo del equipo; no se completo la recuperacion.');
    return restored;
  }),null);
  if (!result) throw new Error('Hay una sincronizacion activa en otra pestana. Espera antes de recuperar.');
  window.dispatchEvent(new CustomEvent('offline-data-refreshed'));
  window.dispatchEvent(new CustomEvent('offline-sync-finished'));
  return result;
}
