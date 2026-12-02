import { useEffect, useState } from 'react';
import { ArrowLeft, Box, CheckCircle2, LoaderCircle, PencilLine, Plus, Tag, XCircle } from 'lucide-react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { createProduct, getProductById, updateProduct } from '@/domain/products/productsApi';
import type { Product, ProductCreate } from '@/domain/products/types';
import ProductForm from '@/features/products/ProductForm';
import { getQueryFromTab, getTabFromQuery, getTypeCopy, resolveProductType } from '@/features/products/productTypes';

type Mode = 'create' | 'edit';

type Props = {
  mode: Mode;
};

export default function ProductEditorScreen({ mode }: Props) {
  const navigate = useNavigate();
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const [product, setProduct] = useState<Product | null>(null);
  const [loading, setLoading] = useState(mode === 'edit');
  const [saving, setSaving] = useState(false);
  const requestedType = getTabFromQuery(searchParams.get('tab'));
  const articleType = mode === 'edit' ? resolveProductType(product) : requestedType;
  const typeCopy = getTypeCopy(articleType);
  const backToListPath = `/productos?tab=${getQueryFromTab(articleType)}`;

  useEffect(() => {
    if (mode !== 'edit' || !id) {
      return;
    }

    const productId = id;

    let cancelled = false;

    async function loadProduct() {
      setLoading(true);
      try {
        const data = await getProductById(productId);
        if (!cancelled) {
          setProduct(data);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void loadProduct();

    return () => {
      cancelled = true;
    };
  }, [id, mode]);

  async function handleSubmit(values: ProductCreate) {
    const isRawMaterial = articleType === 'MATERIA_PRIMA';
    const payload: ProductCreate = {
      ...values,
      item_type: isRawMaterial ? 'MATERIA_PRIMA' : 'PRODUCTO_TERMINADO',
      is_raw_material: isRawMaterial,
      is_sellable: typeof values.is_sellable === 'boolean' ? values.is_sellable : !isRawMaterial,
    };

    setSaving(true);
    try {
      if (mode === 'create') {
        await createProduct(payload);
        navigate(backToListPath, {
          state: {
            toast: {
              type: 'success',
              message:
                articleType === 'MATERIA_PRIMA'
                  ? 'Materia prima creada correctamente.'
                  : 'Producto creado correctamente.',
            },
          },
        });
        return;
      }

      if (!id) {
        throw new Error('No se encontró el identificador del producto.');
      }

      await updateProduct(id, payload, (product as (Product & {updated_at?:string}) | null)?.updated_at);
      navigate(backToListPath, {
        state: {
          toast: {
            type: 'success',
            message:
              articleType === 'MATERIA_PRIMA'
                ? 'Materia prima actualizada correctamente.'
                : 'Producto actualizado correctamente.',
          },
        },
      });
    } catch (error: any) {
      navigate(backToListPath, {
        state: { toast: { type: 'error', message: error?.message ?? 'No fue posible guardar el producto.' } },
      });
    } finally {
      setSaving(false);
    }
  }

  const title =
    mode === 'create'
      ? articleType === 'MATERIA_PRIMA'
        ? 'Nueva materia prima'
        : 'Nuevo producto'
      : product
        ? `Editar ${product.name}`
        : articleType === 'MATERIA_PRIMA'
          ? 'Editar materia prima'
          : 'Editar producto';
  const description =
    mode === 'create'
      ? `Captura la información de ${articleType === 'MATERIA_PRIMA' ? 'la materia prima' : 'el producto'} en tarjetas independientes, sin perder el estilo visual del módulo.`
      : `Actualiza la información existente de ${typeCopy.singular} y guarda los cambios para regresar automáticamente al listado.`;

  return (
    <div className="page products-page product-workspace">
      <header className="products-page-hero">
        <div>
          <p className="section-kicker">CATÁLOGO</p>
          <h1>{title}</h1>
          <p className="page-description">{description}</p>
        </div>

        <div className="hero-actions">
          <button type="button" className="button-secondary" onClick={() => navigate(backToListPath)}>
            <ArrowLeft size={16} /> Cancelar
          </button>
        </div>
      </header>

      {loading ? (
        <div className="products-form-card product-loading-card">
          <LoaderCircle size={18} className="spinner" /> Cargando producto...
        </div>
      ) : null}

      {!loading && mode === 'edit' && !product ? (
        <div className="products-form-card product-empty-layout">
          <h3>Producto no encontrado</h3>
          <p className="form-subtitle">No fue posible cargar la información solicitada.</p>
          <div className="form-actions align-start">
            <button type="button" className="button-primary" onClick={() => navigate(backToListPath)}>
              <ArrowLeft size={16} /> Volver al listado
            </button>
          </div>
        </div>
      ) : null}

      {!loading && (mode === 'create' || product) ? (
        <div className="product-editor-grid">
          <section className="products-form-card">
            <div className="form-header">
              <div>
                <h3>{mode === 'create' ? 'Formulario de alta' : 'Formulario de edición'}</h3>
                <p className="form-subtitle">
                  {mode === 'create'
                    ? `Completa la información general, comercial, inventario y producción de ${typeCopy.singular}.`
                    : 'Corrige la información necesaria y guarda cambios cuando termines.'}
                </p>
              </div>
              <span className={`badge ${mode === 'create' ? 'badge-success' : 'badge-edit'}`}>
                {mode === 'create' ? <Plus size={14} /> : <PencilLine size={14} />}
                {mode === 'create' ? 'Alta' : 'Edición'}
              </span>
            </div>

            <ProductForm
              defaultValues={product ?? undefined}
              onSubmit={handleSubmit}
              submitting={saving}
              mode={mode}
              articleType={articleType}
              submitLabel={
                mode === 'create'
                  ? articleType === 'MATERIA_PRIMA'
                    ? 'Guardar materia prima'
                    : 'Guardar producto'
                  : 'Guardar cambios'
              }
              cancelLabel="Cancelar"
              onCancel={() => navigate(backToListPath)}
            />
          </section>

          <aside className="products-side-panel">
            <div className="products-form-card product-summary-card">
              <div className="summary-stat-row">
                <div className="stat-icon">
                  <Box size={20} />
                </div>
                <div>
                  <p className="stat-label">Estado del registro</p>
                  <p className="stat-value product-summary-value">{mode === 'create' ? 'Nuevo' : 'Editable'}</p>
                </div>
              </div>

              <div className="summary-meta-list">
                <div className="detail-row">
                  <span>Estado</span>
                  <strong>{product?.is_active === false ? 'Inactivo' : 'Activo'}</strong>
                </div>
                <div className="detail-row">
                  <span>Tipo</span>
                  <strong>{articleType === 'MATERIA_PRIMA' ? 'Materia prima' : 'Producto terminado'}</strong>
                </div>
                <div className="detail-row">
                  <span>Venta habilitada</span>
                  <strong>{product?.is_sellable === false ? 'No' : 'Sí'}</strong>
                </div>
              </div>

              <div className="product-summary-tags">
                <span className="product-attribute">
                  <CheckCircle2 size={16} /> Información estructurada
                </span>
                <span className="product-attribute">
                  <Tag size={16} /> Sin modales ni paneles ocultos
                </span>
                <span className="product-attribute">
                  <XCircle size={16} /> Regreso automático al listado
                </span>
              </div>
            </div>
          </aside>
        </div>
      ) : null}
    </div>
  );
}
