import { CheckCircle2, Edit3, Eye, ImageIcon, Slash } from 'lucide-react';
import type { Product } from '@/domain/products/types';
import type { ProductItemType } from '@/features/products/productTypes';

type Props = {
  products: Product[];
  onEdit: (p: Product) => void;
  onView: (p: Product) => void;
  onToggleActive: (id: string, active: boolean) => void;
  viewType?: ProductItemType;
};

export default function ProductTable({ products, onEdit, onView, onToggleActive, viewType = 'PRODUCTO_TERMINADO' }: Props) {
  const isRawView = viewType === 'MATERIA_PRIMA';

  return (
    <div className="product-table-wrapper">
      <table className="product-table">
        <thead>
          {isRawView ? (
            <tr>
              <th>Nombre</th>
              <th>SKU</th>
              <th>Categoría</th>
              <th>Unidad</th>
              <th>Costo</th>
              <th>Stock</th>
              <th>Stock mínimo</th>
              <th>Estado</th>
              <th>Acciones</th>
            </tr>
          ) : (
            <tr>
              <th>Foto</th>
              <th>Nombre</th>
              <th>SKU</th>
              <th>Código interno</th>
              <th>Categoría</th>
              <th>Marca</th>
              <th>Precio</th>
              <th>Stock</th>
              <th>Estado</th>
              <th>Acciones</th>
            </tr>
          )}
        </thead>
        <tbody>
          {products.map((product) => (
            <tr key={product.id} className="product-table-row">
              {!isRawView ? (
                <td>
                  {product.photo_path ? (
                    <img src={product.photo_path} alt={product.name} className="product-image" />
                  ) : (
                    <div className="product-image placeholder">
                      <ImageIcon size={18} />
                    </div>
                  )}
                </td>
              ) : null}
              <td>
                <strong>{product.name}</strong>
              </td>
              <td>{product.sku}</td>
              <td>{product.category ?? '-'}</td>
              {isRawView ? <td>{product.unit ?? '-'}</td> : <td>{product.internal_code ?? '-'}</td>}
              {isRawView ? <td>{product.cost_price != null ? `$${product.cost_price}` : '-'}</td> : <td>{product.brand ?? '-'}</td>}
              {isRawView ? null : <td>{product.sale_price != null ? `$${product.sale_price}` : '-'}</td>}
              <td>{product.current_stock ?? '-'}</td>
              {isRawView ? <td>{product.minimum_stock ?? '-'}</td> : null}
              <td>
                <span className={`badge ${product.is_active ? 'badge-success' : 'badge-muted'}`}>
                  {product.is_active ? 'Activo' : 'Inactivo'}
                </span>
              </td>
              <td className="product-actions">
                <button type="button" className="icon-button" title="Ver" onClick={() => onView(product)}>
                  <Eye size={16} />
                </button>
                <button type="button" className="icon-button" title="Editar" onClick={() => onEdit(product)}>
                  <Edit3 size={16} />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  title={product.is_active ? 'Desactivar' : 'Activar'}
                  onClick={() => onToggleActive(product.id!, !product.is_active)}
                >
                  {product.is_active ? <Slash size={16} /> : <CheckCircle2 size={16} />}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
