import { offlineDb } from '@/lib/offline/db';
import { createLocalId, nowIso } from '@/lib/offline/offlineTypes';
import { enqueueOfflineOperation } from '@/lib/offline/sync-engine';
import { applySaleConfirmationToInventory, getCachedProducts } from '@/lib/offline/localInventoryRepository';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { saveLocalVisit } from '@/lib/offline/localVisitRepository';
import { storeBelongsToOperator } from '@/domain/operators/operationScope';
import { canonicalCommercialRows } from '@/domain/seller-operation/journeyPeriod';
import { isZeroSaleItem } from '@/lib/offline/saleItemState';

function toRemotePayload(payload: Record<string, unknown>) {
  const {
    local_id,
    remote_id,
    sync_status,
    sync_error,
    created_offline_at,
    updated_offline_at,
    ...remotePayload
  } = payload;

  return remotePayload;
}

function normalizeSaleStatus(status: unknown) {
  return status === 'capturado' || !status ? 'capturada' : status;
}

function paymentCents(value: unknown) {
  const amount = Number(value);
  const cents = Math.round((amount + Number.EPSILON) * 100);
  if (!['number', 'string'].includes(typeof value) || String(value).trim() === ''
    || !Number.isFinite(amount) || amount < 0 || !Number.isSafeInteger(cents)
    || Math.abs(amount * 100 - cents) > 0.000001) {
    throw new Error('El cobro o total de la venta tiene un importe invalido.');
  }
  return cents;
}

function inventoryAppliedKey(visitId: unknown) {
  const value = String(visitId ?? '').trim();
  return value ? `matca:paid-visit-inventory:${value}` : '';
}

async function wasVisitInventoryApplied(visitId: unknown) {
  const key = inventoryAppliedKey(visitId);
  if (!key) return false;
  if (typeof window !== 'undefined' && window.localStorage.getItem(key) === 'done') return true;
  const recovered = await offlineDb.recoverySnapshots.get(key);
  return recovered?.userId === getSyncIdentity().userId && recovered?.value === 'done';
}

export async function saveLocalSale(payload: Record<string, unknown>, options: { enqueueSync?: boolean } = {}) {
  return offlineDb.transaction('rw', offlineDb.sales, offlineDb.syncQueue, async () => {
  const localId = String(payload.id ?? payload.local_id ?? createLocalId('sale'));
  const now = nowIso();
  const existing = await offlineDb.sales.get(localId);
  const syncPayload = toRemotePayload({
    ...(existing ?? {}),
    ...payload,
    id: localId,
    // Form snapshots cannot roll back an acknowledgement received by Sync.
    server_updated_at: existing?.server_updated_at ?? payload.server_updated_at,
    client_uuid: existing?.client_uuid ?? localId,
    idempotency_key: existing?.idempotency_key ?? `sale:${localId}`,
    status: normalizeSaleStatus(payload.status ?? existing?.status),
    sale_type: payload.sale_type ?? existing?.sale_type ?? 'contado',
    sold_at: payload.sold_at ?? existing?.sold_at ?? now,
  });
  const record = {
    ...(existing ?? {}),
    ...payload,
    id: localId,
    server_updated_at: existing?.server_updated_at ?? payload.server_updated_at,
    client_uuid: existing?.client_uuid ?? localId,
    idempotency_key: existing?.idempotency_key ?? `sale:${localId}`,
    status: normalizeSaleStatus(payload.status ?? existing?.status),
    sale_type: payload.sale_type ?? existing?.sale_type ?? 'contado',
    sold_at: payload.sold_at ?? existing?.sold_at ?? now,
    local_id: localId,
    remote_id: existing?.remote_id ?? null,
    sync_status: 'pending' as const,
    created_offline_at: String(payload.created_at ?? now),
    updated_offline_at: now,
  };

  await offlineDb.sales.put(record);
  if (options.enqueueSync !== false) {
    await enqueueOfflineOperation({
      localId,
      entityName: 'sale',
      tableName: 'sales',
      operation: existing?.remote_id ? 'update' : 'upsert',
      payload: syncPayload,
    });
  }

  return record;
  });
}

