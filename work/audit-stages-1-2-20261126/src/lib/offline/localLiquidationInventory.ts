import { offlineDb } from '@/lib/offline/db';
import type { LiquidationStock } from '@/domain/routes/liquidationInventory';

// Expected stock belongs to the submitted closure, never to a later seller load.
export async function getLocalLiquidationInventory(closure: Record<string, unknown>): Promise<LiquidationStock[]> {
  const ids = [closure.id, closure.local_id, closure.remote_id].filter(Boolean).map(String);
  const rows = (await offlineDb.routeClosureItems.where('route_closure_id').anyOf(ids).toArray()).filter(row => !row.deleted_at);
  const stock = new Map<string, number>();
  for (const row of rows) {
    const product = String(row.product_id);
    if (stock.has(product)) throw new Error('El cierre contiene productos repetidos. Sincroniza antes de recibir.');
    const rawQuantity = row.expected_quantity ?? row.quantity;
    const quantity = Number(rawQuantity);
    if (rawQuantity == null || typeof rawQuantity === 'boolean' || String(rawQuantity).trim() === ''
      || !Number.isSafeInteger(quantity) || quantity < 0
      || (row.expected_quantity != null && row.quantity != null && Number(row.quantity) !== quantity)) {
      throw new Error('El cierre contiene una existencia esperada no valida.');
    }
    stock.set(product, quantity);
  }
  if (closure.seller_load_id) {
    const loadId = String(closure.seller_load_id);
    const loads = await offlineDb.routeLoads.toArray();
    const load = loads.find(row => [row.id, row.local_id, row.remote_id].includes(loadId));
    const aliases = [loadId, load?.id, load?.local_id, load?.remote_id].filter(Boolean).map(String);
    const loadItems = (await offlineDb.routeLoadItems.where('seller_load_id').anyOf(aliases).toArray()).filter(row => !row.deleted_at);
    if (!load || !loadItems.length) throw new Error('Falta descargar la carga y sus productos. Sincroniza antes de recibir.');
    for (const row of loadItems) if (!stock.has(String(row.product_id))) stock.set(String(row.product_id), 0);
  }
  return [...stock].map(([productId, quantity]) => ({ productId, quantity }));
}
