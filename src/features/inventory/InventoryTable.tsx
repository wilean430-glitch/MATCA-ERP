import { Eye, ImageIcon } from 'lucide-react';
import type { Product } from '@/domain/products/types';
import { getInventoryNumbers, getInventoryStatus } from '@/features/inventory/inventoryStatus';

type Props = {
  products: Product[];
  onView: (product: Product) => void;
};

export default function InventoryTable({ products, onView }: Props) {
  return (
    <div className="product-table-wrapper">
      <table className="product-table inventory-table">
        <thead>
          <tr>
            <th>Foto</th>
            <th>Producto</th>
            <th>SKU</th>
            <th>Categoría</th>
            <th>Marca</th>
            <th>Stock actual</th>
            <th>Stock mínimo</th>
            <th>Costo promedio</th>
            <th>Valor inventario</th>
            <th>Estado</th>
            <th>Acciones</th>
          </tr>
        </thead>
        <tbody>
          {products.map((product) => {
            const status = getInventoryStatus(product);
            const metrics = getInventoryNumbers(product);

            return (
              <tr key={product.id} className="product-table-row">
                <td>
                  {product.photo_path ? (
                    <img src={product.photo_path} alt={product.name} className="product-image" />
                  ) : (
                    <div className="product-image placeholder">
                      <ImageIcon size={18} />
                    </div>
                  )}
                </td>
                <td>
                  <strong>{product.name}</strong>
                </td>
                <td>{product.sku}</td>
                <td>{product.category ?? '-'}</td>
                <td>{product.brand ?? '-'}</td>
                <td>{metrics.stock}</td>
                <td>{metrics.minimum}</td>
                <td>{formatCurrency(metrics.averageCost)}</td>
                <td>{formatCurrency(metrics.inventoryValue)}</td>
                <td>
                  <span className={`badge ${status.badgeClassName}`}>{status.label}</span>
                </td>
                <td className="product-actions">
                  <button type="button" className="icon-button" title="Ver" onClick={() => onView(product)}>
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

function formatCurrency(value: number) {
  return `$${value.toLocaleString('es-AR', { maximumFractionDigits: 2 })}`;
}