export async function saveLocalSaleItem(payload: Record<string, unknown>) {
  return offlineDb.transaction('rw', offlineDb.saleItems, offlineDb.sales, offlineDb.syncQueue, async () => {
  let localId = String(payload.id ?? payload.local_id ?? createLocalId('sale_item'));
  const now = nowIso();
  let existing = await offlineDb.saleItems.get(localId);
  const parentSale = payload.sale_id ? await offlineDb.sales.get(String(payload.sale_id))
    ?? await offlineDb.sales.where('remote_id').equals(String(payload.sale_id)).first() : null;
  const saleAliases = [...new Set([payload.sale_id, parentSale?.id, parentSale?.local_id, parentSale?.remote_id].filter(Boolean).map(String))];
  const matches = saleAliases.length ? (await offlineDb.saleItems.where('sale_id').anyOf(saleAliases).toArray())
    .filter(row => !row.deleted_at && !row.superseded_by && row.product_id === payload.product_id) : [];
  const existingLocalId = existing?.local_id;
  if ((existing && matches.some(row => row.local_id !== existingLocalId)) || (!existing && matches.length > 1)) {
    throw new Error('Hay dos partidas del mismo producto en esta venta. Conservamos ambas para revision; no se sumaron ni sobrescribieron.');
  }
  // A server UUID and a form's synthetic ID represent the same sale/product.
  // Continue editing its acknowledged identity instead of creating a second row.
  if (!existing && matches.length === 1) {
    existing = matches[0];
    localId = String(existing.local_id);
  }
  payload = { ...payload, id: localId, local_id: localId, sale_id: parentSale?.local_id ?? payload.sale_id };
  payload = { ...payload, deleted_at: isZeroSaleItem(payload) ? existing?.deleted_at ?? now : payload.deleted_at ?? null };
  const syncPayload = toRemotePayload({ ...(existing ?? {}), ...payload, id: localId,
    server_updated_at: existing?.server_updated_at ?? payload.server_updated_at });
  const record = {
    ...(existing ?? {}),
    ...payload,
    id: localId,
    local_id: localId,
    remote_id: existing?.remote_id ?? null,
    server_updated_at: existing?.server_updated_at ?? payload.server_updated_at,
    sync_status: 'pending' as const,
    created_offline_at: String(payload.created_at ?? now),
    updated_offline_at: now,
  };

  await offlineDb.saleItems.put(record);
  await enqueueOfflineOperation({
    localId,
    entityName: 'sale_item',
    tableName: 'sale_items',
    operation: existing?.remote_id ? 'update' : 'upsert',
    payload: syncPayload,
  });

  const parent = await offlineDb.sales.get(String(syncPayload.sale_id ?? ''))
    ?? await offlineDb.sales.where('remote_id').equals(String(syncPayload.sale_id ?? '')).first();
  if (parent?.remote_id) await saveLocalSale({ ...parent });

  return record;
  });
}

export async function getCachedSales(storeId: string) {
  return (await offlineDb.sales.where('store_id').equals(storeId).toArray()).filter(row => !row.sync_unavailable_at);
}

export async function getCachedSaleItems() {
  return (await offlineDb.saleItems.toArray()).filter(row => !row.sync_unavailable_at);
}

export async function saveLocalSaleWithItems(input: { sale: Record<string, unknown>; items: Record<string, unknown>[] }) {
  return offlineDb.transaction('rw', [offlineDb.sales, offlineDb.saleItems, offlineDb.syncQueue], async () => {
    const sale = await saveLocalSale(input.sale);
    const items = [];
    for (const item of input.items) items.push(await saveLocalSaleItem({ ...item, sale_id: sale.id }));
    return { sale, items };
  });
}

