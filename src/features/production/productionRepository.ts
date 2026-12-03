import { createLocalId, nowIso } from '@/lib/offline/offlineTypes';
import { getActiveRecipeByProductId } from '@/features/recipes/recipesRepository';
import { applyProductionCompletionToInventory } from '@/lib/offline/localInventoryRepository';
import { withLocalOrderLock } from '@/lib/offline/localOrderLock';
import { getWarehouseScope, listWarehouseOrders, saveWarehouseOrder } from '@/lib/offline/localWarehouseRepository';
import { offlineDb } from '@/lib/offline/db';
import { assertWarehouseOrderBoundary, assertWarehouseProductBoundary } from '@/lib/offline/warehouseOrderBoundary';
import { assertSyncIdentity } from '@/lib/offline/syncIdentity';

const STORAGE_KEY = 'matca-production-orders';

export type ProductionOrderStatus = 'pending' | 'in_progress' | 'completed' | 'cancelled';

export type ProductionOrderEvent = {
  id: string;
  createdAt: string;
  user: string;
  action: string;
};

export type ProductionOrder = {
  id: string;
  orderNumber: string;
  date: string;
  productId: string;
  productName: string;
  productSku: string;
  quantity: number;
  status: ProductionOrderStatus;
  responsible: string;
  observations: string;
  inventoryAppliedAt?: string;
  inventoryMovementIds?: string[];
  createdAt: string;
  updatedAt: string;
  history: ProductionOrderEvent[];
};

export type CreateProductionOrderInput = {
  date: string;
  productId: string;
  productName: string;
  productSku: string;
  quantity: number;
  responsible: string;
  observations: string;
};

export async function listProductionOrders() {
  const scope = await getWarehouseScope();
  const shared = await listWarehouseOrders<ProductionOrder>('production');
  assertSyncIdentity(scope.identity);
  const merged = new Map([...(scope.admin ? readOrders() : []), ...shared].map(order => [order.id, order]));
  return [...merged.values()].sort((left, right) => {
    const dateDiff = right.date.localeCompare(left.date);
    if (dateDiff !== 0) return dateDiff;
    return right.createdAt.localeCompare(left.createdAt);
  });
}

export async function getProductionOrderById(id: string) {
  return (await listProductionOrders()).find((order) => order.id === id) ?? null;
}

export function getNextProductionNumber(baseDate = new Date()) {
  const dateToken = baseDate.toISOString().slice(0, 10).replace(/-/g, '');
  const existingCount = readOrders().filter((order) => order.orderNumber.includes(dateToken)).length;
  return `PROD-${dateToken}-${String(existingCount + 1).padStart(3, '0')}`;
}

export async function createProductionOrder(input: CreateProductionOrderInput) {
  if (!input.productId || !Number.isFinite(Number(input.quantity)) || Number(input.quantity)<=0) {
    throw new Error('Selecciona un producto y una cantidad de produccion valida.');
  }
  const scope = await getWarehouseScope();
  const now = nowIso();
  const responsible = input.responsible.trim();
  const orderId = createLocalId('production');
  const order: ProductionOrder = {
    id: orderId,
    orderNumber: `${getNextProductionNumber(new Date(`${input.date}T12:00:00`))}-${orderId.slice(0,8).toUpperCase()}`,
    date: input.date,
    productId: input.productId,
    productName: input.productName,
    productSku: input.productSku,
    quantity: Number(input.quantity),
    status: 'pending',
    responsible,
    observations: input.observations.trim(),
    createdAt: now,
    updatedAt: now,
    history: [
      {
        id: createLocalId('production_event'),
        createdAt: now,
        user: responsible,
        action: 'Producción creada',
      },
    ],
  };

  await saveWarehouseOrder('production', order, scope);
  return order;
}

export async function updateProductionOrderStatus(id: string, nextStatus: ProductionOrderStatus, actor: string) {
  return withLocalOrderLock(`production:${id}`, () => updateProductionStatus(id, nextStatus, actor));
}

