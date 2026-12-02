import type { Product } from '@/domain/products/types';

export type InventoryStatusKey = 'normal' | 'low' | 'out';

export type InventoryStatusMeta = {
  key: InventoryStatusKey;
  label: 'Normal' | 'Bajo stock' | 'Agotado';
  badgeClassName: string;
};

export function getInventoryNumbers(product: Product) {
  const stock = Number(product.current_stock ?? 0);
  const minimum = Number(product.minimum_stock ?? 0);
  const averageCost = Number(product.cost_price ?? 0);
  const inventoryValue = stock * averageCost;

  return {
    stock,
    minimum,
    averageCost,
    inventoryValue,
  };
}

export function getInventoryStatus(product: Product): InventoryStatusMeta {
  const { stock, minimum } = getInventoryNumbers(product);

  if (stock <= 0) {
    return { key: 'out', label: 'Agotado', badgeClassName: 'badge-danger' };
  }

  if (stock <= minimum) {
    return { key: 'low', label: 'Bajo stock', badgeClassName: 'badge-warning' };
  }

  return { key: 'normal', label: 'Normal', badgeClassName: 'badge-success' };
}