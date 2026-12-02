import { offlineDb } from '@/lib/offline/db';
import { createLocalId, nowIso } from '@/lib/offline/offlineTypes';
import { enqueueOfflineOperation } from '@/lib/offline/sync-engine';
import { supabase } from '@/lib/supabase/client';
import { cacheRemoteRows } from '@/lib/offline/remoteCache';
import { getSyncIdentity } from '@/lib/offline/syncIdentity';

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

type PurchaseInventoryItem = {
  productId: string;
  quantity: number;
  productName: string;
  productSku: string;
};

type SaleInventoryItem = {
  productId: string;
  quantity: number;
  productName: string;
  productSku: string;
  unit?: string;
};

type ChangeInventoryItem = {
  productId: string;
  quantity: number;
  productName: string;
  productSku: string;
  unit?: string;
};

type RouteLoadInventoryItem = {
  productId: string;
  quantity: number;
  productName: string;
  productSku: string;
  unit?: string;
};

type ProductionInventoryIngredient = {
  productId: string;
  quantityPerUnit: number;
  rawMaterialName: string;
  rawMaterialSku: string;
  unit: string;
};

export type InventoryMovementEntry = {
  id: string;
  createdAt: string;
  type: string;
  quantity: number;
  origin: string;
  user: string;
  notes: string;
};

function inventorySignature(sellerId: string | null | undefined, quantities: Array<[string, number]>) {
  const totals = new Map<string, number>();
  for (const [id, quantity] of quantities) totals.set(id, (totals.get(id) ?? 0) + quantity);
  return JSON.stringify([sellerId ?? null, [...totals].sort(([left], [right]) => left.localeCompare(right))]);
}

async function applyInventoryOnce(key: string, signature: string, apply: () => Promise<{ movementIds: string[]; appliedAt: string }>) {
  return offlineDb.transaction('rw', [offlineDb.products, offlineDb.inventory, offlineDb.syncQueue, offlineDb.inventoryApplications, offlineDb.warehouseMovements], async () => {
    const existing = await offlineDb.inventoryApplications.get(key);
    if (existing) {
      if (existing.signature !== signature) throw new Error('Esta operacion ya afecto inventario con otras cantidades. Requiere conciliacion antes de aplicarla de nuevo.');
      return { movementIds: existing.movementIds, appliedAt: existing.appliedAt };
    }
    const result = await apply();
    await offlineDb.inventoryApplications.put({ key, signature, ...result });
    return result;
  });
}

function getProductIdentity(product: Record<string, unknown>) {
  return String(product.id ?? product.local_id ?? product.remote_id ?? '');
}

function findCachedProduct(products: Record<string, unknown>[], productId: string) {
  return products.find((product) => getProductIdentity(product) === productId) ?? null;
}

function isRawMaterial(product: Record<string, unknown>) {
  return product.is_raw_material === true || String(product.item_type ?? '') === 'MATERIA_PRIMA';
}

function validateWarehouseStock(
  products: Record<string, unknown>[],
  items: Array<{ productId: string; quantity: number; productName: string }>,
) {
  for (const item of items) {
    const product = findCachedProduct(products, item.productId);
    if (!product) {
      throw new Error(`No se encontró el producto ${item.productName} en inventario.`);
    }

    const quantity = Number(item.quantity);
    if (quantity <= 0 || isRawMaterial(product)) continue;

    const currentStock = Number(product.current_stock ?? 0);
    if (currentStock - quantity < 0) {
      throw new Error(`Inventario insuficiente en almacén para ${item.productName}. Disponible: ${currentStock}, solicitado: ${quantity}.`);
    }
  }
}

async function validateSellerStock(
  sellerId: string,
  items: Array<{ productId: string; quantity: number; productName: string }>,
) {
  for (const item of items) {
    const quantity = Number(item.quantity);
    if (quantity <= 0) continue;

    const existing = await findSellerInventoryRecord(item.productId, sellerId);

    const currentStock = Number(existing?.quantity ?? 0);
    if (currentStock - quantity < 0) {
      throw new Error(`Inventario insuficiente del vendedor para ${item.productName}. Disponible: ${currentStock}, solicitado: ${quantity}.`);
    }
  }
}

