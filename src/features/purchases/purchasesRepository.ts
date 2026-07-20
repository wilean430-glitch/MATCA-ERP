import { createLocalId, nowIso } from '@/lib/offline/offlineTypes';
import { applyPurchaseReceptionToInventory } from '@/lib/offline/localInventoryRepository';

const STORAGE_KEY = 'matca-purchase-orders';

export type PurchaseStatus = 'pending' | 'received' | 'cancelled';

export type PurchaseEvent = {
  id: string;
  createdAt: string;
  user: string;
  action: string;
};

export type PurchaseItem = {
  id: string;
  productId: string;
  productName: string;
  productSku: string;
  quantity: number;
  unitCost: number;
  subtotal: number;
};

export type PurchaseOrder = {
  id: string;
  purchaseNumber: string;
  date: string;
  responsible: string;
  supplier: string;
  invoice: string;
  status: PurchaseStatus;
  items: PurchaseItem[];
  subtotal: number;
  total: number;
  productCount: number;
  observations: string;
  inventoryAppliedAt?: string;
  inventoryMovementIds?: string[];
  createdAt: string;
  updatedAt: string;
  history: PurchaseEvent[];
};

export type CreatePurchaseOrderInput = {
  date: string;
  responsible: string;
  supplier: string;
  invoice: string;
  observations: string;
  items: Array<{
    productId: string;
    productName: string;
    productSku: string;
    quantity: number;
    unitCost: number;
  }>;
};

export function listPurchaseOrders() {
  return readOrders().sort((left, right) => {
    const dateDiff = right.date.localeCompare(left.date);
    if (dateDiff !== 0) return dateDiff;
    return right.createdAt.localeCompare(left.createdAt);
  });
}

export function getPurchaseOrderById(id: string) {
  return readOrders().find((order) => order.id === id) ?? null;
}

export function getNextPurchaseNumber(baseDate = new Date()) {
  const dateToken = baseDate.toISOString().slice(0, 10).replace(/-/g, '');
  const existingCount = readOrders().filter((order) => order.purchaseNumber.includes(dateToken)).length;
  return `COMP-${dateToken}-${String(existingCount + 1).padStart(3, '0')}`;
}

export function createPurchaseOrder(input: CreatePurchaseOrderInput) {
  const now = nowIso();
  const responsible = input.responsible.trim();
  const items = input.items.map((item) => {
    const quantity = Number(item.quantity);
    const unitCost = Number(item.unitCost);
    return {
      id: createLocalId('purchase_item'),
      productId: item.productId,
      productName: item.productName,
      productSku: item.productSku,
      quantity,
      unitCost,
      subtotal: quantity * unitCost,
    } satisfies PurchaseItem;
  });

  const subtotal = items.reduce((total, item) => total + item.subtotal, 0);
  const productCount = items.reduce((total, item) => total + item.quantity, 0);

  const order: PurchaseOrder = {
    id: createLocalId('purchase'),
    purchaseNumber: getNextPurchaseNumber(new Date(`${input.date}T12:00:00`)),
    date: input.date,
    responsible,
    supplier: input.supplier.trim(),
    invoice: input.invoice.trim(),
    status: 'pending',
    items,
    subtotal,
    total: subtotal,
    productCount,
    observations: input.observations.trim(),
    createdAt: now,
    updatedAt: now,
    history: [
      {
        id: createLocalId('purchase_event'),
        createdAt: now,
        user: responsible,
        action: 'Compra creada',
      },
    ],
  };

  writeOrders([order, ...readOrders()]);
  return order;
}