async function updateProductionStatus(id: string, nextStatus: ProductionOrderStatus, actor: string) {
  const scope = await getWarehouseScope();
  return offlineDb.transaction('rw', [offlineDb.warehouseOrders, offlineDb.warehouseMovements,
    offlineDb.products, offlineDb.inventory, offlineDb.inventoryApplications, offlineDb.syncQueue], async () => {
  const stored = await offlineDb.warehouseOrders.get(id);
  const operatorId = assertWarehouseOrderBoundary(stored, id, 'production', scope);
  const currentOrder = (stored?.document as ProductionOrder | undefined) ?? readOrders().find(order => order.id === id);

  if (!currentOrder) {
    throw new Error('No existe la orden de producción solicitada.');
  }

  if (!canTransition(currentOrder.status, nextStatus)) {
    throw new Error('La transición de estado solicitada no está permitida.');
  }

  let inventoryAppliedAt = currentOrder.inventoryAppliedAt;
  let inventoryMovementIds = currentOrder.inventoryMovementIds ?? [];
  if (nextStatus === 'completed' && !inventoryAppliedAt) {
    const recipe = getActiveRecipeByProductId(currentOrder.productId);
    if (!recipe) {
      throw new Error('No se puede finalizar: el producto no tiene una receta activa configurada.');
    }
    if (recipe.ingredients.some(ingredient => !ingredient.rawMaterialId || !Number.isFinite(Number(ingredient.quantity)) || Number(ingredient.quantity) <= 0)) {
      throw new Error('La receta contiene cantidades no válidas. Corrígela antes de finalizar; no se cambió inventario.');
    }
    await assertWarehouseProductBoundary([currentOrder.productId, ...recipe.ingredients.map(item => item.rawMaterialId)], operatorId);

    const inventoryResult = await applyProductionCompletionToInventory({
      productionId: currentOrder.id,
      productionNumber: currentOrder.orderNumber,
      actor: actor.trim() || currentOrder.responsible,
      producedQuantity: Number(currentOrder.quantity),
      finishedProduct: {
        productId: currentOrder.productId,
        productName: currentOrder.productName,
        productSku: currentOrder.productSku,
      },
      ingredients: recipe.ingredients.map((ingredient) => ({
        productId: ingredient.rawMaterialId,
        quantityPerUnit: Number(ingredient.quantity),
        rawMaterialName: ingredient.rawMaterialName,
        rawMaterialSku: ingredient.rawMaterialSku,
        unit: ingredient.unit,
      })),
    });

    inventoryAppliedAt = inventoryResult.appliedAt;
    inventoryMovementIds = inventoryResult.movementIds;
  }

  const now = nowIso();
  const updatedOrder: ProductionOrder = {
    ...currentOrder,
    status: nextStatus,
    inventoryAppliedAt,
    inventoryMovementIds,
    updatedAt: now,
    history: [
      ...currentOrder.history,
      {
        id: createLocalId('production_event'),
        createdAt: now,
        user: actor.trim() || currentOrder.responsible,
        action: getActionLabel(nextStatus),
      },
    ],
  };

  await saveWarehouseOrder('production', updatedOrder, scope);
  return updatedOrder;
  });
}

export function canTransition(currentStatus: ProductionOrderStatus, nextStatus: ProductionOrderStatus) {
  const transitions: Record<ProductionOrderStatus, ProductionOrderStatus[]> = {
    pending: ['in_progress', 'cancelled'],
    in_progress: ['completed', 'cancelled'],
    completed: [],
    cancelled: [],
  };

  return transitions[currentStatus].includes(nextStatus);
}

function getActionLabel(status: ProductionOrderStatus) {
  switch (status) {
    case 'in_progress':
      return 'Producción iniciada';
    case 'completed':
      return 'Producción finalizada';
    case 'cancelled':
      return 'Producción cancelada';
    case 'pending':
    default:
      return 'Producción creada';
  }
}

function readOrders(): ProductionOrder[] {
  if (typeof window === 'undefined') return [];

  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (!raw) return [];
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed) || parsed.some(order => !order || typeof order !== 'object' || !order.id)) {
    throw new Error('No se pueden leer las ordenes locales. Conserva los datos para su recuperacion.');
  }
  return parsed.map(normalizeOrder);
}

function normalizeOrder(order: Partial<ProductionOrder>): ProductionOrder {
  const createdAt = String(order.createdAt ?? nowIso());
  const responsible = String(order.responsible ?? 'Sistema');

  return {
    id: String(order.id ?? createLocalId('production')),
    orderNumber: String(order.orderNumber ?? `PROD-${order.id}`),
    date: String(order.date ?? new Date().toISOString().slice(0, 10)),
    productId: String(order.productId ?? ''),
    productName: String(order.productName ?? ''),
    productSku: String(order.productSku ?? ''),
    quantity: Number(order.quantity ?? 0),
    status: isValidStatus(order.status) ? order.status : 'pending',
    responsible,
    observations: String(order.observations ?? ''),
    inventoryAppliedAt: order.inventoryAppliedAt ? String(order.inventoryAppliedAt) : undefined,
    inventoryMovementIds: Array.isArray(order.inventoryMovementIds)
      ? order.inventoryMovementIds.map((id) => String(id))
      : [],
    createdAt,
    updatedAt: String(order.updatedAt ?? createdAt),
    history: normalizeHistory(order.history, responsible, createdAt),
  };
}

function normalizeHistory(history: unknown, responsible: string, createdAt: string): ProductionOrderEvent[] {
  if (!Array.isArray(history) || history.length === 0) {
    return [
      {
        id: createLocalId('production_event'),
        createdAt,
        user: responsible,
        action: 'Producción creada',
      },
    ];
  }

  return history.map((entry) => {
    const event = entry as Partial<ProductionOrderEvent>;
    return {
      id: String(event.id ?? createLocalId('production_event')),
      createdAt: String(event.createdAt ?? createdAt),
      user: String(event.user ?? responsible),
      action: String(event.action ?? 'Producción actualizada'),
    };
  });
}

function isValidStatus(status: unknown): status is ProductionOrderStatus {
  return status === 'pending' || status === 'in_progress' || status === 'completed' || status === 'cancelled';
}