export async function applyPurchaseReceptionToInventory(input: {
  purchaseId: string;
  purchaseNumber: string;
  actor: string;
  items: PurchaseInventoryItem[];
}) {
  return applyInventoryOnce(`purchase:${input.purchaseId}`, inventorySignature(null, input.items.map(item => [item.productId, Number(item.quantity)])), async () => {
  const now = nowIso();
  const movementIds: string[] = [];
  const allCachedProducts = await getCachedProducts();
  const stockItems = input.items
    .map((item) => ({
      productId: item.productId,
      quantity: Number(item.quantity),
      productName: item.productName,
      productSku: item.productSku,
    }))
    .filter((item) => Number.isFinite(item.quantity) && item.quantity > 0);

  for (const item of stockItems) {
    const quantity = Number(item.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      continue;
    }

    const stockResult = await applyStockDeltaAndRegisterMovement({
      allCachedProducts,
      now,
      productId: item.productId,
      delta: quantity,
      reason: 'ENTRADA_COMPRA',
      actor: input.actor,
      referenceNumber: input.purchaseNumber,
      referenceId: input.purchaseId,
      referenceLabel: 'compra',
      productName: item.productName,
      productSku: item.productSku,
    });

    if (!stockResult) {
      throw new Error(`No se encontró el producto ${item.productName} en el inventario local.`);
    }

    movementIds.push(stockResult.movementId);
  }

  return {
    movementIds,
    appliedAt: now,
  };
  });
}

export async function applySaleConfirmationToInventory(input: {
  saleId: string;
  saleNumber: string;
  actor: string;
  sellerId?: string | null;
  storeId?: string | null;
  visitId?: string | null;
  inventorySource?: 'seller' | 'warehouse';
  operatorId?: string;
  items: SaleInventoryItem[];
}) {
  const warehouse = input.inventorySource === 'warehouse';
  return applyInventoryOnce(`sale:${input.saleId}`, inventorySignature(warehouse ? `warehouse:${input.operatorId}` : input.sellerId, input.items.map(item => [item.productId, Number(item.quantity)])), async () => {
  if (!input.sellerId) {
    throw new Error('No se puede aplicar la venta: falta el vendedor asociado.');
  }

  const now = nowIso();
  const movementIds: string[] = [];
  const allCachedProducts = await getCachedProducts();
  const consolidated = new Map<string, SaleInventoryItem>();

  for (const item of input.items) {
    const quantity = Number(item.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      continue;
    }

    const current = consolidated.get(item.productId);
    consolidated.set(item.productId, {
      productId: item.productId,
      quantity: Number(current?.quantity ?? 0) + quantity,
      productName: item.productName,
      productSku: item.productSku,
      unit: item.unit,
    });
  }

  const saleStockItems: Array<{ productId: string; quantity: number; productName: string }> = [];
  for (const item of consolidated.values()) {
    const cachedProduct = findCachedProduct(allCachedProducts, item.productId);
    if (!cachedProduct) {
      throw new Error(`No se encontró el producto ${item.productName} en el inventario local.`);
    }
    if (!isRawMaterial(cachedProduct)) {
      saleStockItems.push({ productId: item.productId, quantity: Number(item.quantity), productName: item.productName });
    }
  }
  if (warehouse) {
    if (!input.operatorId || saleStockItems.some(item => findCachedProduct(allCachedProducts, item.productId)?.owner_operator_id !== input.operatorId)) {
      throw new Error('La venta no pertenece al almacen del operador actual.');
    }
    validateWarehouseStock(allCachedProducts, saleStockItems);
  } else {
    await validateSellerStock(String(input.sellerId), saleStockItems);
  }
  const warehouseBatchId = warehouse ? createLocalId('sale-stock') : '';

  for (const item of consolidated.values()) {
    const cachedProduct = allCachedProducts.find(
      (product) => String(product.id ?? product.local_id ?? product.remote_id) === String(item.productId),
    );
    if (!cachedProduct) {
      throw new Error(`No se encontró el producto ${item.productName} en el inventario local.`);
    }

    const isRawMaterial =
      cachedProduct.is_raw_material === true || String(cachedProduct.item_type ?? '') === 'MATERIA_PRIMA';
    if (isRawMaterial) {
      continue;
    }

    const stockResult = warehouse ? await applyStockDeltaAndRegisterMovement({
      allCachedProducts,
      now,
      productId: item.productId,
      delta: -Number(item.quantity),
      reason: 'SALIDA_VENTA_DIRECTA',
      actor: input.actor,
      referenceNumber: input.saleNumber,
      referenceId: input.saleId,
      batchId: warehouseBatchId,
      referenceLabel: 'venta',
      productName: item.productName,
      productSku: item.productSku,
      unit: item.unit,
      storeId: input.storeId ?? null,
      visitId: input.visitId ?? null,
    }) : await applySellerStockDeltaAndRegisterMovement({
      now,
      productId: item.productId,
      sellerId: String(input.sellerId),
      delta: -Number(item.quantity),
      reason: 'SALIDA_VENTA_VENDEDOR',
      actor: input.actor,
      referenceNumber: input.saleNumber,
      referenceId: input.saleId,
      referenceLabel: 'venta',
      productName: item.productName,
      productSku: item.productSku,
      unit: item.unit,
      storeId: input.storeId ?? null,
      visitId: input.visitId ?? null,
    });

    if (!stockResult) {
      throw new Error(`No se encontró el producto ${item.productName} en el inventario local.`);
    }

    movementIds.push(stockResult.movementId);
  }

  return {
    movementIds,
    appliedAt: now,
  };
  });
}

