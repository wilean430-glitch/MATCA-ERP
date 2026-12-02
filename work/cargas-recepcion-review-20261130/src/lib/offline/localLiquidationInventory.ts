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
  // A sold-out product from a reload still needs an explicit zero count.
  const vehicleLoads=(await offlineDb.routeLoads.where('seller_id').equals(String(closure.seller_id)).toArray()).filter(load=>
    load.operator_id===closure.operator_id&&!load.deleted_at&&!load.sync_unavailable_at
    &&(load.delivery_review as Record<string,unknown>|undefined)?.contract==='vehicle-delivery-v1'
    &&Date.parse(String(load.received_at??''))<=Date.parse(String(closure.closed_at??''))
    &&(!load.vehicle_settlement_id||load.vehicle_settlement_id===closure.reception_id));
  for(const load of vehicleLoads){
    const aliases=[load.id,load.local_id,load.remote_id].filter(Boolean).map(String);
    for(const item of await offlineDb.routeLoadItems.where('seller_load_id').anyOf(aliases).toArray()){
      if(!item.deleted_at&&!item.sync_unavailable_at&&!stock.has(String(item.product_id)))stock.set(String(item.product_id),0);
    }
  }
  return [...stock].map(([productId, quantity]) => ({ productId, quantity }));
}
