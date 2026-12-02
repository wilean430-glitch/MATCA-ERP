import { offlineDb } from '@/lib/offline/db';
import { supabase } from '@/lib/supabase/client';
import { getSyncIdentity, assertSyncIdentity } from '@/lib/offline/syncIdentity';
import { isZeroSaleItem } from '@/lib/offline/saleItemState';

// Warehouse sales share stock with other devices. Check both server balances
// and subtract local debits not yet acknowledged by that server.
export async function assertDirectWarehouseAvailability(saleId: string, operatorId: string, options: { refreshLocal?: boolean } = {}) {
  const identity = getSyncIdentity();
  if (!identity.userId || !operatorId || !navigator.onLine) throw new Error('Conectate para confirmar las existencias de bodega antes de registrar este cobro. La venta sigue guardada.');
  const sale = await offlineDb.sales.get(saleId);
  if (!sale || sale.seller_id !== identity.userId || sale.seller_operator_id !== operatorId) throw new Error('No se confirmo el operador de esta venta.');
  if (sale.inventory_applied_at) return; // A retry of an already applied sale must not reserve twice.
  const aliases = [...new Set([sale.id, sale.local_id, sale.remote_id].filter(Boolean).map(String))];
  const items = (await offlineDb.saleItems.where('sale_id').anyOf(aliases).toArray())
    .filter(row => !row.deleted_at && !row.superseded_by && !isZeroSaleItem(row));
  const ids = [...new Set(items.map(row => String(row.product_id)))];
  if (!ids.length || ids.length !== items.length) throw new Error('Revisa los productos de la venta antes de cobrar: faltan partidas o hay productos repetidos.');
  const pending = (await offlineDb.warehouseMovements.toArray()).filter(row => row.operator_id === operatorId
    && ids.includes(String(row.product_id)) && row.sync_status !== 'synced' && Number(row.delta) < 0);
  const [products, stock, acknowledged] = await Promise.all([
    supabase.from('products').select('id,name,current_stock,owner_operator_id').in('id', ids),
    supabase.from('operator_inventory_stock').select('product_id,quantity').eq('owner_operator_id', operatorId).eq('custodian_operator_id', operatorId).in('product_id', ids),
    pending.length ? supabase.from('warehouse_movements').select('id').in('id', pending.map(row => String(row.id))) : Promise.resolve({ data: [], error: null }),
  ]);
  assertSyncIdentity(identity);
  if (products.error || stock.error || acknowledged.error) throw new Error('No se pudieron confirmar las existencias de bodega. Reintenta antes de cobrar; la venta se conserva.');
  const confirmed = new Set((acknowledged.data ?? []).map(row => row.id));
  const availableByProduct = new Map<string, number>();
  for (const item of items) {
    const product = products.data?.find(row => row.id === item.product_id);
    const balance = stock.data?.find(row => row.product_id === item.product_id);
    const outstanding = pending.filter(row => row.product_id === item.product_id && !confirmed.has(String(row.id)))
      .reduce((sum, row) => sum + Math.abs(Number(row.delta)), 0);
    const available = Math.min(Number(product?.current_stock), Number(balance?.quantity)) - outstanding;
    if (!product || product.owner_operator_id !== operatorId || !balance || !Number.isFinite(available)
      || !Number.isFinite(Number(item.quantity)) || Number(item.quantity) <= 0 || available < Number(item.quantity)) {
      throw new Error(`Revisa bodega antes de cobrar ${product?.name ?? 'este producto'}. Disponible confirmado: ${Number.isFinite(available) ? Math.max(0, available) : 0}; solicitado: ${item.quantity}. No se registro otro cobro.`);
    }
    availableByProduct.set(String(item.product_id), available);
  }
  if (options.refreshLocal) {
    await offlineDb.transaction('rw', offlineDb.products, offlineDb.sales, offlineDb.saleItems, offlineDb.warehouseMovements, async () => {
      assertSyncIdentity(identity);
      const latest = await offlineDb.sales.get(saleId);
      if (!latest || latest.inventory_applied_at || latest.total !== sale.total || latest.visit_id !== sale.visit_id) throw new Error('La venta cambio mientras se revisaba bodega. Reintenta el cierre; el cobro se conserva.');
      const latestItems = (await offlineDb.saleItems.where('sale_id').anyOf(aliases).toArray())
        .filter(row => !row.deleted_at && !row.superseded_by && !isZeroSaleItem(row));
      const signature = (rows: Record<string, unknown>[]) => JSON.stringify(rows.map(row => [row.local_id,row.product_id,row.quantity,row.unit_price,row.subtotal]).sort());
      const latestPending = (await offlineDb.warehouseMovements.toArray()).filter(row => row.operator_id === operatorId
        && ids.includes(String(row.product_id)) && row.sync_status !== 'synced' && Number(row.delta) < 0);
      const movementSignature = (rows: Record<string, unknown>[]) => JSON.stringify(rows.map(row => [row.id,row.product_id,row.delta]).sort());
      if (signature(latestItems) !== signature(items) || movementSignature(latestPending) !== movementSignature(pending)) throw new Error('El inventario cambio durante la consulta. Reintenta el cierre sin registrar otro cobro.');
      for (const [id, available] of availableByProduct) {
        const local = await offlineDb.products.get(id);
        if (!local || local.owner_operator_id !== operatorId) throw new Error('Falta el producto de este operador en el dispositivo. Sincroniza y reintenta.');
        await offlineDb.products.update(id, { current_stock: available });
      }
      assertSyncIdentity(identity);
    });
  }
}