export async function applyConfirmedSellerChange(input: {
  changeId: string; actor: string; operatorId: string; sellerId: string; storeId: string; visitId: string;
  reason: string; received: ChangeInventoryItem[]; delivered: ChangeInventoryItem[];
}) {
  const signature = JSON.stringify([input.reason, input.storeId, input.visitId,
    inventorySignature(input.sellerId, input.received.map(item => [item.productId, item.quantity])),
    inventorySignature(input.sellerId, input.delivered.map(item => [item.productId, item.quantity]))]);
  return applyInventoryOnce(`confirmed-change:${input.changeId}`, signature, async () => {
    const now = nowIso(), movementIds: string[] = [];
    const products = await getCachedProducts();
    for (const [direction, items] of [['delivered', input.delivered], ['received', input.reason === 'CAMBIO_SABOR' ? input.received : []]] as const) {
      for (const item of items) {
        const product = findCachedProduct(products, item.productId);
        if (!product || product.deleted_at || product.is_active === false || isRawMaterial(product)
          || product.owner_operator_id !== input.operatorId || !Number.isSafeInteger(item.quantity) || item.quantity <= 0) {
          throw new Error('El cambio contiene productos o cantidades fuera del inventario autorizado.');
        }
        const result = await applySellerStockDeltaAndRegisterMovement({
          ...item, now, sellerId: input.sellerId, actor: input.actor, storeId: input.storeId, visitId: input.visitId,
          delta: direction === 'delivered' ? -item.quantity : item.quantity,
          reason: direction === 'delivered' ? 'SALIDA_CAMBIO_VENDEDOR' : 'ENTRADA_CAMBIO_VENDEDOR',
          referenceNumber: input.changeId, referenceId: input.changeId, referenceLabel: 'cambio',
        });
        movementIds.push(result.movementId);
      }
    }
    return {movementIds, appliedAt: now};
  });
}

export async function applyChangeReceptionToInventory(input: {
  changeId: string;
  actor: string;
  sellerId?: string | null;
  storeId?: string | null;
  visitId?: string | null;
  items: ChangeInventoryItem[];
}) {
  return applyInventoryOnce(`change:${input.changeId}`, inventorySignature(input.sellerId, input.items.map(item => [item.productId, Number(item.quantity)])), async () => {
  if (!input.sellerId) {
    throw new Error('No se puede aplicar el cambio: falta el vendedor asociado.');
  }

  const now = nowIso();
  const movementIds: string[] = [];
  const allCachedProducts = await getCachedProducts();
  const consolidated = new Map<string, ChangeInventoryItem>();

  for (const item of input.items) {
    const quantity = Number(item.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      continue;
    }

    const current = consolidated.get(item.productId);
    consolidated.set(item.productId, {
      productId: item.productId,
      quantity: Number(current?.quantity ?? 0) + quantity,
      productName: item.productName,
      productSku: item.productSku,
      unit: item.unit,
    });
  }

  for (const item of consolidated.values()) {
    const cachedProduct = allCachedProducts.find(
      (product) => String(product.id ?? product.local_id ?? product.remote_id) === String(item.productId),
    );
    if (!cachedProduct) {
      throw new Error(`No se encontró el producto ${item.productName} en el inventario local.`);
    }

    const isRawMaterial =
      cachedProduct.is_raw_material === true || String(cachedProduct.item_type ?? '') === 'MATERIA_PRIMA';
    if (isRawMaterial) {
      continue;
    }

    const stockResult = await applySellerStockDeltaAndRegisterMovement({
      now,
      productId: item.productId,
      sellerId: String(input.sellerId),
      delta: Number(item.quantity),
      reason: 'ENTRADA_CAMBIO_VENDEDOR',
      actor: input.actor,
      referenceNumber: input.changeId,
      referenceId: input.changeId,
      referenceLabel: 'cambio',
      productName: item.productName,
      productSku: item.productSku,
      unit: item.unit,
      storeId: input.storeId ?? null,
      visitId: input.visitId ?? null,
    });

    if (!stockResult) {
      throw new Error(`No se encontró el producto ${item.productName} en el inventario local.`);
    }

    movementIds.push(stockResult.movementId);
  }

  return {
    movementIds,
    appliedAt: now,
  };
  });
}