export async function saveLocalPayment(payload: Record<string, unknown>) {
  return offlineDb.transaction('rw', offlineDb.payments, offlineDb.syncQueue, async () => {
  const localId = String(payload.id ?? payload.local_id ?? createLocalId('payment'));
  const now = nowIso();
  const existing = await offlineDb.payments.get(localId);
  const syncPayload = toRemotePayload({ ...(existing ?? {}), ...payload, id: localId });
  const record = {
    ...(existing ?? {}),
    ...payload,
    id: localId,
    local_id: localId,
    remote_id: existing?.remote_id ?? null,
    sync_status: 'pending' as const,
    created_offline_at: String(existing?.created_offline_at ?? payload.created_at ?? now),
    updated_offline_at: now,
  };

  await offlineDb.payments.put(record);
  await enqueueOfflineOperation({
    localId,
    entityName: 'payment',
    tableName: 'payments',
    operation: existing?.remote_id ? 'update' : 'upsert',
    payload: syncPayload,
  });

  return record;
  });
}

export async function getCachedPayments(storeId: string) {
  return (await offlineDb.payments.where('store_id').equals(storeId).toArray()).filter(row => !row.sync_unavailable_at);
}

export async function saveLocalPaymentAndSale(input: { payment: Record<string, unknown>; sale: Record<string, unknown> }) {
  return offlineDb.transaction('rw', [offlineDb.payments, offlineDb.sales, offlineDb.syncQueue], async () => {
    const payment = await saveLocalPayment(input.payment);
    const sale = await saveLocalSale(input.sale);
    return { payment, sale };
  });
}

