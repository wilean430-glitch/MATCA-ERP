import { useEffect, useState } from 'react';
import { ArrowLeft, Eye, LoaderCircle } from 'lucide-react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { getProductById } from '@/domain/products/productsApi';
import type { Product } from '@/domain/products/types';
import ProductDetail from '@/features/products/ProductDetail';
import { getQueryFromTab, getTabFromQuery, getTypeCopy, resolveProductType } from '@/features/products/productTypes';

export function ProductViewPage() {
  const navigate = useNavigate();
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const [product, setProduct] = useState<Product | null>(null);
  const [loading, setLoading] = useState(true);
  const requestedType = getTabFromQuery(searchParams.get('tab'));
  const articleType = product ? resolveProductType(product) : requestedType;
  const typeCopy = getTypeCopy(articleType);
  const backToListPath = `/productos?tab=${getQueryFromTab(articleType)}`;

  useEffect(() => {
    let cancelled = false;

    async function loadProduct() {
      if (!id) {
        setLoading(false);
        return;
      }

      const productId = id;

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
  }, [id]);

  return (
    <div className="page products-page product-workspace">
      <header className="products-page-hero">
        <div>
          <p className="section-kicker">CATÁLOGO</p>
          <h1>{product?.name ?? `Ver ${typeCopy.singular}`}</h1>
          <p className="page-description">
            Ficha de solo lectura para consultar la información de {typeCopy.singular} sin abrir formularios de edición.
          </p>
        </div>

        <div className="hero-actions">
          <button type="button" className="button-secondary" onClick={() => navigate(backToListPath)}>
            <ArrowLeft size={16} /> Volver al listado
          </button>
        </div>
      </header>

      {loading ? (
        <div className="product-detail-card product-loading-card">
          <LoaderCircle size={18} className="spinner" /> Cargando producto...
        </div>
      ) : null}

      {!loading && !product ? (
        <div className="product-detail-card product-empty-layout">
          <h3>Producto no encontrado</h3>
          <p className="form-subtitle">No fue posible recuperar la información del producto seleccionado.</p>
        </div>
      ) : null}

      {!loading && product ? (
        <section className="product-view-layout">
          <div className="products-form-card product-readonly-intro">
            <div className="summary-stat-row">
              <div className="stat-icon stat-icon-info">
                <Eye size={20} />
              </div>
              <div>
                <p className="stat-label">Modo</p>
                <p className="stat-value product-summary-value">Solo lectura</p>
              </div>
            </div>
            <p className="page-description product-inline-description">
              Esta vista concentra la ficha del producto con estado, precios, stock e información adicional sin acciones de edición.
            </p>
          </div>

          <div className="product-detail-card product-detail-page-card">
            <ProductDetail product={product} />
          </div>
        </section>
      ) : null}
    </div>
  );
}