export async function applyRouteLoadToSellerInventory(input: {
  routeLoadId: string;
  routeLoadNumber: string;
  actor: string;
  sellerId: string;
  items: RouteLoadInventoryItem[];
}) {
  return applyInventoryOnce(`route-load:${input.routeLoadId}`, inventorySignature(input.sellerId, input.items.map(item => [item.productId, Number(item.quantity)])), async () => {
  const now = nowIso();
  const movementIds: string[] = [];
  const allCachedProducts = await getCachedProducts();
  const stockItems = input.items
    .map((item) => ({
      productId: item.productId,
      quantity: Number(item.quantity),
      productName: item.productName,
      productSku: item.productSku,
      unit: item.unit,
    }))
    .filter((item) => Number.isFinite(item.quantity) && item.quantity > 0)
    .filter((item) => {
      const product = findCachedProduct(allCachedProducts, item.productId);
      return product ? !isRawMaterial(product) : true;
    });

  validateWarehouseStock(allCachedProducts, stockItems);

  for (const item of stockItems) {
    const quantity = Number(item.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      continue;
    }

    const cachedProduct = allCachedProducts.find(
      (product) => String(product.id ?? product.local_id ?? product.remote_id) === String(item.productId),
    );
    if (!cachedProduct) {
      throw new Error(`No se encontró el producto ${item.productName} en inventario.`);
    }

    const isRawMaterial =
      cachedProduct.is_raw_material === true || String(cachedProduct.item_type ?? '') === 'MATERIA_PRIMA';
    if (isRawMaterial) {
      continue;
    }

    const outputResult = await applyStockDeltaAndRegisterMovement({
      allCachedProducts,
      now,
      productId: item.productId,
      delta: -quantity,
      reason: 'SALIDA_ALMACEN_CARGA',
      actor: input.actor,
      referenceNumber: input.routeLoadNumber,
      referenceId: input.routeLoadId,
      referenceLabel: 'carga',
      productName: item.productName,
      productSku: item.productSku,
      unit: item.unit,
    });

    if (!outputResult) {
      throw new Error(`No se pudo registrar la salida de almacén para ${item.productName}.`);
    }
    movementIds.push(outputResult.movementId);

    const inputResult = await applySellerStockDeltaAndRegisterMovement({
      now,
      productId: item.productId,
      sellerId: input.sellerId,
      delta: quantity,
      reason: 'ENTRADA_VENDEDOR_CARGA',
      actor: input.actor,
      referenceNumber: input.routeLoadNumber,
      referenceId: input.routeLoadId,
      referenceLabel: 'carga',
      productName: item.productName,
      productSku: item.productSku,
      unit: item.unit,
    });

    movementIds.push(inputResult.movementId);
  }

  return {
    movementIds,
    appliedAt: now,
  };
  });
}

