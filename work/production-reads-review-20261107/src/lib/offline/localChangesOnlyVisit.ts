import { offlineDb } from '@/lib/offline/db';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { canonicalCommercialRows } from '@/domain/seller-operation/journeyPeriod';
import { storeBelongsToOperator } from '@/domain/operators/operationScope';
import { applyConfirmedSellerChange } from '@/lib/offline/localInventoryRepository';
import { saveLocalChange } from '@/lib/offline/localChangesRepository';
import { saveLocalVisit } from '@/lib/offline/localVisitRepository';
import { saveLocalSale } from '@/lib/offline/localSalesRepository';

// Keep the deployed visit contract: a distinct, durable reason identifies this
// no-sale result without inventing a zero-value sale or changing old outcomes.
export const CHANGES_ONLY_REASON = 'Solo cambios de producto; sin venta';
export const isChangesOnlyReason = (reason: unknown) => reason === CHANGES_ONLY_REASON || (typeof reason === 'string' && reason.startsWith(CHANGES_ONLY_REASON + ' | Compra cancelada: '));

export async function completeLocalChangesOnlyVisit(input: {
  actor: string; operatorId: string; visit: Record<string, unknown>;
}) {
  const identity = getSyncIdentity();
  if (!identity.userId || identity.userId !== input.actor || !input.operatorId
    || input.visit.seller_id !== input.actor || input.visit.operator_id !== input.operatorId
    || input.visit.status !== 'cerrada' || input.visit.domain_state !== 'FINALIZADA'
    || input.visit.final_outcome !== 'SIN_VENTA' || !isChangesOnlyReason(input.visit.no_sale_reason)
    || typeof input.visit.departure_at !== 'string' || !Number.isFinite(Date.parse(input.visit.departure_at))) throw new Error('Faltan datos validos para finalizar solo cambios.');
  return offlineDb.transaction('rw', [offlineDb.visits, offlineDb.sellerJourneys, offlineDb.stores,
    offlineDb.changes, offlineDb.changeItems, offlineDb.inventory, offlineDb.products,
    offlineDb.inventoryApplications, offlineDb.warehouseMovements, offlineDb.syncQueue,
    offlineDb.sales, offlineDb.saleItems, offlineDb.payments], async () => {
    assertSyncIdentity(identity);
    const visitId = String(input.visit.local_id ?? input.visit.id ?? '');
    const visit = await offlineDb.visits.get(visitId) ?? await offlineDb.visits.where('remote_id').equals(visitId).first();
    const storeId = String(input.visit.store_id ?? '');
    const store = await offlineDb.stores.get(storeId) ?? await offlineDb.stores.where('remote_id').equals(storeId).first();
    if (!visit || visit.deleted_at || visit.seller_id !== input.actor || visit.store_id !== storeId
      || visit.operator_id !== input.operatorId || !storeBelongsToOperator(store, input.operatorId)
      || (input.visit.route_id ?? null) !== (visit.route_id ?? null)
      || !['en_curso', 'cerrada', 'completada'].includes(String(visit.status))
      || (visit.final_outcome && (visit.final_outcome !== 'SIN_VENTA' || !isChangesOnlyReason(visit.no_sale_reason)))) {
      throw new Error('La visita no pertenece a la tienda, vendedor u operador actual.');
    }
    const aliases = [...new Set([visit.id, visit.local_id, visit.remote_id].filter(Boolean).map(String))];
    const live = (row: Record<string, unknown>) => !row.deleted_at && !row.superseded_by;
    const sales = canonicalCommercialRows((await offlineDb.sales.where('visit_id').anyOf(aliases).toArray()).filter(live));
    const payments = (await offlineDb.payments.where('visit_id').anyOf(aliases).toArray()).filter(live);
    if (payments.some(payment => !['cancelada', 'cancelado', 'anulada', 'anulado'].includes(String(payment.status)))) {
      throw new Error('Esta visita tiene una venta o un cobro. No puede finalizar como solo cambios.');
    }
    const emptySales = [];
    for (const sale of sales) {
      if (sale.seller_id !== input.actor || sale.store_id !== storeId
        || (sale.seller_operator_id && sale.seller_operator_id !== input.operatorId)) {
        throw new Error('La venta no pertenece al vendedor u operador actual.');
      }
      if (['cancelada', 'cancelado', 'anulada', 'anulado'].includes(String(sale.status))) continue;
      const ids = [sale.id, sale.local_id, sale.remote_id].filter(Boolean).map(String);
      const items = (await offlineDb.saleItems.where('sale_id').anyOf(ids).toArray()).filter(live);
      if (!['capturada', 'capturado'].includes(String(sale.status)) || items.length
        || Number(sale.total) !== 0 || Number(sale.subtotal ?? 0) !== 0 || Number(sale.discount_total ?? 0) !== 0
        || sale.inventory_applied_at || sale.seller_flow_remission_printed_at || sale.seller_flow_payment_started_at) {
        throw new Error('Esta visita tiene una venta o un cobro. No puede finalizar como solo cambios.');
      }
      emptySales.push(sale);
    }
    const changes = canonicalCommercialRows((await offlineDb.changes.where('visit_id').anyOf(aliases).toArray()).filter(live));
    if (!changes.length || changes.length > 500) throw new Error('Registra al menos un cambio completo antes de finalizar.');
    for (const change of changes) {
      if (change.seller_id !== input.actor || change.store_id !== storeId
        || !['CAMBIO_SABOR', 'PRODUCTO_DANADO', 'PRODUCTO_VENCIDO'].includes(String(change.change_type))) {
        throw new Error('El cambio no pertenece a la visita o no tiene un motivo valido.');
      }
      const changeId = String(change.local_id ?? change.id);
      const changeAliases = [change.id, change.local_id, change.remote_id].filter(Boolean).map(String);
      const items = canonicalCommercialRows((await offlineDb.changeItems.where('change_id').anyOf(changeAliases).toArray()).filter(live));
      if (items.length > 500 || items.some(item => !['received', 'delivered'].includes(String(item.direction))
        || !['number', 'string'].includes(typeof item.quantity) || String(item.quantity).trim() === ''
        || !Number.isSafeInteger(Number(item.quantity)) || Number(item.quantity) <= 0 || Number(item.quantity) > 1000000)) throw new Error('El cambio tiene cantidades invalidas.');
      const normalize = async (direction: string) => {
        const totals = new Map<string, number>();
        for (const item of items.filter(row => row.direction === direction)) {
          const id = String(item.product_id ?? '');
          totals.set(id, (totals.get(id) ?? 0) + Number(item.quantity));
        }
        const result = [];
        for (const [productId, quantity] of [...totals].sort(([a], [b]) => a.localeCompare(b))) {
          const product = await offlineDb.products.get(productId) ?? await offlineDb.products.where('remote_id').equals(productId).first();
          if (!product || product.deleted_at || product.owner_operator_id !== input.operatorId
            || product.is_active === false || product.is_sellable === false || product.is_raw_material === true) {
            throw new Error('El cambio contiene un producto no autorizado.');
          }
          result.push({productId, quantity, productName: String(product.name), productSku: String(product.sku ?? ''), unit: String(product.unit ?? '')});
        }
        return result;
      };
      const received = await normalize('received'), delivered = await normalize('delivered');
      const receivedCount = received.reduce((n, item) => n + item.quantity, 0);
      if (!receivedCount || receivedCount !== delivered.reduce((n, item) => n + item.quantity, 0)) {
        throw new Error('Completa productos recibidos y entregados con la misma cantidad.');
      }
      if (change.inventory_applied_at && !await offlineDb.inventoryApplications.get(`confirmed-change:${changeId}`)) {
        throw new Error('Este cambio ya tiene inventario aplicado por otro flujo. Requiere revision para no duplicarlo.');
      }
      const result = await applyConfirmedSellerChange({changeId, actor: input.actor, sellerId: input.actor,
        operatorId: input.operatorId, visitId: String(visit.id), storeId, reason: String(change.change_type), received, delivered});
      if (!change.inventory_applied_at) await saveLocalChange({id: changeId,
        inventory_applied_at: result.appliedAt, inventory_movement_ids: result.movementIds});
    }
    assertSyncIdentity(identity);
    if (visit.domain_state === 'FINALIZADA') return visit;
    for (const sale of emptySales) await saveLocalSale({id: sale.local_id, status: 'cancelada', updated_at: input.visit.departure_at});
    const saved = await saveLocalVisit({...input.visit, id: visit.local_id, local_id: visit.local_id});
    assertSyncIdentity(identity);
    return saved;
  });
}
