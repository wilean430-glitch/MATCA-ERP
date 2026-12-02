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
      <table className="product-table production-table">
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
                <td>{order.orderNumber}</td>
                <td>{formatDate(order.date)}</td>
                <td>
                  <strong>{order.productName}</strong>
                  <div className="table-secondary-text">SKU {order.productSku || '-'}</div>
                </td>
                <td>{order.quantity}</td>
                <td>{status.label}</td>
                <td>
                  <span className={`badge ${status.badgeClassName}`}>{status.label}</span>
                </td>
                <td>{order.responsible}</td>
                <td className="product-actions">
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