import {
  cancelSaleAndConvertVisitToNoSale,
  evaluateProductChange,
  evaluateRemissionGeneration,
  evaluateSaleEdit,
  shouldReturnedProductReenterSellerInventory,
  type CambioProducto,
  type DomainValidationResult,
  type InventarioVendedorItem,
  type Remision,
  type Venta,
  type VentaItem,
  type VisitaTienda,
} from '@/domain/seller-operation';
import { createLocalId, nowIso } from '@/lib/offline/offlineTypes';

export type SaleDraftItem = {
  productId: string;
  productName: string;
  quantity: number;
  unitPrice: number;
};

export type ChangeDraftItem = {
  productId: string;
  productName: string;
  quantity: number;
};

export type ChangeReasonOption = 'CAMBIO_SABOR' | 'PRODUCTO_DANADO' | 'PRODUCTO_VENCIDO';

export type ChangeDraft = {
  id: string;
  reason: ChangeReasonOption | null;
  receivedItems: ChangeDraftItem[];
  deliveredItems: ChangeDraftItem[];
};

export type RemissionDraft = {
  remission: Remision;
  sale: Venta;
  changes: CambioProducto[];
  totals: {
    pieces: number;
    saleTotal: number;
    changedReceived: number;
    changedDelivered: number;
  };
};

export function filterSellableProducts(products: Record<string, unknown>[]) {
  return products.filter(isSellableProduct);
}

export function isSellableProduct(product: Record<string, unknown>) {
  if (product.is_active === false || product.active === false) return false;
  if (product.is_raw_material === true || product.raw_material === true) return false;
  if (product.is_internal === true || product.internal === true) return false;
  if (typeof product.is_sellable === 'boolean') return product.is_sellable;

  const searchableText = [
    product.name,
    product.sku,
    product.code,
    product.internal_code,
    product.category,
    product.category_name,
    product.product_type,
    product.type,
    product.item_type,
  ].map((value) => normalizeCatalogText(value)).filter(Boolean).join(' ');

  if (!searchableText) return true;

  const blockedTerms = [
    'materia prima',
    'materias primas',
    'raw material',
    'insumo',
    'interno',
    'internal',
    'papa cruda',
    'prueba',
    'test',
  ];

  return !blockedTerms.some((term) => searchableText.includes(term));
}

export function mapInventoryRecords(records: Record<string, unknown>[]): InventarioVendedorItem[] {
  return records.map((record) => ({
    productId: String(record.product_id ?? record.productId ?? ''),
    sellerId: String(record.seller_id ?? record.sellerId ?? ''),
    quantity: Number(record.quantity ?? 0),
  })).filter((item) => item.productId && item.sellerId);
}

function normalizeCatalogText(value: unknown) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export function buildSaleDraftItem(product: Record<string, unknown>, quantity: number): SaleDraftItem {
  return {
    productId: String(product.id ?? product.local_id ?? product.remote_id),
    productName: String(product.name ?? 'Producto'),
    quantity,
    unitPrice: Number(product.sale_price ?? product.price ?? 0),
  };
}

export function mapPersistedSaleItemsToDraft(input: {
  saleItems: Record<string, unknown>[];
  products: Record<string, unknown>[];
}): SaleDraftItem[] {
  return input.saleItems
    .filter(item => !item.deleted_at && !item.superseded_by)
    .map((item) => {
      const productId = String(item.product_id ?? '');
      const product = input.products.find((entry) => String(entry.id ?? entry.local_id ?? entry.remote_id) === productId);
      const quantity = Number(item.quantity ?? 0);
      if (!productId || !Number.isFinite(quantity) || quantity <= 0) return null;

      return {
        productId,
        productName: String(product?.name ?? item.product_name ?? productId),
        quantity,
        unitPrice: Number(item.unit_price ?? product?.sale_price ?? product?.price ?? 0),
      };
    })
    .filter((item): item is SaleDraftItem => Boolean(item));
}

export function upsertSaleDraftItem(items: SaleDraftItem[], nextItem: SaleDraftItem) {
  const existing = items.find((item) => item.productId === nextItem.productId);
  if (!existing) return [nextItem, ...items];

  return [
    { ...existing, quantity: existing.quantity + nextItem.quantity },
    ...items.filter((item) => item.productId !== nextItem.productId),
  ];
}

export function setSaleDraftQuantity(items: SaleDraftItem[], productId: string, quantity: number) {
  if (quantity <= 0) return items.filter((item) => item.productId !== productId);
  return items.map((item) => (item.productId === productId ? { ...item, quantity } : item));
}