export async function applyProductionCompletionToInventory(input: {
  productionId: string;
  productionNumber: string;
  actor: string;
  producedQuantity: number;
  finishedProduct: {
    productId: string;
    productName: string;
    productSku: string;
  };
  ingredients: ProductionInventoryIngredient[];
}) {
  if (!Number.isFinite(input.producedQuantity) || input.producedQuantity <= 0) throw new Error('La cantidad producida debe ser mayor a cero.');
  const quantities: Array<[string, number]> = input.ingredients.map(item => [item.productId, -Number(item.quantityPerUnit) * Number(input.producedQuantity)]);
  quantities.push([input.finishedProduct.productId, Number(input.producedQuantity)]);
  return applyInventoryOnce(`production:${input.productionId}:${input.finishedProduct.productId}`, inventorySignature(null, quantities), async () => {
  const now = nowIso();
  const movementIds: string[] = [];
  const allCachedProducts = await getCachedProducts();
  validateWarehouseStock(
    allCachedProducts,
    input.ingredients.map((ingredient) => ({
      productId: ingredient.productId,
      quantity: Number(ingredient.quantityPerUnit) * Number(input.producedQuantity),
      productName: ingredient.rawMaterialName,
    })),
  );

  for (const ingredient of input.ingredients) {
    const quantityPerUnit = Number(ingredient.quantityPerUnit);
    if (!Number.isFinite(quantityPerUnit) || quantityPerUnit <= 0) {
      continue;
    }

    const consumedQuantity = quantityPerUnit * Number(input.producedQuantity);
    if (!Number.isFinite(consumedQuantity) || consumedQuantity <= 0) {
      continue;
    }

    const stockResult = await applyStockDeltaAndRegisterMovement({
      allCachedProducts,
      now,
      productId: ingredient.productId,
      delta: -consumedQuantity,
      reason: 'SALIDA_PRODUCCION',
      actor: input.actor,
      referenceNumber: input.productionNumber,
      referenceId: input.productionId,
      referenceLabel: 'produccion',
      productName: ingredient.rawMaterialName,
      productSku: ingredient.rawMaterialSku,
      unit: ingredient.unit,
    });

    if (!stockResult) {
      throw new Error(`No se encontró la materia prima ${ingredient.rawMaterialName} en el inventario local.`);
    }

    movementIds.push(stockResult.movementId);
  }

  const finishedProductResult = await applyStockDeltaAndRegisterMovement({
    allCachedProducts,
    now,
    productId: input.finishedProduct.productId,
    delta: Number(input.producedQuantity),
    reason: 'ENTRADA_PRODUCCION',
    actor: input.actor,
    referenceNumber: input.productionNumber,
    referenceId: input.productionId,
    referenceLabel: 'produccion',
    productName: input.finishedProduct.productName,
    productSku: input.finishedProduct.productSku,
  });

  if (!finishedProductResult) {
    throw new Error(`No se encontró el producto terminado ${input.finishedProduct.productName} en el inventario local.`);
  }

  movementIds.push(finishedProductResult.movementId);

  return {
    movementIds,
    appliedAt: now,
  };
  });
}

export async function getInventoryMovementsByProduct(productId: string, sellerId?: string | null): Promise<InventoryMovementEntry[]> {
  const queueRows = await offlineDb.syncQueue.where('entityName').equals('inventory').toArray();
  const localRows = queueRows
    .filter((row) => {
      if (row.tableName !== 'movements') return false;
      if (String(row.payload.product_id ?? '') !== productId) return false;
      if (sellerId && String(row.payload.seller_id ?? '') !== String(sellerId)) return false;
      return true;
    })
    .map((row) => normalizeMovementEntry({
      id: String(row.payload.id ?? row.localId),
      created_at: String(row.payload.created_at ?? row.createdAt ?? nowIso()),
      quantity: Number(row.payload.quantity ?? 0),
      reason: String(row.payload.reason ?? ''),
      notes: String(row.payload.notes ?? ''),
    }));

  let remoteRows: InventoryMovementEntry[] = [];
  if (typeof navigator === 'undefined' || navigator.onLine) {
    let query = supabase
      .from('movements')
      .select('id, created_at, quantity, reason, notes')
      .eq('product_id', productId)
      .order('created_at', { ascending: false });

    if (sellerId) {
      query = query.eq('seller_id', String(sellerId));
    }

    const { data } = await query;

    remoteRows = (data ?? []).map((row) => normalizeMovementEntry(row as Record<string, unknown>));
  }

  const merged = new Map<string, InventoryMovementEntry>();
  for (const row of [...remoteRows, ...localRows]) {
    merged.set(row.id, row);
  }

  return [...merged.values()].sort((left, right) => right.createdAt.localeCompare(left.createdAt));
}

function normalizeMovementEntry(row: Record<string, unknown>): InventoryMovementEntry {
  const notes = String(row.notes ?? '');
  const reason = String(row.reason ?? '');
  const createdAt = String(row.created_at ?? nowIso());
  const originMatch = notes.match(/compra=([^|]+)/i);
  const productionOriginMatch = notes.match(/produccion=([^|]+)/i);
  const saleOriginMatch = notes.match(/venta=([^|]+)/i);
  const changeOriginMatch = notes.match(/cambio=([^|]+)/i);
  const loadOriginMatch = notes.match(/carga=([^|]+)/i);
  const userMatch = notes.match(/usuario=([^|]+)/i);

  return {
    id: String(row.id ?? createLocalId('movement')),
    createdAt,
    type: reason,
    quantity: Number(row.quantity ?? 0),
    origin: originMatch
      ? `Compra ${originMatch[1].trim()}`
      : productionOriginMatch
        ? `Producción ${productionOriginMatch[1].trim()}`
        : saleOriginMatch
          ? `Venta ${saleOriginMatch[1].trim()}`
          : changeOriginMatch
            ? `Cambio ${changeOriginMatch[1].trim()}`
            : loadOriginMatch
              ? `Carga ${loadOriginMatch[1].trim()}`
        : reason || 'Movimiento',
    user: userMatch ? userMatch[1].trim() : 'Sistema',
    notes,
  };
}