export async function cancelLocalSaleAndVisit(input: {
  keepVisitOpen?: boolean;
  saleId: string;
  actor: string;
  operatorId: string;
  visit: Record<string, unknown>;
}) {
  const identity = getSyncIdentity();
  const visitId = String(input.visit.local_id ?? input.visit.id ?? '');
  if (!identity.userId || identity.userId !== input.actor || !input.operatorId || !input.saleId || !visitId
    || input.visit.seller_id !== input.actor || input.visit.operator_id !== input.operatorId
    || (!input.keepVisitOpen && (input.visit.status !== 'cerrada' || input.visit.domain_state !== 'FINALIZADA'
      || input.visit.final_outcome !== 'SIN_VENTA' || !input.visit.departure_at))
    || (input.keepVisitOpen && (input.visit.status !== 'en_curso' || input.visit.final_outcome || input.visit.departure_at))
    || !String(input.visit.no_sale_reason ?? '').trim()) {
    throw new Error('No se puede cancelar: faltan datos validos de la venta, visita, motivo u operador.');
  }
  return offlineDb.transaction('rw', [offlineDb.sales, offlineDb.visits, offlineDb.stores,
    offlineDb.payments, offlineDb.inventoryApplications, offlineDb.recoverySnapshots,
    offlineDb.sellerJourneys, offlineDb.syncQueue], async () => {
    assertSyncIdentity(identity);
    const sale = await offlineDb.sales.get(input.saleId);
    const visit = await offlineDb.visits.get(visitId)
      ?? await offlineDb.visits.where('remote_id').equals(visitId).first();
    const visitAliases = new Set([visit?.id, visit?.local_id, visit?.remote_id].filter(Boolean).map(String));
    const storeId = String(input.visit.store_id ?? '');
    const store = await offlineDb.stores.get(storeId)
      ?? await offlineDb.stores.where('remote_id').equals(storeId).first();
    if (!sale) {
      const linked = (await offlineDb.sales.where('visit_id').anyOf([...visitAliases]).toArray()).filter(row=>!row.deleted_at && !row.superseded_by);
      const paid = (await offlineDb.payments.where('visit_id').anyOf([...visitAliases]).toArray()).some(row=>!row.deleted_at && !row.superseded_by);
      const stock = (await offlineDb.syncQueue.toArray()).some(row=>row.entityName==='inventory' && visitAliases.has(String(row.payload.visit_id ?? '')) && row.payload.reason==='SALIDA_VENTA_VENDEDOR');
      if (!visit || visit.deleted_at || visit.final_outcome || visit.seller_id!==input.actor || visit.store_id!==storeId
        || visit.operator_id!==input.operatorId || !storeBelongsToOperator(store,input.operatorId)
        || (input.visit.route_id ?? null)!==(visit.route_id ?? null) || linked.length || paid || stock) throw new Error('La visita tiene otra operación o un cobro. Actualiza y revisa antes de cancelar.');
      for (const alias of visitAliases) if(await wasVisitInventoryApplied(alias)) throw new Error('La visita ya afectó inventario. Requiere revisión antes de cancelar.');
      const savedVisit=input.keepVisitOpen?visit:await saveLocalVisit({...input.visit,id:visit.local_id,local_id:visit.local_id});
      return {sale:null,visit:savedVisit};
    }
    if (!sale || !visit || !storeBelongsToOperator(store, input.operatorId)
      || sale.deleted_at || sale.superseded_by || visit.deleted_at || visit.superseded_by
      || !['capturada', 'capturado', 'cancelada'].includes(String(sale.status ?? '').trim().toLowerCase())
      || !visitAliases.has(String(sale.visit_id ?? '')) || sale.seller_id !== input.actor || sale.store_id !== storeId
      || [input.visit.id, input.visit.local_id].some(id => id && !visitAliases.has(String(id)))
      || (sale.seller_operator_id && sale.seller_operator_id !== input.operatorId)
      || visit.seller_id !== input.actor || visit.store_id !== storeId
      || (visit.operator_id && visit.operator_id !== input.operatorId)
      || (visit.final_outcome && visit.final_outcome !== 'SIN_VENTA')) {
      throw new Error('La venta o la visita no permite cancelacion por el vendedor u operador actual.');
    }
    const payments = await offlineDb.payments.where('visit_id').anyOf([...visitAliases]).toArray();
    if (payments.some(payment => !payment.deleted_at && !payment.superseded_by)
      || sale.seller_flow_payment_registered_at) {
      throw new Error('La venta tiene cobros registrados. Requiere conciliacion antes de cancelarla.');
    }
    const saleAliases = [sale.id, sale.local_id, sale.remote_id].filter(Boolean).map(String);
    const applications = await offlineDb.inventoryApplications.bulkGet(saleAliases.map(id => `sale:${id}`));
    const queue = await offlineDb.syncQueue.toArray();
    if (sale.inventory_applied_at || sale.inventoryAppliedAt
      || Array.isArray(sale.inventory_movement_ids) && sale.inventory_movement_ids.length
      || applications.some(Boolean)
      || queue.some(row => row.entityName === 'inventory'
        && visitAliases.has(String(row.payload.visit_id ?? ''))
        && row.payload.reason === 'SALIDA_VENTA_VENDEDOR')) {
      throw new Error('La venta ya afecto inventario. Requiere conciliacion antes de cancelarla.');
    }
    for (const alias of visitAliases) {
      if (await wasVisitInventoryApplied(alias)) {
        throw new Error('La visita ya afecto inventario. Requiere conciliacion antes de cancelarla.');
      }
    }
    assertSyncIdentity(identity);
    const savedSale = await saveLocalSale({ id: sale.local_id, status: 'cancelada', updated_at: input.visit.departure_at ?? nowIso() });
    const savedVisit = input.keepVisitOpen ? visit : await saveLocalVisit({ ...input.visit, id: visit.local_id, local_id: visit.local_id });
    if (input.keepVisitOpen) await offlineDb.recoverySnapshots.put({key:`sale-cancellation:${sale.local_id}`,userId:input.actor,value:JSON.stringify({visitId:visit.id,reason:input.visit.no_sale_reason,at:nowIso()})});
    assertSyncIdentity(identity);
    return { sale: savedSale, visit: savedVisit };
  });
}

