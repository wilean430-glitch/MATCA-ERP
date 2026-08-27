import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useAuth } from '@/app/providers/AuthProvider';
import { getProducts } from '@/domain/products/productsApi';
import type { Product } from '@/domain/products/types';
import { isProductInType } from '@/features/products/productTypes';
import { getInventoryMovementsByProduct, getLocalInventoryForSeller } from '@/lib/offline/localInventoryRepository';
import { createRouteLoad, getCachedRouteLoadsBySeller, receiveRouteLoad } from '@/lib/offline/localRouteLoadRepository';
import { supabase } from '@/lib/supabase/client';

type SellerOption = {
  id: string;
  label: string;
};

type LoadLine = {
  productId: string;
  quantity: number;
};

const initialLines: LoadLine[] = [{ productId: '', quantity: 0 }, { productId: '', quantity: 0 }, { productId: '', quantity: 0 }];

export function RouteLoadPlanningPage() {
  const { user, profile } = useAuth();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [sellerOptions, setSellerOptions] = useState<SellerOption[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [selectedSellerId, setSelectedSellerId] = useState('');
  const [lines, setLines] = useState<LoadLine[]>(initialLines);
  const [inventoryRows, setInventoryRows] = useState<Array<{ productId: string; productName: string; quantity: number }>>([]);
  const [loadRows, setLoadRows] = useState<Array<Record<string, unknown>>>([]);
  const [historyProductId, setHistoryProductId] = useState('');
  const [movementRows, setMovementRows] = useState<Array<{ id: string; createdAt: string; reason: string; quantity: number; origin: string }>>([]);

  useEffect(() => {
    let cancelled = false;

    async function loadData() {
      setLoading(true);
      try {
        const [allProducts, sellers] = await Promise.all([getProducts(), fetchSellerOptions()]);
        if (cancelled) return;

        setProducts(
          allProducts.filter(
            (product) =>
              product.is_active !== false &&
              isProductInType(product, 'PRODUCTO_TERMINADO') &&
              product.is_sellable !== false,
          ),
        );
        setSellerOptions(sellers);
        if (sellers.length > 0) {
          setSelectedSellerId((current) => current || sellers[0].id);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadData();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadSellerInventory() {
      if (!selectedSellerId) {
        setInventoryRows([]);
        setLoadRows([]);
        return;
      }

      const [inventory, routeLoads] = await Promise.all([
        getLocalInventoryForSeller(selectedSellerId),
        getCachedRouteLoadsBySeller(selectedSellerId),
      ]);

      if (cancelled) return;

      const names = new Map(products.map((product) => [String(product.id), product.name]));
      const rows = inventory
        .map((record) => ({
          productId: String(record.product_id ?? ''),
          productName: names.get(String(record.product_id ?? '')) ?? String(record.product_id ?? 'Producto'),
          quantity: Number(record.quantity ?? 0),
        }))
        .filter((row) => row.productId)
        .sort((left, right) => left.productName.localeCompare(right.productName));

      setInventoryRows(rows);
      setLoadRows(routeLoads);
      if (rows.length > 0) {
        setHistoryProductId((current) => (current && rows.some((row) => row.productId === current) ? current : rows[0].productId));
      } else {
        setHistoryProductId('');
      }
    }

    void loadSellerInventory();

    return () => {
      cancelled = true;
    };
  }, [selectedSellerId, products]);

  useEffect(() => {
    let cancelled = false;

    async function loadMovementHistory() {
      if (!selectedSellerId || !historyProductId) {
        setMovementRows([]);
        return;
      }

      const movements = await getInventoryMovementsByProduct(historyProductId, selectedSellerId);
      if (cancelled) return;

      setMovementRows(
        movements.map((movement) => ({
          id: movement.id,
          createdAt: new Date(movement.createdAt).toLocaleString('es-AR'),
          reason: String(movement.type || ''),
          quantity: Number(movement.quantity ?? 0),
          origin: movement.origin,
        })),
      );
    }

    void loadMovementHistory();

    return () => {
      cancelled = true;
    };
  }, [selectedSellerId, historyProductId]);

  const productById = useMemo(() => {
    return new Map(products.map((product) => [String(product.id), product]));
  }, [products]);

  const actor = String(profile?.display_name ?? profile?.full_name ?? user?.email ?? 'Sistema');

  async function submitRouteLoad(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!selectedSellerId) {
      alert('Selecciona un vendedor para registrar la carga.');
      return;
    }

    const normalized = new Map<string, number>();
    for (const line of lines) {
      const productId = String(line.productId ?? '');
      const quantity = Number(line.quantity ?? 0);
      if (!productId || !Number.isFinite(quantity) || quantity <= 0) continue;
      normalized.set(productId, Number(normalized.get(productId) ?? 0) + quantity);
    }

    if (normalized.size === 0) {
      alert('Debes ingresar al menos un producto con cantidad mayor a cero.');
      return;
    }

    setSaving(true);
    try {
      await createRouteLoad({
        sellerId: selectedSellerId,
        actor,
        items: [...normalized.entries()].map(([productId, quantity]) => ({ productId, quantity })),
      });

      setLines(initialLines);
      const [inventory, routeLoads] = await Promise.all([
        getLocalInventoryForSeller(selectedSellerId),
        getCachedRouteLoadsBySeller(selectedSellerId),
      ]);

      const rows = inventory
        .map((record) => ({
          productId: String(record.product_id ?? ''),
          productName: productById.get(String(record.product_id ?? ''))?.name ?? String(record.product_id ?? 'Producto'),
          quantity: Number(record.quantity ?? 0),
        }))
        .filter((row) => row.productId)
        .sort((left, right) => left.productName.localeCompare(right.productName));

      setInventoryRows(rows);
      setLoadRows(routeLoads);
      alert('Carga creada en estado pendiente. El inventario se aplicará cuando el vendedor la reciba.');
    } catch (error) {
      alert(error instanceof Error ? error.message : 'No fue posible crear la carga.');
    } finally {
      setSaving(false);
    }
  }

  async function handleReceiveRouteLoad(routeLoadId: string) {
    if (!selectedSellerId) return;

    setSaving(true);
    try {
      const result = await receiveRouteLoad(routeLoadId, actor);
      const [inventory, routeLoads] = await Promise.all([
        getLocalInventoryForSeller(selectedSellerId),
        getCachedRouteLoadsBySeller(selectedSellerId),
      ]);

      const rows = inventory
        .map((record) => ({
          productId: String(record.product_id ?? ''),
          productName: productById.get(String(record.product_id ?? ''))?.name ?? String(record.product_id ?? 'Producto'),
          quantity: Number(record.quantity ?? 0),
        }))
        .filter((row) => row.productId)
        .sort((left, right) => left.productName.localeCompare(right.productName));

      setInventoryRows(rows);
      setLoadRows(routeLoads);
      alert(result.applied ? 'Carga recibida. Se actualizó el inventario del vendedor y del almacén.' : 'La carga ya había sido recibida.');
    } catch (error) {
      alert(error instanceof Error ? error.message : 'No fue posible recibir la carga.');
    } finally {
      setSaving(false);
    }
  }

  function updateLine(index: number, next: Partial<LoadLine>) {
    setLines((current) => current.map((line, lineIndex) => (lineIndex === index ? { ...line, ...next } : line)));
  }

  return (
    <div className="page products-page">
      <header className="products-page-hero">
        <div>
          <p className="section-kicker">OPERACIÓN</p>
          <h1>Planeación de carga</h1>
          <p className="page-description">
            Registro de carga de ruta por vendedor. El inventario se aplica cuando el vendedor recibe la carga.
          </p>
        </div>
      </header>

      <section className="products-form-card">
        <div className="form-header">
          <div>
            <h3>Registrar carga</h3>
            <p className="form-subtitle">No modifica formularios de ventas/cambios. Reutiliza el motor de movimientos offline.</p>
          </div>
        </div>

        {loading ? <p>Cargando datos...</p> : null}

        {!loading ? (
          <form onSubmit={(event) => void submitRouteLoad(event)} className="products-form-grid">
            <label className="field">
              <span>Vendedor</span>
              <select value={selectedSellerId} onChange={(event) => setSelectedSellerId(event.target.value)}>
                <option value="">Selecciona vendedor</option>
                {sellerOptions.map((seller) => (
                  <option key={seller.id} value={seller.id}>
                    {seller.label}
                  </option>
                ))}
              </select>
            </label>

            <div className="products-table-card" style={{ gridColumn: '1 / -1' }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Producto</th>
                    <th>Cantidad</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line, index) => (
                    <tr key={index}>
                      <td>
                        <select value={line.productId} onChange={(event) => updateLine(index, { productId: event.target.value })}>
                          <option value="">Selecciona producto</option>
                          {products.map((product) => (
                            <option key={String(product.id)} value={String(product.id)}>
                              {product.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <input
                          type="number"
                          min={0}
                          step={1}
                          value={line.quantity}
                          onChange={(event) => updateLine(index, { quantity: Number(event.target.value) })}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="products-form-actions" style={{ gridColumn: '1 / -1' }}>
              <button type="submit" className="button-primary" disabled={saving}>
                {saving ? 'Guardando carga...' : 'Crear carga pendiente'}
              </button>
            </div>
          </form>
        ) : null}
      </section>

      <section className="products-form-card">
        <div className="form-header">
          <div>
            <h3>Inventario por vendedor</h3>
            <p className="form-subtitle">Consulta de solo lectura del inventario actual asignado al vendedor.</p>
          </div>
        </div>

        <div className="products-table-card">
          <table className="table">
            <thead>
              <tr>
                <th>Producto</th>
                <th>Stock vendedor</th>
              </tr>
            </thead>
            <tbody>
              {inventoryRows.length === 0 ? (
                <tr>
                  <td colSpan={2}>Sin inventario para el vendedor seleccionado.</td>
                </tr>
              ) : (
                inventoryRows.map((row) => (
                  <tr key={row.productId}>
                    <td>{row.productName}</td>
                    <td>{row.quantity}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="products-form-card">
        <div className="form-header">
          <div>
            <h3>Historial por producto (vendedor)</h3>
            <p className="form-subtitle">Movimientos filtrados por vendedor y producto.</p>
          </div>
        </div>

        <label className="field" style={{ maxWidth: 420 }}>
          <span>Producto</span>
          <select value={historyProductId} onChange={(event) => setHistoryProductId(event.target.value)}>
            <option value="">Selecciona producto</option>
            {inventoryRows.map((row) => (
              <option key={row.productId} value={row.productId}>
                {row.productName}
              </option>
            ))}
          </select>
        </label>

        <div className="products-table-card">
          <table className="table">
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Motivo</th>
                <th>Cantidad</th>
                <th>Origen</th>
              </tr>
            </thead>
            <tbody>
              {movementRows.length === 0 ? (
                <tr>
                  <td colSpan={4}>Sin movimientos para el filtro actual.</td>
                </tr>
              ) : (
                movementRows.map((row) => (
                  <tr key={row.id}>
                    <td>{row.createdAt}</td>
                    <td>{row.reason}</td>
                    <td>{row.quantity}</td>
                    <td>{row.origin}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="products-form-card">
        <div className="form-header">
          <div>
            <h3>Últimas cargas registradas</h3>
            <p className="form-subtitle">Incluye metadatos de idempotencia: inventory_applied_at e inventory_movement_ids.</p>
          </div>
        </div>

        <div className="products-table-card">
          <table className="table">
            <thead>
              <tr>
                <th>ID carga</th>
                <th>Estado</th>
                <th>Aplicada</th>
                <th>Movimientos</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {loadRows.length === 0 ? (
                <tr>
                  <td colSpan={5}>Sin cargas registradas.</td>
                </tr>
              ) : (
                loadRows.slice(0, 10).map((row) => (
                  <tr key={String(row.id ?? row.local_id)}>
                    <td>{String(row.load_number ?? row.id ?? row.local_id)}</td>
                    <td>{String(row.status ?? '-')}</td>
                    <td>{String(row.inventory_applied_at ?? '-')}</td>
                    <td>{Array.isArray(row.inventory_movement_ids) ? row.inventory_movement_ids.length : 0}</td>
                    <td>
                      <button
                        type="button"
                        className="button-secondary"
                        disabled={saving || Boolean(row.inventory_applied_at)}
                        onClick={() => void handleReceiveRouteLoad(String(row.id ?? row.local_id))}
                      >
                        {row.inventory_applied_at ? 'Recibida' : 'Recibir'}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

async function fetchSellerOptions(): Promise<SellerOption[]> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return [];
  }

  const { data: userRoles, error: userRolesError } = await supabase
    .from('user_roles')
    .select('user_id, roles(name)')
    .is('deleted_at', null);

  if (userRolesError) {
    throw userRolesError;
  }

  const sellerIds = [...new Set((userRoles ?? [])
    .filter((row) => {
      const relation = row.roles as { name?: string } | Array<{ name?: string }> | null;
      const roleName = Array.isArray(relation) ? relation[0]?.name : relation?.name;
      return roleName === 'Vendedor';
    })
    .map((row) => String(row.user_id ?? ''))
    .filter(Boolean))];

  if (sellerIds.length === 0) return [];

  const { data: profiles, error: profilesError } = await supabase
    .from('user_profiles')
    .select('user_id, full_name, display_name, email')
    .in('user_id', sellerIds)
    .eq('is_active', true)
    .is('deleted_at', null)
    .order('full_name', { ascending: true });

  if (profilesError) {
    throw profilesError;
  }

  return (profiles ?? []).map((profile) => ({
    id: String(profile.user_id),
    label: String(profile.display_name ?? profile.full_name ?? profile.email ?? profile.user_id),
  }));
}
