import React, { useEffect, useState } from 'react';
import { getProducts, createProduct, updateProduct, searchProducts, toggleProductActive } from '@/domain/products/productsApi';
import ProductForm from '@/features/products/ProductForm';
import ProductTable from '@/features/products/ProductTable';
import ProductDetail from '@/features/products/ProductDetail';
import type { Product } from '@/domain/products/types';

export function ProductsPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Product | null>(null);
  const [editing, setEditing] = useState<Product | null>(null);
  const [query, setQuery] = useState('');

  async function load(q = '') {
    setLoading(true);
    try {
      const data = q ? await searchProducts(q) : await getProducts();
      setProducts(data);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleCreate(values: Product) {
    try {
      await createProduct(values as any);
      await load();
    } catch (e: any) {
      alert(e?.message ?? 'Error al crear producto');
    }
  }

  async function handleUpdate(values: Product) {
    try {
      await updateProduct(values.id!, values as any);
      setEditing(null);
      await load();
    } catch (e: any) {
      alert(e?.message ?? 'Error al actualizar producto');
    }
  }

  async function handleToggle(id: string, active: boolean) {
    try {
      await toggleProductActive(id, active);
      await load();
    } catch (e: any) {
      alert(e?.message ?? 'Error al cambiar estado');
    }
  }

  return (
    <div className="page">
      <p className="section-kicker">CATÁLOGO</p>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
        <div>
          <h2 style={{ marginBottom: 4 }}>📦 Productos</h2>
          <p style={{ color: '#666' }}>Administra catálogo, precios y stock (compatibilidad).</p>
        </div>

        <div style={{ width: 320 }}>
          <input placeholder="Buscar por nombre, sku o barcode" value={query} onChange={(e) => setQuery(e.target.value)} style={{ width: '100%', padding: 8 }} />
          <div style={{ marginTop: 8 }}>
            <button onClick={() => load(query)}>Buscar</button>
            <button onClick={() => { setQuery(''); load(); }} style={{ marginLeft: 8 }}>Limpiar</button>
          </div>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 420px', gap: 16, marginBottom: 16 }}>
        <div>
          <div style={{ background: '#fff', padding: 16, borderRadius: 8, marginBottom: 12 }}>
            <h3>{editing ? 'Editar producto' : 'Nuevo producto'}</h3>
            <ProductForm defaultValues={editing ?? undefined} onSubmit={editing ? handleUpdate as any : handleCreate as any} submitting={false} />
          </div>

          {loading && <p>Cargando productos…</p>}

          {!loading && products.length === 0 && (
            <div style={{ background: '#fff', padding: 24, borderRadius: 12, textAlign: 'center' }}>No hay productos registrados.</div>
          )}

          {!loading && products.length > 0 && (
            <ProductTable products={products} onEdit={(p) => setEditing(p)} onToggleActive={handleToggle} />
          )}
        </div>

        <div>
          <div style={{ marginBottom: 12 }}>
            <h4>Detalle</h4>
            <ProductDetail product={selected ?? products[0] ?? null} />
          </div>
        </div>
      </div>
    </div>
  );
}