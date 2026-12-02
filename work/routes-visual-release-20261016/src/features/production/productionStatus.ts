import type { ProductionOrderStatus } from '@/features/production/productionRepository';

export type ProductionStatusMeta = {
  label: string;
  badgeClassName: string;
};

export const productionStatusOptions: Array<{ value: ProductionOrderStatus | 'all'; label: string }> = [
  { value: 'all', label: 'Todos' },
  { value: 'pending', label: 'Pendiente' },
  { value: 'in_progress', label: 'En proceso' },
  { value: 'completed', label: 'Finalizada' },
  { value: 'cancelled', label: 'Cancelada' },
];

export function getProductionStatusMeta(status: ProductionOrderStatus): ProductionStatusMeta {
  switch (status) {
    case 'in_progress':
      return { label: 'En proceso', badgeClassName: 'badge-edit' };
    case 'completed':
      return { label: 'Finalizada', badgeClassName: 'badge-success' };
    case 'cancelled':
      return { label: 'Cancelada', badgeClassName: 'badge-danger' };
    case 'pending':
    default:
      return { label: 'Pendiente', badgeClassName: 'badge-warning' };
  }
}