import React from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ProductCreateSchema, ProductCreate } from '@/domain/products/types';

type Props = {
  defaultValues?: Partial<ProductCreate>;
  onSubmit: (values: ProductCreate) => Promise<void> | void;
  submitting?: boolean;
};

export default function ProductForm({ defaultValues = {}, onSubmit, submitting = false }: Props) {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<ProductCreate>({ resolver: zodResolver(ProductCreateSchema), defaultValues: defaultValues as any });

  return (
    <form onSubmit={handleSubmit(onSubmit)}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: 12 }}>
        <div>
          <label>SKU</label>
          <input {...register('sku')} />
          {errors.sku && <div style={{ color: 'red' }}>{errors.sku.message}</div>}
        </div>

        <div>
          <label>Nombre</label>
          <input {...register('name')} />
          {errors.name && <div style={{ color: 'red' }}>{errors.name.message}</div>}
        </div>

        <div>
          <label>Sabor</label>
          <input {...register('flavor')} />
        </div>

        <div>
          <label>Presentación</label>
          <input {...register('presentation')} />
        </div>

        <div>
          <label>Barcode</label>
          <input {...register('barcode')} />
        </div>

        <div>
          <label>Categoría</label>
          <input {...register('category')} />
        </div>

        <div>
          <label>Marca</label>
          <input {...register('brand')} />
        </div>

        <div>
          <label>Unidad</label>
          <input {...register('unit')} />
        </div>

        <div>
          <label>Peso</label>
          <input type="number" step="any" {...register('weight', { valueAsNumber: true })} />
        </div>

        <div>
          <label>Precio venta</label>
          <input type="number" step="any" {...register('sale_price', { valueAsNumber: true })} />
        </div>

        <div>
          <label>Stock mínimo</label>
          <input type="number" {...register('minimum_stock', { valueAsNumber: true })} />
        </div>

        <div>
          <label>Stock máximo</label>
          <input type="number" {...register('stock_max', { valueAsNumber: true })} />
        </div>
      </div>

      <div style={{ marginTop: 12 }}>
        <button type="submit" disabled={submitting} style={{ padding: '8px 12px' }}>
          {submitting ? 'Guardando…' : 'Guardar'}
        </button>
      </div>
    </form>
  );
}
