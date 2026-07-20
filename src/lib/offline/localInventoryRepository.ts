import { offlineDb } from '@/lib/offline/db';
import { createLocalId, nowIso } from '@/lib/offline/offlineTypes';
import { enqueueOfflineOperation } from '@/lib/offline/sync-engine';
import { supabase } from '@/lib/supabase/client';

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

    const existing =
      (await offlineDb.inventory
        .where('[product_id+seller_id]')
        .equals([item.productId, sellerId])
        .first()
        .catch(() => null)) ??
      (await offlineDb.inventory
        .where('product_id')
        .equals(item.productId)
        .toArray()
        .then((rows) => rows.find((row) => row.seller_id === sellerId) ?? null));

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
}

export async function applySaleConfirmationToInventory(input: {
  saleId: string;
  saleNumber: string;
  actor: string;
  sellerId?: string | null;
  storeId?: string | null;
  visitId?: string | null;
  items: SaleInventoryItem[];
}) {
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
  await validateSellerStock(String(input.sellerId), saleStockItems);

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
}

export async function applyChangeReceptionToInventory(input: {
  changeId: string;
  actor: string;
  sellerId?: string | null;
  storeId?: string | null;
  visitId?: string | null;
  items: ChangeInventoryItem[];
}) {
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
}

export async function applyRouteLoadToSellerInventory(input: {
  routeLoadId: string;
  routeLoadNumber: string;
  actor: string;
  sellerId: string;
  items: RouteLoadInventoryItem[];
}) {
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
  referenceLabel: 'compra' | 'produccion' | 'venta' | 'cambio' | 'carga';
  productName: string;
  productSku: string;
  unit?: string;
  storeId?: string | null;
  visitId?: string | null;
  sellerId?: string | null;
}) {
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

  await enqueueOfflineOperation({
    localId: String(mergedProduct.local_id ?? productId),
    entityName: 'product',
    tableName: 'products',
    operation: 'upsert',
    payload: toRemotePayload(mergedProduct),
  });

  const movementId = createLocalId('movement');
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

  await enqueueOfflineOperation({
    localId: movementId,
    entityName: 'inventory',
    tableName: 'movements',
    operation: 'upsert',
    payload: {
      id: movementId,
      store_id: input.storeId ?? null,
      visit_id: input.visitId ?? null,
      seller_id: input.sellerId ?? null,
      product_id: productId,
      quantity: input.delta,
      reason: input.reason,
      notes: movementNotes,
      created_at: input.now,
    },
  });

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
  const existing =
    (await offlineDb.inventory
      .where('[product_id+seller_id]')
      .equals([input.productId, input.sellerId])
      .first()
      .catch(() => null)) ??
    (await offlineDb.inventory
      .where('product_id')
      .equals(input.productId)
      .toArray()
      .then((rows) => rows.find((row) => row.seller_id === input.sellerId) ?? null));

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

  await enqueueOfflineOperation({
    localId: movementId,
    entityName: 'inventory',
    tableName: 'movements',
    operation: 'upsert',
    payload: {
      id: movementId,
      store_id: input.storeId ?? null,
      visit_id: input.visitId ?? null,
      seller_id: input.sellerId,
      product_id: input.productId,
      quantity: input.delta,
      reason: input.reason,
      notes: movementNotes,
      created_at: input.now,
    },
  });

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
  const existing =
    (await offlineDb.inventory
      .where('[product_id+seller_id]')
      .equals([productId, sellerId])
      .first()
      .catch(() => null)) ??
    (await offlineDb.inventory
      .where('product_id')
      .equals(productId)
      .toArray()
      .then((rows) => rows.find((row) => row.seller_id === sellerId) ?? null));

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
  await enqueueOfflineOperation({
    localId: movementId,
    entityName: 'inventory',
    tableName: 'movements',
    operation: 'upsert',
    payload: toRemotePayload({
      id: movementId,
      store_id: context.storeId ?? null,
      visit_id: context.visitId ?? null,
      seller_id: sellerId,
      product_id: productId,
      quantity: delta,
      reason: context.reason ?? null,
      notes: context.notes ?? null,
      created_at: now,
    }),
  });

  return record;
}

export async function getLocalInventoryForSeller(sellerId: string) {
  return offlineDb.inventory.where('seller_id').equals(sellerId).toArray();
}

export async function cacheProducts(products: Record<string, unknown>[]) {
  const now = nowIso();
  await offlineDb.products.bulkPut(
    products.map((product) => ({
      ...product,
      local_id: String(product.id),
      remote_id: String(product.id),
      sync_status: 'synced' as const,
      created_offline_at: now,
      updated_offline_at: now,
    })),
  );
}

export async function getCachedProducts() {
  return offlineDb.products.orderBy('name').toArray();
}
