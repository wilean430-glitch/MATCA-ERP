import { offlineDb } from '@/lib/offline/db';
import { getOperatorContext, getMatcaOperator } from '@/domain/operators/operatorsApi';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { enqueueOfflineOperation } from '@/lib/offline/sync-engine';
import { nowIso } from '@/lib/offline/offlineTypes';
import { supabase } from '@/lib/supabase/client';
import { readRemotePages } from '@/lib/offline/readRemotePages';
import { cacheRemoteRows } from '@/lib/offline/remoteCache';

export async function getWarehouseScope() {
  const identity = getSyncIdentity();
  if (!identity.userId) throw new Error('Inicia sesion antes de guardar una orden.');
  const context = await getOperatorContext(identity.userId);
  assertSyncIdentity(identity);
  const profile = await offlineDb.authProfiles.get(identity.userId);
  if (!profile?.roles.some(role => ['Administrador','Supervisor','Produccion','Socio'].includes(role))) {
    throw new Error('Este perfil no tiene acceso a compras o produccion.');
  }
  const admin = profile?.roles.includes('Administrador');
  const operatorId = context.primaryOperator?.id ?? context.memberships.find(row => row.active)?.operator_id
    ?? (admin ? (await getMatcaOperator())?.id : null);
  assertSyncIdentity(identity);
  if (!operatorId) throw new Error('No se pudo confirmar el operador de esta orden.');
  return { identity, operatorId: String(operatorId), admin: Boolean(admin) };
}

export async function saveWarehouseOrder(kind: 'purchase' | 'production', document: { id: string },
  scope: Awaited<ReturnType<typeof getWarehouseScope>>) {
  assertSyncIdentity(scope.identity);
  return offlineDb.transaction('rw', offlineDb.warehouseOrders, offlineDb.syncQueue, async () => {
    assertSyncIdentity(scope.identity);
    const existing = await offlineDb.warehouseOrders.get(document.id);
    if (existing && (existing.kind !== kind || (existing.document as {id?:unknown}|null)?.id !== document.id || existing.deleted_at || existing.sync_unavailable_at)) {
      throw new Error('La orden no corresponde a este apartado o ya no está disponible. No se modificó.');
    }
    if (existing && existing.operator_id !== scope.operatorId && !scope.admin) throw new Error('La orden pertenece a otro operador.');
    const now = nowIso();
    const record = { ...existing, id: document.id, local_id: document.id, remote_id: existing?.remote_id ?? null,
      kind, operator_id: existing?.operator_id ?? scope.operatorId, created_by: existing?.created_by ?? scope.identity.userId,
      document, created_at: existing?.created_at ?? now, updated_at: now,
      created_offline_at: existing?.created_offline_at ?? now, updated_offline_at: now, sync_status: 'pending' as const };
    await offlineDb.warehouseOrders.put(record);
    assertSyncIdentity(scope.identity);
    await enqueueOfflineOperation({ localId: record.local_id, entityName: 'warehouse_order', tableName: 'warehouse_orders',
      operation: existing?.remote_id ? 'update' : 'insert', payload: record });
    return record;
  });
}

export async function listWarehouseOrders<T>(kind: 'purchase' | 'production'): Promise<T[]> {
  const scope = await getWarehouseScope();
  if (typeof navigator === 'undefined' || navigator.onLine) {
    try {
      const rows = await readRemotePages((from, to) => supabase.from('warehouse_orders').select('*').eq('kind', kind).order('id').range(from, to));
      assertSyncIdentity(scope.identity);
      await cacheRemoteRows('warehouseOrders', rows);
    } catch (error) {
      assertSyncIdentity(scope.identity);
      // Offline reads use the same operator scope; an API failure never removes pending orders.
      if (!(await offlineDb.warehouseOrders.where('kind').equals(kind).count())) throw error;
    }
  }
  const rows = await offlineDb.warehouseOrders.where('kind').equals(kind).toArray();
  assertSyncIdentity(scope.identity);
  return rows.filter(row => !row.sync_unavailable_at).filter(row => scope.admin || row.operator_id === scope.operatorId).map(row => row.document as T);
}
