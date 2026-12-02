import { Edit3, Eye, ImageIcon, Power, PowerOff } from 'lucide-react';
import type { Product } from '@/domain/products/types';
import type { ProductItemType } from '@/features/products/productTypes';

type Props = {
  products: Product[];
  onEdit: (p: Product) => void;
  onView: (p: Product) => void;
  onToggleActive: (id: string, active: boolean) => void;
  viewType?: ProductItemType;
  busy?: boolean;
};

export default function ProductTable({ products, onEdit, onView, onToggleActive, viewType = 'PRODUCTO_TERMINADO', busy = false }: Props) {
  const isRawView = viewType === 'MATERIA_PRIMA';

  return (
    <>
      <div className="product-table-wrapper">
        <table className="product-table">
          <thead>
            {isRawView ? (
              <tr>
                <th>Nombre</th>
                <th>SKU</th>
                <th>Categoria</th>
                <th>Unidad</th>
                <th>Costo</th>
                <th>Stock</th>
                <th>Stock minimo</th>
                <th>Estado</th>
                <th>Acciones</th>
              </tr>
            ) : (
              <tr>
                <th>Foto</th>
                <th>Nombre</th>
                <th>SKU</th>
                <th>Codigo interno</th>
                <th>Categoria</th>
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
                    <ProductImage product={product} />
                  </td>
                ) : null}
                <td>
                  <strong>{product.name}</strong>
                </td>
                <td>{product.sku}</td>
                <td>{product.category ?? '-'}</td>
                {isRawView ? <td>{product.unit ?? '-'}</td> : <td>{product.internal_code ?? '-'}</td>}
                {isRawView ? <td>{formatMoney(product.cost_price)}</td> : <td>{product.brand ?? '-'}</td>}
                {isRawView ? null : <td>{formatMoney(product.sale_price)}</td>}
                <td>{product.current_stock ?? '-'}</td>
                {isRawView ? <td>{product.minimum_stock ?? '-'}</td> : null}
                <td>
                  <ProductStatus active={product.is_active} />
                </td>
                <td className="product-actions">
                  <ProductActions product={product} onEdit={onEdit} onView={onView} onToggleActive={onToggleActive} busy={busy} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="product-mobile-list">
        {products.map((product) => (
          <article key={product.id} className="product-mobile-card">
            <div className="product-mobile-card-header">
              <ProductImage product={product} />
              <div className="product-mobile-title">
                <strong>{product.name}</strong>
                <span>SKU: {product.sku || '-'}</span>
                <span>Codigo: {product.internal_code || '-'}</span>
              </div>
              <ProductStatus active={product.is_active} />
            </div>

            <div className="product-mobile-meta">
              <ProductMobileField label="Categoria" value={product.category ?? '-'} />
              <ProductMobileField label={isRawView ? 'Unidad' : 'Marca'} value={isRawView ? product.unit ?? '-' : product.brand ?? '-'} />
              <ProductMobileField label={isRawView ? 'Costo' : 'Precio'} value={formatMoney(isRawView ? product.cost_price : product.sale_price)} />
              <ProductMobileField label="Stock" value={String(product.current_stock ?? '-')} />
            </div>

            <div className="product-mobile-actions">
              <ProductActions product={product} onEdit={onEdit} onView={onView} onToggleActive={onToggleActive} busy={busy} />
            </div>
          </article>
        ))}
      </div>
    </>
  );
}

function ProductImage({ product }: { product: Product }) {
  return product.photo_path ? (
    <img src={product.photo_path} alt={product.name} className="product-image" />
  ) : (
    <div className="product-image placeholder">
      <ImageIcon size={18} />
    </div>
  );
}

function ProductStatus({ active }: { active?: boolean | null }) {
  return (
    <span className={`badge ${active !== false ? 'badge-success' : 'badge-muted'}`}>
      {active !== false ? 'Activo' : 'Inactivo'}
    </span>
  );
}

function ProductActions({
  product,
  onEdit,
  onView,
  onToggleActive,
  busy,
}: {
  product: Product;
  onEdit: (p: Product) => void;
  onView: (p: Product) => void;
  onToggleActive: (id: string, active: boolean) => void;
  busy: boolean;
}) {
  return (
    <>
      <button type="button" className="icon-button" title="Ver" aria-label={`Ver ${product.name}`} onClick={() => onView(product)}>
        <Eye size={16} />
      </button>
      <button type="button" className="icon-button" title="Editar" aria-label={`Editar ${product.name}`} onClick={() => onEdit(product)}>
        <Edit3 size={16} />
      </button>
      <button
        type="button"
        className="button-secondary product-status-action"
        disabled={busy}
        title={product.is_active !== false ? 'Inactivar producto' : 'Activar producto'}
        aria-label={`${product.is_active !== false ? 'Inactivar' : 'Activar'} ${product.name}`}
        onClick={() => onToggleActive(product.id!, product.is_active === false)}
      >
        {product.is_active !== false ? <PowerOff size={16} /> : <Power size={16} />}
        {product.is_active !== false ? 'Inactivar' : 'Activar'}
      </button>
    </>
  );
}

function ProductMobileField({ label, value }: { label: string; value: string }) {
  return (
    <div className="product-mobile-field">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function formatMoney(value?: number | null) {
  return value != null ? `$${value}` : '-';
}
