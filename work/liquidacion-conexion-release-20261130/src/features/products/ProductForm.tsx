import { useEffect } from 'react';
import { Box, Boxes, Factory, ImageIcon, PackageCheck, ShoppingBag, Tag, Wallet } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ProductCreateSchema, ProductCreate, type ProductCreateInput } from '@/domain/products/types';
import { getTypeCopy, RAW_MATERIAL_UNIT_OPTIONS, type ProductItemType } from '@/features/products/productTypes';

type ProductFormValues = ProductCreateInput;

type Props = {
  defaultValues?: Partial<ProductCreate>;
  onSubmit: (values: ProductCreate) => Promise<void> | void;
  submitting?: boolean;
  mode?: 'create' | 'edit';
  articleType?: ProductItemType;
  submitLabel?: string;
  cancelLabel?: string;
  onCancel?: () => void;
};

export default function ProductForm({
  defaultValues = {},
  onSubmit,
  submitting = false,
  mode = 'create',
  articleType = 'PRODUCTO_TERMINADO',
  submitLabel = 'Guardar producto',
  cancelLabel = 'Cancelar',
  onCancel,
}: Props) {
  const {
    register,
    handleSubmit,
    reset,
    watch,
    formState: { errors },
  } = useForm<ProductFormValues, unknown, ProductCreate>({
    resolver: zodResolver(ProductCreateSchema),
    defaultValues,
  });

  const photoPath = String(watch('photo_path') ?? '');
  const productionEnabled = watch('is_production');
  const sellable = watch('is_sellable');
  const isRawMaterial = watch('is_raw_material');
  const itemType = watch('item_type');
  const currentUnit = String(watch('unit') ?? '');
  const typeCopy = getTypeCopy(articleType);
  const hasCustomUnit = Boolean(currentUnit && !RAW_MATERIAL_UNIT_OPTIONS.includes(currentUnit as any));

  useEffect(() => {
    reset(defaultValues);
  }, [defaultValues, reset]);

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="product-form">
      <div className="form-section">
        <div className="section-heading">
          <span>
            <Tag size={16} /> Información general
          </span>
        </div>
        <div className="form-grid">
          <div className="input-group full-width product-photo-field">
            <span>Foto</span>
            <div className="product-photo-input-row">
              <input {...register('photo_path')} placeholder="https://..." />
              <div className="product-photo-preview">
                {photoPath ? (
                  <img src={photoPath} alt="Vista previa del producto" className="product-photo-preview-image" />
                ) : (
                  <div className="product-photo-preview-empty">
                    <ImageIcon size={18} /> Sin imagen
                  </div>
                )}
              </div>
            </div>
          </div>
          <label className="input-group">
            <span>SKU</span>
            <input {...register('sku')} />
            {errors.sku && <span className="field-error">{errors.sku.message}</span>}
          </label>
          <label className="input-group">
            <span>Nombre</span>
            <input {...register('name')} />
            {errors.name && <span className="field-error">{errors.name.message}</span>}
          </label>
          <label className="input-group">
            <span>Código interno</span>
            <input {...register('internal_code')} />
          </label>
          <label className="input-group">
            <span>Barcode</span>
            <input {...register('barcode')} />
          </label>
          <label className="input-group">
            <span>Categoría</span>
            <input {...register('category')} />
          </label>
          <label className="input-group">
            <span>Marca</span>
            <input {...register('brand')} />
          </label>
          <label className="input-group">
            <span>Sabor</span>
            <input {...register('flavor')} />
          </label>
          <label className="input-group">
            <span>Presentación</span>
            <input {...register('presentation')} placeholder="Ejemplo: Bolsa 50 g" />
          </label>
          <label className="input-group full-width">
            <span>{articleType === 'MATERIA_PRIMA' ? 'Observaciones' : 'Información adicional'}</span>
            <textarea {...register('description')} rows={4} />
          </label>
        </div>
      </div>

      <div className="form-section">
        <div className="section-heading">
          <span>
            <Wallet size={16} /> Información comercial
          </span>
        </div>
        <div className="form-grid">
          <label className="input-group">
            <span>Precio costo</span>
            <input type="number" step="any" {...register('cost_price', { valueAsNumber: true })} />
            {errors.cost_price && <span className="field-error">{errors.cost_price.message}</span>}
          </label>
          <label className="input-group">
            <span>Precio venta</span>
            <input type="number" step="any" {...register('sale_price', { valueAsNumber: true })} />
            {errors.sale_price && <span className="field-error">{errors.sale_price.message}</span>}
          </label>
          <label className="input-group">
            <span>IVA %</span>
            <input type="number" step="any" {...register('iva_percent', { valueAsNumber: true })} />
            {errors.iva_percent && <span className="field-error">{errors.iva_percent.message}</span>}
          </label>
          <label className="input-group">
            <span>Unidad</span>
            {articleType === 'MATERIA_PRIMA' ? (
              <select {...register('unit')}>
                <option value="">Seleccionar unidad</option>
                {RAW_MATERIAL_UNIT_OPTIONS.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
                {hasCustomUnit ? <option value={currentUnit ?? ''}>{currentUnit}</option> : null}
              </select>
            ) : (
              <input {...register('unit')} />
            )}
          </label>
          <label className="input-group">
            <span>Peso</span>
            <input type="number" step="any" {...register('weight', { valueAsNumber: true })} />
            {errors.weight && <span className="field-error">{errors.weight.message}</span>}
          </label>
          <label className="input-group">
            <span>Tamaño (gramos)</span>
            <input type="number" step="any" {...register('size_grams', { valueAsNumber: true })} />
            {errors.size_grams && <span className="field-error">{errors.size_grams.message}</span>}
          </label>
        </div>
      </div>

      <div className="form-section">
        <div className="section-heading">
          <span>
            <Boxes size={16} /> Inventario
          </span>
        </div>
        <div className="form-grid">
          <label className="input-group">
            <span>Stock actual</span>
            <input type="number" {...register('current_stock', { valueAsNumber: true })} />
            {errors.current_stock && <span className="field-error">{errors.current_stock.message}</span>}
          </label>
          <label className="input-group">
            <span>Stock mínimo</span>
            <input type="number" {...register('minimum_stock', { valueAsNumber: true })} />
            {errors.minimum_stock && <span className="field-error">{errors.minimum_stock.message}</span>}
          </label>
          <label className="input-group">
            <span>Stock máximo</span>
            <input type="number" {...register('stock_max', { valueAsNumber: true })} />
            {errors.stock_max && <span className="field-error">{errors.stock_max.message}</span>}
          </label>
        </div>
      </div>

      <div className="form-section">
        <div className="section-heading">
          <span>
            <Factory size={16} /> Producción
          </span>
        </div>
        <div className="form-grid form-grid-small">
          <label className="checkbox-group">
            <input type="checkbox" {...register('is_production')} />
            <span>Participa en producción</span>
          </label>
          <label className="checkbox-group">
            <input type="checkbox" {...register('is_raw_material')} />
            <span>Es materia prima</span>
          </label>
          <div className="checkbox-group checkbox-group-readonly">
            <span>Tipo canónico</span>
            <strong>{itemType ?? typeCopy.title}</strong>
          </div>
          <label className="checkbox-group">
            <input type="checkbox" {...register('is_sellable')} />
            <span>Permite venta</span>
          </label>
        </div>
        <div className="production-summary-row">
          <span className="product-attribute">
            <PackageCheck size={16} /> Producto terminado: {isRawMaterial ? 'No' : 'Sí'}
          </span>
          <span className="product-attribute">
            <ShoppingBag size={16} /> Venta habilitada: {sellable === false ? 'No' : 'Sí'}
          </span>
          <span className="product-attribute">
            <Box size={16} /> Tipo base: {isRawMaterial ? 'MATERIA_PRIMA' : 'PRODUCTO_TERMINADO'}
          </span>
          <span className="product-attribute">
            <Factory size={16} /> Participa en producción: {productionEnabled ? 'Sí' : 'No'}
          </span>
        </div>
      </div>

      <div className="form-actions">
        {onCancel && (
          <button type="button" className="button-secondary" onClick={onCancel}>
            {cancelLabel}
          </button>
        )}
        <button type="submit" className="button-primary" disabled={submitting}>
          {submitting ? 'Guardando…' : submitLabel}
        </button>
      </div>
    </form>
  );
}