export async function updatePurchaseOrderStatus(id: string, nextStatus: PurchaseStatus, actor: string) {
  const orders = readOrders();
  const currentOrder = orders.find((order) => order.id === id);

  if (!currentOrder) {
    throw new Error('No existe la compra solicitada.');
  }

  if (!canTransition(currentOrder.status, nextStatus)) {
    throw new Error('La transición de estado solicitada no está permitida.');
  }

  let inventoryAppliedAt = currentOrder.inventoryAppliedAt;
  let inventoryMovementIds = currentOrder.inventoryMovementIds ?? [];
  if (nextStatus === 'received' && !inventoryAppliedAt) {
    const inventoryResult = await applyPurchaseReceptionToInventory({
      purchaseId: currentOrder.id,
      purchaseNumber: currentOrder.purchaseNumber,
      actor: actor.trim() || currentOrder.responsible,
      items: currentOrder.items.map((item) => ({
        productId: item.productId,
        quantity: item.quantity,
        productName: item.productName,
        productSku: item.productSku,
      })),
    });

    inventoryAppliedAt = inventoryResult.appliedAt;
    inventoryMovementIds = inventoryResult.movementIds;
  }

  const now = nowIso();
  const updatedOrder: PurchaseOrder = {
    ...currentOrder,
    status: nextStatus,
    inventoryAppliedAt,
    inventoryMovementIds,
    updatedAt: now,
    history: [
      ...currentOrder.history,
      {
        id: createLocalId('purchase_event'),
        createdAt: now,
        user: actor.trim() || currentOrder.responsible,
        action: getActionLabel(nextStatus),
      },
    ],
  };

  if (nextStatus === 'received') {
    // TODO: Generar entrada automática al inventario al recibir la compra.
  }

  writeOrders(orders.map((order) => (order.id === id ? updatedOrder : order)));
  return updatedOrder;
}

export function canTransition(currentStatus: PurchaseStatus, nextStatus: PurchaseStatus) {
  const transitions: Record<PurchaseStatus, PurchaseStatus[]> = {
    pending: ['received', 'cancelled'],
    received: [],
    cancelled: [],
  };

  return transitions[currentStatus].includes(nextStatus);
}

function getActionLabel(status: PurchaseStatus) {
  switch (status) {
    case 'received':
      return 'Compra recibida';
    case 'cancelled':
      return 'Compra cancelada';
    case 'pending':
    default:
      return 'Compra creada';
  }
}

function readOrders(): PurchaseOrder[] {
  if (typeof window === 'undefined') return [];

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Array<Partial<PurchaseOrder>>;
    return Array.isArray(parsed) ? parsed.map(normalizeOrder) : [];
  } catch {
    return [];
  }
}

function writeOrders(orders: PurchaseOrder[]) {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(orders));
}

function normalizeOrder(order: Partial<PurchaseOrder>): PurchaseOrder {
  const createdAt = String(order.createdAt ?? nowIso());
  const responsible = String(order.responsible ?? 'Sistema');
  const items = Array.isArray(order.items)
    ? order.items.map((item) => {
        const current = item as Partial<PurchaseItem>;
        const quantity = Number(current.quantity ?? 0);
        const unitCost = Number(current.unitCost ?? 0);
        return {
          id: String(current.id ?? createLocalId('purchase_item')),
          productId: String(current.productId ?? ''),
          productName: String(current.productName ?? ''),
          productSku: String(current.productSku ?? ''),
          quantity,
          unitCost,
          subtotal: Number(current.subtotal ?? quantity * unitCost),
        } satisfies PurchaseItem;
      })
    : [];

  const subtotal = Number(order.subtotal ?? items.reduce((total, item) => total + item.subtotal, 0));
  const total = Number(order.total ?? subtotal);

  return {
    id: String(order.id ?? createLocalId('purchase')),
    purchaseNumber: String(order.purchaseNumber ?? getNextPurchaseNumber()),
    date: String(order.date ?? new Date().toISOString().slice(0, 10)),
    responsible,
    supplier: String(order.supplier ?? ''),
    invoice: String(order.invoice ?? ''),
    status: isValidStatus(order.status) ? order.status : 'pending',
    items,
    subtotal,
    total,
    productCount: Number(order.productCount ?? items.reduce((sum, item) => sum + item.quantity, 0)),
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

function normalizeHistory(history: unknown, responsible: string, createdAt: string): PurchaseEvent[] {
  if (!Array.isArray(history) || history.length === 0) {
    return [
      {
        id: createLocalId('purchase_event'),
        createdAt,
        user: responsible,
        action: 'Compra creada',
      },
    ];
  }

  return history.map((entry) => {
    const event = entry as Partial<PurchaseEvent>;
    return {
      id: String(event.id ?? createLocalId('purchase_event')),
      createdAt: String(event.createdAt ?? createdAt),
      user: String(event.user ?? responsible),
      action: String(event.action ?? 'Compra actualizada'),
    };
  });
}

function isValidStatus(status: unknown): status is PurchaseStatus {
  return status === 'pending' || status === 'received' || status === 'cancelled';
}