export function buildSale(input: {
  saleId: string;
  visitId: string;
  sellerId: string;
  storeId: string;
  items: SaleDraftItem[];
  state?: Venta['state'];
}): Venta {
  const saleItems = input.items.map(toVentaItem);
  const total = saleItems.reduce((sum, item) => sum + item.subtotal, 0);

  return {
    id: input.saleId,
    visitId: input.visitId,
    sellerId: input.sellerId,
    storeId: input.storeId,
    state: input.state ?? 'CONFIRMADA',
    items: saleItems,
    subtotal: total,
    discountTotal: 0,
    total,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
}

export function validateSaleDraft(input: {
  sale: Venta;
  inventory: InventarioVendedorItem[];
}): DomainValidationResult {
  return firstBlockingValidation(evaluateSaleEdit('Vendedor', input.sale, input.inventory, input.sale.items).validations);
}

export function getVisualInventory(input: {
  inventory: InventarioVendedorItem[];
  saleItems: SaleDraftItem[];
  changes: ChangeDraft[];
}) {
  const quantities = new Map(input.inventory.map((item) => [item.productId, item.quantity]));

  for (const item of input.saleItems) {
    quantities.set(item.productId, Number(quantities.get(item.productId) ?? 0) - item.quantity);
  }

  for (const change of input.changes) {
    const domainChange = buildChange({
      change,
      visitId: 'visual',
      sellerId: input.inventory[0]?.sellerId ?? 'seller',
      storeId: 'store',
    });
    for (const item of change.deliveredItems) {
      quantities.set(item.productId, Number(quantities.get(item.productId) ?? 0) - item.quantity);
    }
    if (shouldReturnedProductReenterSellerInventory(domainChange)) {
      for (const item of change.receivedItems) {
        quantities.set(item.productId, Number(quantities.get(item.productId) ?? 0) + item.quantity);
      }
    }
  }

  return quantities;
}

export function buildChange(input: {
  change: ChangeDraft;
  visitId: string;
  sellerId: string;
  storeId: string;
}): CambioProducto {
  return {
    id: input.change.id,
    visitId: input.visitId,
    sellerId: input.sellerId,
    storeId: input.storeId,
    state: 'CONFIRMADO',
    reason: input.change.reason,
    receivedItems: input.change.receivedItems.map((item) => ({ productId: item.productId, quantity: item.quantity })),
    deliveredItems: input.change.deliveredItems.map((item) => ({ productId: item.productId, quantity: item.quantity })),
    createdAt: nowIso(),
  };
}

export function validateChangeDraft(input: {
  change: CambioProducto;
  inventory: InventarioVendedorItem[];
}): DomainValidationResult {
  const changeDecision = evaluateProductChange('Vendedor', input.change);
  const blocking = firstBlockingValidation(changeDecision.validations);
  if (!blocking.allowed) return blocking;

  const deliveredSale = buildSale({
    saleId: createLocalId('change_inventory_check'),
    visitId: input.change.visitId,
    sellerId: input.change.sellerId,
    storeId: input.change.storeId,
    items: input.change.deliveredItems.map((item) => ({
      productId: item.productId,
      productName: item.productId,
      quantity: item.quantity,
      unitPrice: 0,
    })),
  });
  return firstBlockingValidation(evaluateSaleEdit('Vendedor', deliveredSale, input.inventory, deliveredSale.items).validations);
}

export function buildAutomaticRemission(input: {
  remissionId: string;
  sale: Venta;
  changes: CambioProducto[];
}): RemissionDraft {
  const remission: Remision = {
    id: input.remissionId,
    visitId: input.sale.visitId,
    state: 'GENERADA',
    printCount: 0,
    generatedAt: nowIso(),
    contentHash: JSON.stringify({
      sale: input.sale.items,
      changes: input.changes.map((change) => ({
        reason: change.reason,
        receivedItems: change.receivedItems,
        deliveredItems: change.deliveredItems,
      })),
      total: input.sale.total,
    }),
  };
  const validation = firstBlockingValidation(evaluateRemissionGeneration('Vendedor', remission, input.sale).validations);
  const safeRemission = validation.allowed ? remission : { ...remission, state: 'NO_GENERADA' as const };

  return {
    remission: safeRemission,
    sale: input.sale,
    changes: input.changes,
    totals: {
      pieces: input.sale.items.reduce((sum, item) => sum + item.quantity, 0),
      saleTotal: input.sale.total,
      changedReceived: input.changes.flatMap((change) => change.receivedItems).reduce((sum, item) => sum + item.quantity, 0),
      changedDelivered: input.changes.flatMap((change) => change.deliveredItems).reduce((sum, item) => sum + item.quantity, 0),
    },
  };
}

export function cancelSaleThroughDomain(input: {
  sale: Venta;
  visit: VisitaTienda;
  reason: string;
  userId: string;
}) {
  return cancelSaleAndConvertVisitToNoSale({
    sale: input.sale,
    visit: input.visit,
    reason: input.reason,
    actor: {
      userId: input.userId,
      role: 'Vendedor',
      occurredAt: nowIso(),
      location: null,
      device: typeof navigator === 'undefined' ? null : { platform: navigator.userAgent },
    },
    createId: () => createLocalId('domain'),
  });
}

export function createEmptyChangeDraft(): ChangeDraft {
  return {
    id: createLocalId('change'),
    reason: null,
    receivedItems: [],
    deliveredItems: [],
  };
}

function toVentaItem(item: SaleDraftItem): VentaItem {
  return {
    productId: item.productId,
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    discountAmount: 0,
    subtotal: item.quantity * item.unitPrice,
  };
}

function firstBlockingValidation(results: DomainValidationResult[]): DomainValidationResult {
  return results.find((result) => !result.allowed) ?? { allowed: true, code: 'OK', message: 'Operacion permitida', blocking: false };
}
