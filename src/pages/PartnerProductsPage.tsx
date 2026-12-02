import { useEffect, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { getProducts } from '@/domain/products/productsApi';
import type { Product } from '@/domain/products/types';
import { getOperatorContext, getOperatorProducts } from '@/domain/operators/operatorsApi';
import type { OperatorContext, OperatorProduct } from '@/domain/operators/types';
import { PartnerDashboardPage } from '@/pages/PartnerDashboardPage';

export function PartnerProductsPage() {
  const { user, operatorContext: authOperatorContext } = useAuth();
  const [context, setContext] = useState<OperatorContext | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [permissions, setPermissions] = useState<OperatorProduct[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!user?.id) return;
      setLoading(true);
      const operatorContext = await getOperatorContext(user.id);
      const operatorId = operatorContext.primaryOperator?.id;
      const [allProducts, operatorProducts] = operatorId ? await Promise.all([getProducts(), getOperatorProducts(operatorId)]) : [[], []];
      if (!cancelled) {
        setContext(operatorContext);
        setProducts(allProducts);
        setPermissions(operatorProducts);
        setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const visibleProductIds = useMemo(() => new Set(permissions.map((permission) => permission.product_id)), [permissions]);
  const visibleProducts = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return products
      .filter((product) => visibleProductIds.has(String(product.id ?? '')))
      .filter((product) => product.is_sellable !== false && product.is_raw_material !== true)
      .filter((product) => {
        if (!normalizedQuery) return true;
        return [product.name, product.sku, product.brand, product.category]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(normalizedQuery));
      });
  }, [products, query, visibleProductIds]);

  if (authOperatorContext.status !== 'ready') {
    return <PartnerDashboardPage />;
  }

  return (
    <div className="page">
      <p className="section-kicker">Socio comercial</p>
      <h2>Productos</h2>
      <p className="page-description">Catalogo autorizado para {context?.primaryOperator?.name ?? 'tu operador'}.</p>

      <div className="search-box" style={{ marginBottom: 16 }}>
        <Search size={18} />
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar producto autorizado" />
      </div>

      {loading ? <p>Cargando productos...</p> : null}
      {!loading && !context?.primaryOperator ? <p>Tu usuario no tiene operador asociado.</p> : null}
      {!loading && visibleProducts.length === 0 ? <p>Todavia no tienes productos autorizados.</p> : null}

      <section style={gridStyle}>
        {visibleProducts.map((product) => (
          <article key={product.id} style={cardStyle}>
            <strong>{product.name}</strong>
            <span>SKU: {product.sku}</span>
            <span>{product.brand ?? 'Sin marca'} | {product.category ?? 'Sin categoria'}</span>
            <span>${Number(product.sale_price ?? 0).toFixed(2)}</span>
            <small>{product.owner_operator_id === context?.primaryOperator?.id ? 'Producto propio' : 'Producto autorizado'}</small>
          </article>
        ))}
      </section>
    </div>
  );
}

const gridStyle = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 190px), 1fr))', gap: 12 } satisfies React.CSSProperties;
const cardStyle = { background: '#fff', border: '1px solid #e2e8f0', borderRadius: 10, padding: 16, display: 'grid', gap: 6 } satisfies React.CSSProperties;
