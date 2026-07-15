import React from 'react';
import type { Product } from '@/domain/products/types';

type Props = {
  products: Product[];
  onEdit: (p: Product) => void;
  onToggleActive: (id: string, active: boolean) => void;
};

export default function ProductTable({ products, onEdit, onToggleActive }: Props) {
  return (
    <div style={{ background: '#fff', borderRadius: 8, overflow: 'hidden' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr style={{ background: '#f8fafc' }}>
            <th style={{ textAlign: 'left', padding: 12 }}>SKU</th>
            <th style={{ textAlign: 'left', padding: 12 }}>Nombre</th>
            <th style={{ textAlign: 'left', padding: 12 }}>Categoría</th>
            <th style={{ textAlign: 'left', padding: 12 }}>Precio</th>
            <th style={{ textAlign: 'left', padding: 12 }}>Estado</th>
            <th style={{ textAlign: 'left', padding: 12 }}>Acciones</th>
          </tr>
        </thead>
        <tbody>
          {products.map((p) => (
            <tr key={p.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
              <td style={{ padding: 12 }}>{p.sku}</td>
              <td style={{ padding: 12 }}><strong>{p.name}</strong></td>
              <td style={{ padding: 12 }}>{p.category ?? '-'}</td>
              <td style={{ padding: 12 }}>{p.sale_price ?? '-'}</td>
              <td style={{ padding: 12 }}>
                <span style={{ padding: '6px 12px', borderRadius: 999, background: p.is_active ? '#dcfce7' : '#fee2e2' }}>
                  {p.is_active ? 'Activo' : 'Inactivo'}
                </span>
              </td>
              <td style={{ padding: 12 }}>
                <button onClick={() => onEdit(p)} style={{ marginRight: 8 }}>Editar</button>
                <button onClick={() => onToggleActive(p.id!, !p.is_active)}>{p.is_active ? 'Desactivar' : 'Activar'}</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
