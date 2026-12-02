import type { PurchaseStatus } from '@/features/purchases/purchasesRepository';

export type PurchaseStatusMeta = {
  label: string;
  badgeClassName: string;
};

export const purchaseStatusOptions: Array<{ value: PurchaseStatus | 'all'; label: string }> = [
  { value: 'all', label: 'Todos' },
  { value: 'pending', label: 'Pendiente' },
  { value: 'received', label: 'Recibida' },
  { value: 'cancelled', label: 'Cancelada' },
];

export function getPurchaseStatusMeta(status: PurchaseStatus): PurchaseStatusMeta {
  switch (status) {
    case 'received':
      return { label: 'Recibida', badgeClassName: 'badge-success' };
    case 'cancelled':
      return { label: 'Cancelada', badgeClassName: 'badge-danger' };
    case 'pending':
    default:
      return { label: 'Pendiente', badgeClassName: 'badge-warning' };
  }
}