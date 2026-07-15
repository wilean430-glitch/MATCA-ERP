import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase/client';

type Product = {
  id: string;
  sku: string;
  name: string;
  flavor: string | null;
  presentation: string | null;
  is_active: boolean;
};

export function ProductsPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);

  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [flavor, setFlavor] = useState('');
  const [presentation, setPresentation] = useState('');
  const [sizeGrams, setSizeGrams] = useState('');
  const [minimumStock, setMinimumStock] = useState('0');

  async function loadProducts() {
    setLoading(true);

    const { data, error } = await supabase
      .from('products')
      .select('id, sku, name, flavor, presentation, is_active')
      .order('name');

    if (error) {
      console.error(error);
    }

    if (data) {
      setProducts(data);
    }

    setLoading(false);
  }

  async function createProduct() {
    if (!sku.trim() || !name.trim()) {
      alert('SKU y Nombre son obligatorios');
      return;
    }

    const { error } = await supabase.from('products').insert({
      sku,
      name,
      flavor: flavor || null,
      presentation: presentation || null,
      size_grams: sizeGrams ? Number(sizeGrams) : null,
      minimum_stock: Number(minimumStock),
      is_active: true,
      is_sellable: true,
    });

    if (error) {
      alert(error.message);
      return;
    }

    setSku('');
    setName('');
    setFlavor('');
    setPresentation('');
    setSizeGrams('');
    setMinimumStock('0');

    await loadProducts();
  }

  useEffect(() => {
    loadProducts();
  }, []);

  const inputStyle = {
    width: '100%',
    padding: '12px',
    border: '1px solid #dcdcdc',
    borderRadius: '8px',
    fontSize: '14px',
  } as const;

  const thStyle = {
    textAlign: 'left' as const,
    padding: '14px',
    fontSize: '14px',
    color: '#475569',
  };

  const tdStyle = {
    padding: '14px',
  };

  return (
    <div className="page">
      <p className="section-kicker">CATÁLOGO</p>

      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: '20px',
        }}
      >
        <div>
          <h2 style={{ marginBottom: '4px' }}>📦 Productos</h2>

          <p style={{ color: '#666' }}>
            Administra sabores, presentaciones y productos terminados.
          </p>
        </div>
      </div>

      <div
        style={{
          background: '#fff',
          padding: '24px',
          borderRadius: '12px',
          boxShadow: '0 2px 10px rgba(0,0,0,0.05)',
          marginBottom: '24px',
        }}
      >
        <h3 style={{ marginBottom: '20px' }}>Nuevo producto</h3>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: '12px',
          }}
        >
          <input
            placeholder="SKU"
            value={sku}
            onChange={(e) => setSku(e.target.value)}
            style={inputStyle}
          />

          <input
            placeholder="Nombre"
            value={name}
            onChange={(e) => setName(e.target.value)}
            style={inputStyle}
          />

          <input
            placeholder="Sabor"
            value={flavor}
            onChange={(e) => setFlavor(e.target.value)}
            style={inputStyle}
          />

          <input
            placeholder="Presentación"
            value={presentation}
            onChange={(e) => setPresentation(e.target.value)}
            style={inputStyle}
          />

          <input
            type="number"
            placeholder="Gramos"
            value={sizeGrams}
            onChange={(e) => setSizeGrams(e.target.value)}
            style={inputStyle}
          />

          <input
            type="number"
            placeholder="Stock mínimo"
            value={minimumStock}
            onChange={(e) => setMinimumStock(e.target.value)}
            style={inputStyle}
          />
        </div>

        <button
          onClick={createProduct}
          style={{
            marginTop: '16px',
            background: '#4fd1a1',
            color: '#fff',
            border: 'none',
            padding: '12px 20px',
            borderRadius: '8px',
            cursor: 'pointer',
            fontWeight: 600,
          }}
        >
          Guardar producto
        </button>
      </div>

      {loading && <p>Cargando productos...</p>}

      {!loading && products.length === 0 && (
        <div
          style={{
            background: '#fff',
            padding: '24px',
            borderRadius: '12px',
            textAlign: 'center',
          }}
        >
          No hay productos registrados.
        </div>
      )}

      {!loading && products.length > 0 && (
        <div
          style={{
            background: '#fff',
            borderRadius: '12px',
            overflow: 'hidden',
            boxShadow: '0 2px 10px rgba(0,0,0,0.05)',
          }}
        >
          <table
            style={{
              width: '100%',
              borderCollapse: 'collapse',
            }}
          >
            <thead>
              <tr
                style={{
                  background: '#f8fafc',
                  borderBottom: '1px solid #e5e7eb',
                }}
              >
                <th style={thStyle}>SKU</th>
                <th style={thStyle}>Producto</th>
                <th style={thStyle}>Sabor</th>
                <th style={thStyle}>Presentación</th>
                <th style={thStyle}>Estado</th>
                <th style={thStyle}>Acciones</th>
              </tr>
            </thead>

            <tbody>
              {products.map((product) => (
                <tr
                  key={product.id}
                  style={{
                    borderBottom: '1px solid #f1f5f9',
                  }}
                >
                  <td style={tdStyle}>{product.sku}</td>

                  <td style={tdStyle}>
                    <strong>{product.name}</strong>
                  </td>

                  <td style={tdStyle}>
                    {product.flavor || '-'}
                  </td>

                  <td style={tdStyle}>
                    {product.presentation || '-'}
                  </td>

                  <td style={tdStyle}>
                    <span
                      style={{
                        background: product.is_active
                          ? '#dcfce7'
                          : '#fee2e2',
                        color: product.is_active
                          ? '#166534'
                          : '#991b1b',
                        padding: '6px 12px',
                        borderRadius: '999px',
                        fontSize: '12px',
                        fontWeight: 600,
                      }}
                    >
                      {product.is_active ? 'Activo' : 'Inactivo'}
                    </span>
                  </td>

                  <td style={tdStyle}>
                    <button
                      style={{
                        background: '#2563eb',
                        color: '#fff',
                        border: 'none',
                        padding: '8px 12px',
                        borderRadius: '6px',
                        cursor: 'pointer',
                        marginRight: '8px',
                      }}
                    >
                      Editar
                    </button>

                    <button
                      style={{
                        background: '#ef4444',
                        color: '#fff',
                        border: 'none',
                        padding: '8px 12px',
                        borderRadius: '6px',
                        cursor: 'pointer',
                      }}
                    >
                      Desactivar
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}