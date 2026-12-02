import { offlineDb } from './db';
import { assertSyncIdentity } from './syncIdentity';
import type { getWarehouseScope } from './localWarehouseRepository';

type Scope = Awaited<ReturnType<typeof getWarehouseScope>>;
export function assertWarehouseOrderBoundary(row: Record<string, unknown> | undefined, id: string,
  kind: 'purchase' | 'production', scope: Scope) {
  assertSyncIdentity(scope.identity);
  if (!row) throw new Error('Esta orden antigua necesita recuperar su operador antes de modificarla. Sus datos se conservaron.');
  const document = row.document as { id?: unknown } | undefined;
  if (row.kind !== kind || document?.id !== id || row.deleted_at || row.sync_unavailable_at) {
    throw new Error('La orden no corresponde a este apartado o ya no está disponible. No se modificó.');
  }
  if (!row.operator_id || (!scope.admin && row.operator_id !== scope.operatorId)) {
    throw new Error('La orden pertenece a otro operador. No se modificó su inventario.');
  }
  return String(row.operator_id);
}

export async function assertWarehouseProductBoundary(ids: string[], operatorId: string) {
  const products = await offlineDb.products.toArray();
  for (const id of new Set(ids)) {
    const product = products.find(row => [row.id,row.local_id,row.remote_id].includes(id));
    if (!product || product.deleted_at || product.sync_unavailable_at || product.owner_operator_id !== operatorId) {
      throw new Error('Falta confirmar un producto del operador de esta orden. Sincroniza antes de cambiar inventario.');
    }
  }
}