async function applyStockDeltaAndRegisterMovement(input: {
  allCachedProducts: Record<string, unknown>[];
  now: string;
  productId: string;
  delta: number;
  reason: string;
  actor: string;
  referenceNumber: string;
  referenceId: string;
  batchId?: string;
  referenceLabel: 'compra' | 'produccion' | 'venta' | 'cambio' | 'carga';
  productName: string;
  productSku: string;
  unit?: string;
  storeId?: string | null;
  visitId?: string | null;
  sellerId?: string | null;
}) {
  if (!Number.isFinite(input.delta)) throw new Error('El movimiento de inventario no tiene una cantidad valida.');
  const cachedProduct = input.allCachedProducts.find(
    (product) => String(product.id ?? product.local_id ?? product.remote_id) === input.productId,
  );
  if (!cachedProduct) {
    return null;
  }

  const previousStock = Number(cachedProduct.current_stock ?? 0);
  const nextStock = previousStock + input.delta;
  if (nextStock < 0) {
    throw new Error(`Inventario insuficiente en almacén para ${input.productName}. Disponible: ${previousStock}, solicitado: ${Math.abs(input.delta)}.`);
  }
  const productId = String(cachedProduct.id ?? cachedProduct.remote_id ?? cachedProduct.local_id ?? input.productId);

  const mergedProduct = {
    ...cachedProduct,
    id: productId,
    local_id: String(cachedProduct.local_id ?? productId),
    remote_id: String(cachedProduct.remote_id ?? productId),
    current_stock: nextStock,
    updated_at: input.now,
    updated_offline_at: input.now,
  } as Record<string, unknown>;

  await offlineDb.products.put(mergedProduct as any);

  const index = input.allCachedProducts.findIndex(
    (product) => String(product.id ?? product.local_id ?? product.remote_id) === input.productId,
  );
  if (index >= 0) {
    input.allCachedProducts[index] = mergedProduct;
  }

  const movementId = createLocalId('movement');
  const identity = getSyncIdentity();
  if (!identity.userId || !cachedProduct.owner_operator_id) {
    throw new Error('Falta confirmar el usuario o el operador del inventario. No se aplico el movimiento.');
  }
  const movement = { id: movementId, local_id: movementId, remote_id: null,
    batch_id: input.batchId ?? input.referenceId, product_id: productId, operator_id: cachedProduct.owner_operator_id,
    delta: input.delta, actor_user_id: identity.userId, reason: input.reason,
    created_at: input.now, created_offline_at: input.now, updated_offline_at: input.now, sync_status: 'pending' as const };
  await offlineDb.warehouseMovements.put(movement);
  await enqueueOfflineOperation({ localId: movementId, entityName: 'warehouse_movement', tableName: 'warehouse_movements',
    operation: 'insert', payload: movement });
  const resolvedUnit = String(input.unit ?? cachedProduct.unit ?? '-');
  const movementNotes = [
    `usuario=${input.actor}`,
    `${input.referenceLabel}=${input.referenceNumber}`,
    `${input.referenceLabel}_id=${input.referenceId}`,
    `tienda=${input.storeId ?? '-'}`,
    `articulo=${input.productName}`,
    `sku=${input.productSku || '-'}`,
    `unidad=${resolvedUnit}`,
    `stock_anterior=${previousStock}`,
    `stock_nuevo=${nextStock}`,
  ].join(' | ');

  if (input.storeId) {
    await enqueueOfflineOperation({
      localId: movementId,
      entityName: 'inventory',
      tableName: 'movements',
      operation: 'upsert',
      payload: {
        id: movementId,
        store_id: input.storeId,
        visit_id: input.visitId ?? null,
        seller_id: input.sellerId ?? null,
        product_id: productId,
        quantity: input.delta,
        reason: input.reason,
        notes: movementNotes,
        created_at: input.now,
      },
    });
  }

  return {
    movementId,
  };
}

