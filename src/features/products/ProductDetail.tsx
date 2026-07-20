import { ArrowRight, Box, Tag, Watch } from 'lucide-react';
import type { Product } from '@/domain/products/types';
import { getTypeCopy, resolveProductType } from '@/features/products/productTypes';

type Props = {
  product: Product | null;
};

export default function ProductDetail({ product }: Props) {
  if (!product) return <div className="product-detail-empty">Selecciona un producto para ver el detalle.</div>;

  const typeCopy = getTypeCopy(resolveProductType(product));

  return (
    <div className="product-detail-card-inner">
      <div className="product-detail-image-panel">
        {product.photo_path ? (
          <img src={product.photo_path} alt={product.name} className="product-detail-image" />
        ) : (
          <div className="product-detail-image placeholder">
            <Box size={36} />
          </div>
        )}
      </div>

      <div className="product-detail-main">
        <div className="product-detail-header">
          <div>
            <p className="badge badge-pill">{product.is_active ? 'Activo' : 'Inactivo'}</p>
            <h3>{product.name}</h3>
            <p className="product-detail-subtitle">SKU {product.sku} · {product.category ?? 'Sin categoría'}</p>
          </div>
        </div>

        <div className="product-detail-grid">
          <div className="detail-row">
            <span>SKU</span>
            <strong>{product.sku}</strong>
          </div>
          <div className="detail-row">
            <span>Código interno</span>
            <strong>{product.internal_code ?? '-'}</strong>
          </div>
          <div className="detail-row">
            <span>Código de barras</span>
            <strong>{product.barcode ?? '-'}</strong>
          </div>
          <div className="detail-row">
            <span>Categoría</span>
            <strong>{product.category ?? '-'}</strong>
          </div>
          <div className="detail-row">
            <span>Marca</span>
            <strong>{product.brand ?? '-'}</strong>
          </div>
          <div className="detail-row">
            <span>Precio costo</span>
            <strong>${product.cost_price ?? '-'}</strong>
          </div>
          <div className="detail-row">
            <span>Precio venta</span>
            <strong>${product.sale_price ?? '-'}</strong>
          </div>
          <div className="detail-row">
            <span>IVA</span>
            <strong>{product.iva_percent ?? '-'}%</strong>
          </div>
          <div className="detail-row">
            <span>Stock actual</span>
            <strong>{product.current_stock ?? '-'}</strong>
          </div>
          <div className="detail-row">
            <span>Stock máximo</span>
            <strong>{product.stock_max ?? '-'}</strong>
          </div>
          <div className="detail-row">
            <span>Stock mínimo</span>
            <strong>{product.minimum_stock ?? '-'}</strong>
          </div>
          <div className="detail-row">
            <span>Producto de producción</span>
            <strong>{product.is_production ? 'Sí' : 'No'}</strong>
          </div>
          <div className="detail-row">
            <span>Tipo</span>
            <strong>{typeCopy.title}</strong>
          </div>
          <div className="detail-row">
            <span>Permite venta</span>
            <strong>{product.is_sellable === false ? 'No' : 'Sí'}</strong>
          </div>
          <div className="detail-row">
            <span>Peso</span>
            <strong>{product.weight ?? '-'}</strong>
          </div>
        </div>

        <div className="product-detail-description">
          <div className="detail-heading">
            <Tag size={16} /> Descripción
          </div>
          <p>{product.description ?? 'Sin descripción disponible.'}</p>
        </div>

        <div className="product-detail-footer">
          <span className="product-attribute">
            <Watch size={16} /> Inventario actualizado
          </span>
          <span className="product-attribute">
            <ArrowRight size={16} /> {product.unit ?? 'Unidad no definida'}
          </span>
        </div>
      </div>
    </div>
  );
}
