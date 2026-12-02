import { Eye } from 'lucide-react';
import { getProductionStatusMeta } from '@/features/production/productionStatus';
import type { ProductionOrder } from '@/features/production/productionRepository';

type Props = {
  orders: ProductionOrder[];
  onView: (order: ProductionOrder) => void;
};

export default function ProductionTable({ orders, onView }: Props) {
  return (
    <div className="product-table-wrapper">
      <table className="product-table mobile-records-table production-table">
        <thead>
          <tr>
            <th>Número</th>
            <th>Fecha</th>
            <th>Producto</th>
            <th>Cantidad</th>
            <th>Estado</th>
            <th>Progreso</th>
            <th>Responsable</th>
            <th>Acciones</th>
          </tr>
        </thead>
        <tbody>
          {orders.map((order) => {
            const status = getProductionStatusMeta(order.status);

            return (
              <tr key={order.id} className="product-table-row">
                <td data-label="Orden">{order.orderNumber}</td>
                <td data-label="Fecha">{formatDate(order.date)}</td>
                <td className="record-main" data-label="Producto">
                  <strong>{order.productName}</strong>
                  <div className="table-secondary-text">SKU {order.productSku || '-'}</div>
                </td>
                <td data-label="Cantidad">{order.quantity}</td>
                <td className="record-duplicate" data-label="Estado">{status.label}</td>
                <td data-label="Avance">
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
