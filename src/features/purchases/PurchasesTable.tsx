import { Eye } from 'lucide-react';
import type { PurchaseOrder } from '@/features/purchases/purchasesRepository';
import { getPurchaseStatusMeta } from '@/features/purchases/purchasesStatus';

type Props = {
  orders: PurchaseOrder[];
  onView: (order: PurchaseOrder) => void;
};

export default function PurchasesTable({ orders, onView }: Props) {
  return (
    <div className="product-table-wrapper">
      <table className="product-table mobile-records-table purchases-table">
        <thead>
          <tr>
            <th>Número</th>
            <th>Fecha</th>
            <th>Proveedor</th>
            <th>Productos</th>
            <th>Total</th>
            <th>Estado</th>
            <th>Responsable</th>
            <th>Acciones</th>
          </tr>
        </thead>
        <tbody>
          {orders.map((order) => {
            const status = getPurchaseStatusMeta(order.status);

            return (
              <tr key={order.id} className="product-table-row">
                <td className="record-main" data-label="Compra">
                  <strong>{order.purchaseNumber}</strong>
                  <div className="table-secondary-text">{order.invoice ? `Factura ${order.invoice}` : 'Sin factura'}</div>
                </td>
                <td data-label="Fecha">{formatDate(order.date)}</td>
                <td data-label="Proveedor">{order.supplier}</td>
                <td data-label="Productos">{order.productCount}</td>
                <td data-label="Total">{formatMoney(order.total)}</td>
                <td data-label="Estado">
                  <span className={`badge ${status.badgeClassName}`}>{status.label}</span>
                </td>
                <td data-label="Responsable">{order.responsible}</td>
                <td className="record-actions product-actions" data-label="Acciones">
                  <button type="button" className="icon-button" title="Ver" onClick={() => onView(order)}>
                    <Eye size={16} />
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function formatDate(value: string) {
  if (!value) return '-';
  return new Date(`${value}T12:00:00`).toLocaleDateString('es-AR');
}

function formatMoney(value: number) {
  return `$${value.toLocaleString('es-AR', { maximumFractionDigits: 2 })}`;
}