export async function completeLocalPaidVisit(input: {
  saleId: string;
  actor: string;
  operatorId: string;
  inventorySource?: 'seller' | 'warehouse';
  visit: Record<string, unknown>;
}) {
  const identity = getSyncIdentity();
  const visitId = String(input.visit.local_id ?? input.visit.id ?? '');
  if (!identity.userId || identity.userId !== input.actor || !input.operatorId || !input.saleId || !visitId
    || input.visit.seller_id !== input.actor || input.visit.operator_id !== input.operatorId
    || input.visit.status !== 'cerrada' || input.visit.domain_state !== 'FINALIZADA'
    || input.visit.final_outcome !== 'VENTA_REALIZADA' || !input.visit.departure_at) {
    throw new Error('No se puede cerrar la visita: faltan datos validos de la venta, visita u operador.');
  }

  // Include the nested repositories' tables so stock, visit and outbox share one commit.
  return offlineDb.transaction('rw', [offlineDb.sales, offlineDb.saleItems, offlineDb.products,
    offlineDb.inventory, offlineDb.syncQueue, offlineDb.inventoryApplications, offlineDb.warehouseMovements,
    offlineDb.recoverySnapshots, offlineDb.visits, offlineDb.sellerJourneys, offlineDb.stores, offlineDb.payments], async () => {
    assertSyncIdentity(identity);
    const sale = await offlineDb.sales.get(input.saleId);
    const visit = await offlineDb.visits.get(visitId)
      ?? await offlineDb.visits.where('remote_id').equals(visitId).first();
    const visitAliases = new Set([visit?.id, visit?.local_id, visit?.remote_id].filter(Boolean).map(String));
    const storeId = String(input.visit.store_id ?? '');
    const store = await offlineDb.stores.get(storeId)
      ?? await offlineDb.stores.where('remote_id').equals(storeId).first();
    if (!storeBelongsToOperator(store, input.operatorId)
      || !sale || !visit || sale.deleted_at || sale.superseded_by || visit.deleted_at || visit.superseded_by
      || !['capturada', 'capturado', 'cobrada'].includes(String(sale.status ?? '').trim().toLowerCase())
      || !visitAliases.has(String(sale.visit_id ?? '')) || sale.seller_id !== input.actor || sale.store_id !== storeId
      || [input.visit.id, input.visit.local_id].some(id => id && !visitAliases.has(String(id)))
      || (sale.seller_operator_id && sale.seller_operator_id !== input.operatorId)
      || visit.seller_id !== input.actor || visit.store_id !== storeId
      || (visit.operator_id && visit.operator_id !== input.operatorId)
      || (visit.final_outcome && visit.final_outcome !== 'VENTA_REALIZADA')) {
      throw new Error('La venta o la visita no pertenece a la tienda, vendedor u operador actual.');
    }
    if (String(sale.sale_type ?? 'contado').trim().toLowerCase() !== 'contado') {
      throw new Error('El cierre de visita con cobro solo admite ventas de contado.');
    }
    const saleAliases = new Set([sale.id, sale.local_id, sale.remote_id].filter(Boolean).map(String));
    const payments = canonicalCommercialRows(
      (await offlineDb.payments.where('visit_id').anyOf([...visitAliases]).toArray()).filter(payment =>
        payment.seller_id === input.actor && payment.store_id === storeId
        && (!payment.operator_id || payment.operator_id === input.operatorId)
        && (!payment.seller_operator_id || payment.seller_operator_id === input.operatorId)
        && (!payment.sale_id || saleAliases.has(String(payment.sale_id)))
        && ['registrado', 'capturado'].includes(String(payment.status ?? '').trim().toLowerCase())),
    );
    const totalCents = paymentCents(sale.total);
    const paidCents = payments.reduce((total, payment) => total + paymentCents(payment.amount), 0);
    if (!payments.length || !Number.isSafeInteger(paidCents) || paidCents !== totalCents
      || !sale.seller_flow_receipt_printed_at) {
      throw new Error('Primero registra el cobro e imprime el recibo de cobro.');
    }
    assertSyncIdentity(identity);
    if (input.inventorySource === 'warehouse' && (visit.route_id || input.visit.route_id)) {
      throw new Error('Una visita de ruta debe usar el inventario del vendedor.');
    }
    const inventory = await applySaleToInventoryIfNeeded(input.saleId, input.actor, [...visitAliases], input.inventorySource);
    const savedVisit = await saveLocalVisit({ ...input.visit, id: visit.local_id, local_id: visit.local_id });
    assertSyncIdentity(identity);
    return { ...inventory, visit: savedVisit };
  });
}