async function applySellerStockDeltaAndRegisterMovement(input: {
  now: string;
  productId: string;
  sellerId: string;
  delta: number;
  reason: string;
  actor: string;
  referenceNumber: string;
  referenceId: string;
  referenceLabel: 'venta' | 'cambio' | 'carga';
  productName: string;
  productSku: string;
  unit?: string;
  storeId?: string | null;
  visitId?: string | null;
}) {
  if (!Number.isFinite(input.delta)) throw new Error('El movimiento de inventario no tiene una cantidad valida.');
  const existing = await findSellerInventoryRecord(input.productId, input.sellerId);

  const previousStock = Number(existing?.quantity ?? 0);
  const nextStock = previousStock + input.delta;
  if (nextStock < 0) {
    throw new Error(`Inventario insuficiente del vendedor para ${input.productName}. Disponible: ${previousStock}, solicitado: ${Math.abs(input.delta)}.`);
  }
  const inventoryRecord = {
    ...(existing ?? {}),
    local_id: String(existing?.local_id ?? createLocalId('inventory')),
    product_id: input.productId,
    seller_id: input.sellerId,
    quantity: nextStock,
    sync_status: 'synced' as const,
    created_offline_at: String(existing?.created_offline_at ?? input.now),
    updated_offline_at: input.now,
  };

  await offlineDb.inventory.put(inventoryRecord as any);

  const movementId = createLocalId('movement');
  const resolvedUnit = String(input.unit ?? '-');
  const movementNotes = [
    `usuario=${input.actor}`,
    `${input.referenceLabel}=${input.referenceNumber}`,
    `${input.referenceLabel}_id=${input.referenceId}`,
    `tienda=${input.storeId ?? '-'}`,
    `articulo=${input.productName}`,
    `sku=${input.productSku || '-'}`,
    `unidad=${resolvedUnit}`,
    `stock_anterior=${previousStock}`,
    `stock_nuevo=${nextStock}`,
  ].join(' | ');

  if (input.storeId) {
    await enqueueOfflineOperation({
      localId: movementId,
      entityName: 'inventory',
      tableName: 'movements',
      operation: 'upsert',
      payload: {
        id: movementId,
        store_id: input.storeId,
        visit_id: input.visitId ?? null,
        seller_id: input.sellerId,
        product_id: input.productId,
        quantity: input.delta,
        reason: input.reason,
        notes: movementNotes,
        created_at: input.now,
      },
    });
  }

  return {
    movementId,
  };
}

export async function adjustLocalInventory(
  productId: string,
  sellerId: string,
  delta: number,
  context: { storeId?: string | null; visitId?: string | null; reason?: string | null; notes?: string | null } = {},
) {
  return offlineDb.transaction('rw', offlineDb.inventory, offlineDb.syncQueue, async () => {
  if (!Number.isFinite(delta)) throw new Error('El ajuste de inventario no tiene una cantidad valida.');
  const existing = await findSellerInventoryRecord(productId, sellerId);

  const now = nowIso();
  const quantity = Number(existing?.quantity ?? 0) + delta;
  if (quantity < 0) {
    throw new Error(`Inventario insuficiente del vendedor. Disponible: ${Number(existing?.quantity ?? 0)}, solicitado: ${Math.abs(delta)}.`);
  }
  const record = {
    ...(existing ?? {}),
    local_id: String(existing?.local_id ?? createLocalId('inventory')),
    product_id: productId,
    seller_id: sellerId,
    quantity,
    sync_status: 'synced' as const,
    created_offline_at: String(existing?.created_offline_at ?? now),
    updated_offline_at: now,
  };

  await offlineDb.inventory.put(record);
  const movementId = createLocalId('movement');
  if (context.storeId) {
    await enqueueOfflineOperation({
      localId: movementId,
      entityName: 'inventory',
      tableName: 'movements',
      operation: 'upsert',
      payload: toRemotePayload({
        id: movementId,
        store_id: context.storeId,
        visit_id: context.visitId ?? null,
        seller_id: sellerId,
        product_id: productId,
        quantity: delta,
        reason: context.reason ?? null,
        notes: context.notes ?? null,
        created_at: now,
      }),
    });
  }

  return record;
  });
}

