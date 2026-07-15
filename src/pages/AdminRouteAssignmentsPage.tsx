import { useEffect, useState } from 'react';
import {
  AdminRouteAssignmentRow,
  AssignableSeller,
  assignSellerToRoute,
  getAdminRouteAssignmentRows,
  getAssignableSellers,
} from '@/domain/routes/routeAssignments';

const panelStyle = {
  background: '#fff',
  border: '1px solid #ddd',
  borderRadius: '12px',
  padding: '16px',
  marginTop: '16px',
} satisfies React.CSSProperties;

export function AdminRouteAssignmentsPage() {
  const [rows, setRows] = useState<AdminRouteAssignmentRow[]>([]);
  const [sellers, setSellers] = useState<AssignableSeller[]>([]);
  const [selectedSellerByRoute, setSelectedSellerByRoute] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);

  async function loadPageData() {
    setLoading(true);

    try {
      const [assignmentRows, assignableSellers] = await Promise.all([getAdminRouteAssignmentRows(), getAssignableSellers()]);
      setRows(assignmentRows);
      setSellers(assignableSellers);
    } catch (error) {
      alert(error instanceof Error ? error.message : 'No fue posible cargar asignaciones');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadPageData();
  }, []);

  async function handleAssign(routeId: string) {
    const sellerId = selectedSellerByRoute[routeId];

    if (!sellerId) {
      alert('Selecciona un vendedor');
      return;
    }

    try {
      await assignSellerToRoute(routeId, sellerId);
      setSelectedSellerByRoute((current) => ({ ...current, [routeId]: '' }));
      await loadPageData();
    } catch (error) {
      alert(error instanceof Error ? error.message : 'No fue posible asignar vendedor');
    }
  }

  return (
    <div className="page">
      <p className="section-kicker">ADMINISTRACION</p>
      <h2>Asignacion de vendedores</h2>
      <p className="page-description">Asigna un vendedor a cada ruta del dia y revisa avance operativo sin seguimiento GPS en tiempo real.</p>

      {loading && <p>Cargando asignaciones...</p>}

      {!loading &&
        rows.map((row) => (
          <article key={row.routeId} style={panelStyle}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '16px', flexWrap: 'wrap' }}>
              <div>
                <h3 style={{ marginTop: 0 }}>
                  {row.routeCode} - {row.routeName}
                </h3>
                <p>
                  Vendedor: <strong>{row.sellerName ?? 'Sin vendedor'}</strong>
                </p>
                <p>
                  Tiendas completadas: {row.completedStores} · Pendientes: {row.pendingStores}
                </p>
                <p>Ultima actividad: {row.lastActivity ? new Date(row.lastActivity).toLocaleString() : 'Sin actividad'}</p>
              </div>

              <div style={{ minWidth: '260px' }}>
                <select
                  value={selectedSellerByRoute[row.routeId] ?? ''}
                  onChange={(event) =>
                    setSelectedSellerByRoute((current) => ({
                      ...current,
                      [row.routeId]: event.target.value,
                    }))
                  }
                  style={{ width: '100%', padding: '10px', marginBottom: '10px' }}
                >
                  <option value="">Selecciona vendedor</option>
                  {sellers.map((seller) => (
                    <option key={seller.user_id} value={seller.user_id}>
                      {seller.full_name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => void handleAssign(row.routeId)}
                  style={{
                    width: '100%',
                    padding: '10px',
                    border: 'none',
                    borderRadius: '8px',
                    background: row.sellerId ? '#f59e0b' : '#2563eb',
                    color: '#fff',
                    fontWeight: 800,
                  }}
                >
                  {row.sellerId ? 'Cambiar vendedor' : 'Asignar vendedor'}
                </button>
              </div>
            </div>
          </article>
        ))}
    </div>
  );
}