export async function applySaleToInventoryIfNeeded(saleId: string, actor: string, visitAliases: string[] = [], inventorySource: 'seller' | 'warehouse' = 'seller') {
  return offlineDb.transaction('rw', [offlineDb.sales, offlineDb.saleItems, offlineDb.products, offlineDb.inventory, offlineDb.syncQueue, offlineDb.inventoryApplications, offlineDb.warehouseMovements, offlineDb.recoverySnapshots], async () => {
  const sale = await offlineDb.sales.get(saleId);
  if (!sale) {
    throw new Error('No existe la venta local para aplicar inventario.');
  }

  for (const visitId of new Set([String(sale.visit_id ?? ''), ...visitAliases])) {
    if (await wasVisitInventoryApplied(visitId)) {
      return { sale, applied: false, movementIds: [] };
    }
  }

  const previousMovementIds = Array.isArray(sale.inventory_movement_ids) ? sale.inventory_movement_ids : [];
  if ((sale.inventory_applied_at || sale.inventoryAppliedAt) && (previousMovementIds.length > 0 || Number(sale.total ?? 0) <= 0)) {
    return {
      sale,
      applied: false,
      movementIds: previousMovementIds,
    };
  }

  const saleAliases = new Set([sale.id, sale.local_id, sale.remote_id].map((value) => String(value ?? '')).filter(Boolean));
  const saleItems = canonicalCommercialRows(
    (await offlineDb.saleItems.toArray()).filter((item) => saleAliases.has(String(item.sale_id ?? ''))),
  );
  const cachedProducts = await getCachedProducts();
  const productById = new Map<string, Record<string, unknown>>();
  for (const product of cachedProducts) {
    const productId = String(product.id ?? product.local_id ?? product.remote_id ?? '');
    if (!productId) continue;
    productById.set(productId, product as Record<string, unknown>);
  }

  const normalizedItems = new Map<string, { quantity: number; productName: string; productSku: string; unit?: string }>();
  for (const item of saleItems) {
    const productId = String(item.product_id ?? '');
    if (!productId) continue;

    const product =
      productById.get(productId) ??
      cachedProducts.find((entry) => String(entry.local_id ?? entry.remote_id ?? entry.id) === productId) ??
      null;

    const isRawMaterial = product
      ? product.is_raw_material === true || String(product.item_type ?? '') === 'MATERIA_PRIMA'
      : false;
    if (isRawMaterial) {
      continue;
    }

    const current = normalizedItems.get(productId);
    normalizedItems.set(productId, {
      quantity: Number(current?.quantity ?? 0) + Number(item.quantity ?? 0),
      productName: String(product?.name ?? current?.productName ?? 'Producto'),
      productSku: String(product?.sku ?? current?.productSku ?? '-'),
      unit: String(product?.unit ?? current?.unit ?? ''),
    });
  }

  if (Number(sale.total ?? 0) > 0 && normalizedItems.size === 0) {
    throw new Error('La venta tiene importe, pero no se encontraron sus productos para descontar inventario.');
  }

  const inventoryResult = await applySaleConfirmationToInventory({
    inventorySource,
    operatorId: sale.seller_operator_id ? String(sale.seller_operator_id) : undefined,
    saleId,
    saleNumber: String(sale.sale_number ?? sale.id ?? saleId),
    actor: actor.trim() || String(sale.seller_id ?? 'Sistema'),
    sellerId: sale.seller_id ? String(sale.seller_id) : null,
    storeId: sale.store_id ? String(sale.store_id) : null,
    visitId: sale.visit_id ? String(sale.visit_id) : null,
    items: [...normalizedItems.entries()].map(([productId, item]) => ({
      productId,
      quantity: Number(item.quantity),
      productName: item.productName,
      productSku: item.productSku,
      unit: item.unit,
    })),
  });

  const updatedSale = await saveLocalSale({
    id: saleId,
    inventory_applied_at: inventoryResult.appliedAt,
    inventory_movement_ids: inventoryResult.movementIds,
    inventory_source: inventorySource,
    ...(inventorySource === 'seller' ? { seller_stock_confirmation_required: true, seller_stock_confirmed_at: null } : {}),
  });

  return {
    sale: updatedSale,
    applied: true,
    movementIds: inventoryResult.movementIds,
  };
  });
}
