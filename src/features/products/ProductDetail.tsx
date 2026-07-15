import React from 'react';
import type { Product } from '@/domain/products/types';

type Props = {
  product: Product | null;
};

export default function ProductDetail({ product }: Props) {
  if (!product) return <div>No hay producto seleccionado.</div>;

  return (
    <div style={{ background: '#fff', padding: 16, borderRadius: 8 }}>
      <h3>{product.name}</h3>
      <p>SKU: {product.sku}</p>
      <p>Categoría: {product.category ?? '-'}</p>
      <p>Marca: {product.brand ?? '-'}</p>
      <p>Precio: {product.sale_price ?? '-'}</p>
      <p>Stock actual (compatibilidad): {product.current_stock ?? '-'}</p>
      <p>Descripción: {product.description ?? '-'}</p>
    </div>
  );
}