export async function getLocalInventoryForSeller(sellerId: string, operatorId?: string | null, reconcile = true) {
  let rawRows = await getSellerInventoryRows(sellerId);
  if (reconcile && navigator.onLine && rawRows.some(row => Number(row.quantity) < 0)) {
    try {
      const { rebuildSellerInventoryFromMovements } = await import('@/lib/offline/initialDataSync');
      await rebuildSellerInventoryFromMovements();
      rawRows = await getSellerInventoryRows(sellerId);
    } catch (error) {
      console.warn('[sellerInventory] could not reconcile negative balance', error);
    }
  }
  const rows = [...rawRows.reduce((byProduct, row) => {
    const productId = String(row.product_id ?? '');
    const current = byProduct.get(productId);
    if (!current || compareInventoryPriority(row, current) > 0) byProduct.set(productId, row);
    return byProduct;
  }, new Map<string, (typeof rawRows)[number]>()).values()];
  if (!operatorId) return rows;

  const [products, operatorProducts] = await Promise.all([
    offlineDb.products.toArray().catch(() => []),
    offlineDb.operatorProducts.where('operator_id').equals(operatorId).toArray().catch(() => []),
  ]);
  const productById = new Map<string, Record<string, unknown>>();
  for (const product of products.filter(row => !row.sync_unavailable_at)) {
    for (const value of [product.id, product.local_id, product.remote_id]) {
      if (value) productById.set(String(value), product as Record<string, unknown>);
    }
  }
  const allowedProductIds = new Set(
    operatorProducts
      .filter(row => !row.sync_unavailable_at)
      .filter((item) => item.active !== false)
      .map((item) => String(item.product_id ?? ''))
      .filter(Boolean),
  );

  return rows.filter((row) => {
    const productId = String(row.product_id ?? '');
    if (!productId) return false;

    const product = productById.get(productId);
    const ownerOperatorId = String(product?.owner_operator_id ?? '');
    if (ownerOperatorId) return ownerOperatorId === operatorId || allowedProductIds.has(productId);

    return allowedProductIds.size > 0 ? allowedProductIds.has(productId) : true;
  });
}

export async function getSellerInventoryRows(sellerId: string) {
  return (await offlineDb.inventory.where('seller_id').equals(sellerId).toArray()).filter(row => !row.sync_unavailable_at);
}

async function findSellerInventoryRecord(productId: string, sellerId: string) {
  const rows = await offlineDb.inventory
    .where('product_id')
    .equals(productId)
    .toArray()
    .catch(() => []);
  return rows
    .filter(row => !row.sync_unavailable_at)
    .filter((row) => String(row.seller_id ?? '') === sellerId)
    .sort((left, right) => compareInventoryPriority(right, left))[0] ?? null;
}

function compareInventoryPriority(left: Record<string, unknown>, right: Record<string, unknown>) {
  const leftReceived = left.received_load_inventory === true ? 1 : 0;
  const rightReceived = right.received_load_inventory === true ? 1 : 0;
  if (leftReceived !== rightReceived) return leftReceived - rightReceived;
  const leftTest = left.is_test_inventory === true || left.test_mode === true ? 1 : 0;
  const rightTest = right.is_test_inventory === true || right.test_mode === true ? 1 : 0;
  if (leftTest !== rightTest) return leftTest - rightTest;

  const leftTime = Date.parse(String(left.updated_offline_at ?? left.updated_at ?? left.created_offline_at ?? '')) || 0;
  const rightTime = Date.parse(String(right.updated_offline_at ?? right.updated_at ?? right.created_offline_at ?? '')) || 0;
  return leftTime - rightTime;
}

export async function cacheProducts(products: Record<string, unknown>[]) {
  await cacheRemoteRows('products', products);
}

export async function savePendingProduct(product: Record<string, unknown>, operation: 'update' | 'upsert', payload: Record<string, unknown>) {
  const id = String(product.id);
  const now = nowIso();
  await offlineDb.transaction('rw', offlineDb.products, offlineDb.syncQueue, async () => {
    const existing = await offlineDb.products.get(id);
    await offlineDb.products.put({ ...existing, ...product, local_id: id,
      remote_id: existing ? existing.remote_id ?? null : operation === 'update' ? id : null, sync_status: 'pending',
      created_offline_at: existing?.created_offline_at ?? now, updated_offline_at: now });
    await enqueueOfflineOperation({ localId: id, entityName: 'product', tableName: 'products', operation, payload });
  });
}

export async function getCachedProducts() {
  return (await offlineDb.products.orderBy('name').toArray()).filter(row => !row.sync_unavailable_at);
}
