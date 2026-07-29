import { FormEvent, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase/client';

type Route = {
  id: string;
  code: string;
  name: string;
  deleted_at?: string | null;
};

type Store = {
  id: string;
  code: string | null;
  name: string;
};

type RouteStore = {
  id: string;
  route_id: string;
  store_id: string;
  sequence: number | null;
  is_active: boolean | null;
  stores: Store | null;
};

type RouteCardProps = {
  route: Route;
  assignedStores: RouteStore[];
  availableStores: Store[];
  isEditing: boolean;
  editCode: string;
  editName: string;
  selectedStoreId: string;
  onStartEdit: (route: Route) => void;
  onCancelEdit: () => void;
  onEditCodeChange: (value: string) => void;
  onEditNameChange: (value: string) => void;
  onSaveEdit: () => Promise<void>;
  onDeleteRoute: (route: Route) => Promise<void>;
  onSelectStore: (routeId: string, storeId: string) => void;
  onAddStore: (routeId: string) => Promise<void>;
  onRemoveStore: (routeStore: RouteStore) => Promise<void>;
};

const cardStyle = {
  background: '#fff',
  padding: '16px',
  borderRadius: '12px',
  marginBottom: '12px',
  border: '1px solid #ddd',
} satisfies React.CSSProperties;

const inputStyle = {
  width: '100%',
  padding: '10px',
  marginBottom: '10px',
} satisfies React.CSSProperties;

const secondaryButtonStyle = {
  marginRight: '8px',
  padding: '8px 12px',
  borderRadius: '8px',
  border: '1px solid #cbd5e1',
  background: '#fff',
  cursor: 'pointer',
} satisfies React.CSSProperties;

const primaryButtonStyle = {
  marginTop: '10px',
  padding: '8px 12px',
  borderRadius: '8px',
  border: 'none',
  background: '#2563eb',
  color: '#fff',
  cursor: 'pointer',
} satisfies React.CSSProperties;

const dangerButtonStyle = {
  padding: '8px 12px',
  borderRadius: '8px',
  border: 'none',
  background: '#dc2626',
  color: '#fff',
  cursor: 'pointer',
} satisfies React.CSSProperties;

type RouteReference = {
  label: string;
  table: string;
  column: string;
  count: number;
};

export function RoutesPage() {
  const [routes, setRoutes] = useState<Route[]>([]);
  const [routeStores, setRouteStores] = useState<RouteStore[]>([]);
  const [stores, setStores] = useState<Store[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [archiveCandidate, setArchiveCandidate] = useState<Route | null>(null);
  const [archiveReferences, setArchiveReferences] = useState<RouteReference[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [routeCode, setRouteCode] = useState('');
  const [routeName, setRouteName] = useState('');
  const [editingRouteId, setEditingRouteId] = useState<string | null>(null);
  const [editRouteCode, setEditRouteCode] = useState('');
  const [editRouteName, setEditRouteName] = useState('');
  const [selectedStoresByRoute, setSelectedStoresByRoute] = useState<Record<string, string>>({});

  async function loadRoutes() {
    const { data, error } = await supabase.from('routes').select('id, code, name, deleted_at').is('deleted_at', null).order('name');

    if (error) {
      setMessage(error.message);
      return;
    }

    setRoutes(data ?? []);
  }

  async function loadRouteStores() {
    const { data, error } = await supabase
      .from('route_stores')
      .select(
        `
        id,
        route_id,
        store_id,
        sequence,
        is_active,
        stores (
          id,
          name,
          code
        )
      `,
      )
      .eq('is_active', true)
      .order('sequence', { ascending: true });

    if (error) {
      setMessage(error.message);
      return;
    }

    const normalizedRouteStores = (data ?? []).map((routeStore) => ({
      ...routeStore,
      stores: Array.isArray(routeStore.stores) ? routeStore.stores[0] : routeStore.stores,
    }));

    setRouteStores(normalizedRouteStores as unknown as RouteStore[]);
  }

  async function loadStores() {
    const { data, error } = await supabase.from('stores').select('id, name, code').order('name');

    if (error) {
      setMessage(error.message);
      return;
    }

    setStores(data ?? []);
  }

  async function loadPageData() {
    setLoading(true);
    await Promise.all([loadRoutes(), loadRouteStores(), loadStores()]);
    setLoading(false);
  }

  useEffect(() => {
    void loadPageData();
  }, []);

  async function createRoute(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!routeCode.trim() || !routeName.trim()) {
      setMessage('Completa todos los campos');
      return;
    }

    const { error } = await supabase.from('routes').insert({
      code: routeCode.trim(),
      name: routeName.trim(),
    });

    if (error) {
      setMessage(error.message);
      return;
    }

    setMessage('Ruta creada correctamente.');
    setRouteCode('');
    setRouteName('');
    setShowForm(false);
    await loadRoutes();
  }

  function startEditRoute(route: Route) {
    setEditingRouteId(route.id);
    setEditRouteCode(route.code);
    setEditRouteName(route.name);
  }

  function cancelEditRoute() {
    setEditingRouteId(null);
    setEditRouteCode('');
    setEditRouteName('');
  }

  async function updateRoute() {
    if (!editingRouteId) return;

    if (!editRouteCode.trim() || !editRouteName.trim()) {
      setMessage('Completa codigo y nombre');
      return;
    }

    const { error } = await supabase
      .from('routes')
      .update({
        code: editRouteCode.trim(),
        name: editRouteName.trim(),
      })
      .eq('id', editingRouteId);

    if (error) {
      setMessage(error.message);
      return;
    }

    setMessage('Ruta actualizada correctamente.');
    cancelEditRoute();
    await loadRoutes();
  }

  async function deleteRoute(route: Route) {
    setArchiveCandidate(null);
    setArchiveReferences([]);
    let references: RouteReference[];

    try {
      references = await getRouteHistoricalReferences(route.id);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No fue posible validar el historial de la ruta.');
      return;
    }

    if (references.length > 0) {
      setArchiveCandidate(route);
      setArchiveReferences(references);
      setMessage('Esta ruta ya contiene informacion historica y no puede eliminarse. Puedes archivarla para dejar de utilizarla sin perder el historial.');
      return;
    }

    const confirmed = window.confirm(`Eliminar definitivamente la ruta "${route.name}" y sus tiendas asignadas?`);

    if (!confirmed) return;

    try {
      await deleteUnusedRoute(route.id);
      setMessage('Ruta eliminada correctamente.');
      await loadPageData();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No fue posible eliminar la ruta.');
      return;
    }
  }

  async function archiveRoute(route: Route) {
    const confirmed = window.confirm(`Archivar la ruta "${route.name}"?`);
    if (!confirmed) return;

    const { error } = await supabase.from('routes').update({ deleted_at: new Date().toISOString() }).eq('id', route.id);

    if (error) {
      setMessage(error.message);
      return;
    }

    setMessage('Ruta archivada correctamente. El historial se conserva y la ruta ya no aparecera en listas activas.');
    setArchiveCandidate(null);
    setArchiveReferences([]);
    await loadPageData();
  }

  function selectStore(routeId: string, storeId: string) {
    setSelectedStoresByRoute((current) => ({
      ...current,
      [routeId]: storeId,
    }));
  }

  async function addStoreToRoute(routeId: string) {
    const storeId = selectedStoresByRoute[routeId];

    if (!storeId) {
      setMessage('Selecciona una tienda');
      return;
    }

    const assignedStores = routeStores.filter((routeStore) => routeStore.route_id === routeId);
    const nextSequence = assignedStores.length + 1;

    const { error } = await supabase.from('route_stores').insert({
      route_id: routeId,
      store_id: storeId,
      sequence: nextSequence,
      is_active: true,
    });

    if (error) {
      setMessage(error.message);
      return;
    }

    setSelectedStoresByRoute((current) => ({
      ...current,
      [routeId]: '',
    }));

    await loadRouteStores();
  }

  async function removeStoreFromRoute(routeStore: RouteStore) {
    const storeName = routeStore.stores?.name ?? 'esta tienda';
    const confirmed = window.confirm(`Quitar ${storeName} de la ruta?`);

    if (!confirmed) return;

    const { error } = await supabase.from('route_stores').delete().eq('id', routeStore.id);

    if (error) {
      setMessage(error.message);
      return;
    }

    await loadRouteStores();
  }

  const routeStoresByRoute = useMemo(() => {
    return routeStores.reduce<Record<string, RouteStore[]>>((groups, routeStore) => {
      const current = groups[routeStore.route_id] ?? [];
      groups[routeStore.route_id] = [...current, routeStore].sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
      return groups;
    }, {});
  }, [routeStores]);

  return (
    <div className="page">
      <p className="section-kicker">MODULO</p>
      <h2>Rutas</h2>

      {message && (
        <section style={{ ...cardStyle, borderColor: archiveCandidate ? '#f59e0b' : '#cbd5e1' }}>
          <p style={{ margin: 0 }}>{message}</p>
          {archiveCandidate && (
            <div style={{ marginTop: '12px' }}>
              <p style={{ marginTop: 0 }}>Referencias encontradas: {archiveReferences.map((reference) => `${reference.label}: ${reference.count}`).join(', ')}</p>
              <button type="button" onClick={() => void archiveRoute(archiveCandidate)} style={dangerButtonStyle}>
                ARCHIVAR RUTA
              </button>
              <button type="button" onClick={() => { setArchiveCandidate(null); setArchiveReferences([]); setMessage(''); }} style={secondaryButtonStyle}>
                Cancelar
              </button>
            </div>
          )}
        </section>
      )}

      <button type="button" onClick={() => setShowForm((current) => !current)} style={primaryButtonStyle}>
        Generar ruta
      </button>

      {showForm && (
        <form onSubmit={createRoute} style={{ ...cardStyle, marginTop: '20px', marginBottom: '20px' }}>
          <h3>Nueva ruta</h3>
          <input
            placeholder="Codigo"
            value={routeCode}
            onChange={(event) => setRouteCode(event.target.value)}
            style={inputStyle}
          />
          <input
            placeholder="Nombre"
            value={routeName}
            onChange={(event) => setRouteName(event.target.value)}
            style={inputStyle}
          />
          <button type="submit" style={primaryButtonStyle}>
            Guardar ruta
          </button>
        </form>
      )}

      <div style={{ marginTop: '20px' }}>
        {loading && <p>Cargando rutas...</p>}

        {!loading &&
          routes.map((route) => (
            <RouteCard
              key={route.id}
              route={route}
              assignedStores={routeStoresByRoute[route.id] ?? []}
              availableStores={stores.filter(
                (store) =>
                  !routeStores.some((routeStore) => routeStore.route_id === route.id && routeStore.store_id === store.id),
              )}
              isEditing={editingRouteId === route.id}
              editCode={editRouteCode}
              editName={editRouteName}
              selectedStoreId={selectedStoresByRoute[route.id] ?? ''}
              onStartEdit={startEditRoute}
              onCancelEdit={cancelEditRoute}
              onEditCodeChange={setEditRouteCode}
              onEditNameChange={setEditRouteName}
              onSaveEdit={updateRoute}
              onDeleteRoute={deleteRoute}
              onSelectStore={selectStore}
              onAddStore={addStoreToRoute}
              onRemoveStore={removeStoreFromRoute}
            />
          ))}
      </div>
    </div>
  );
}

async function deleteUnusedRoute(routeId: string) {
  const { error: routeStoresError } = await supabase.from('route_stores').delete().eq('route_id', routeId);
  if (routeStoresError) throw routeStoresError;

  const { error: routeError } = await supabase.from('routes').delete().eq('id', routeId);
  if (routeError) throw new Error('No fue posible eliminar la ruta. Si contiene historial operativo, debe archivarse.');
}

async function getRouteHistoricalReferences(routeId: string) {
  const checks = [
    { label: 'visitas', table: 'visits', column: 'route_id' },
    { label: 'ventas', table: 'sales', column: 'route_id' },
    { label: 'asignaciones', table: 'route_assignments', column: 'route_id' },
    { label: 'ejecuciones', table: 'route_executions', column: 'route_id' },
    { label: 'cargas', table: 'seller_loads', column: 'route_plan_id' },
    { label: 'cargas', table: 'seller_loads', column: 'route_id' },
    { label: 'route_loads', table: 'route_loads', column: 'route_id' },
    { label: 'route_loads', table: 'route_loads', column: 'route_plan_id' },
    { label: 'recepciones', table: 'route_receptions', column: 'route_id' },
    { label: 'cierres', table: 'route_closures', column: 'route_id' },
    { label: 'cierres', table: 'route_closures', column: 'route_plan_id' },
    { label: 'propuestas de carga', table: 'route_load_proposals', column: 'route_id' },
  ];

  const results = await Promise.all(checks.map((check) => countRouteReference(check.label, check.table, check.column, routeId)));
  return results.filter((reference): reference is RouteReference => Boolean(reference && reference.count > 0));
}

async function countRouteReference(label: string, table: string, column: string, routeId: string) {
  const { count, error } = await supabase.from(table).select(column, { count: 'exact', head: true }).eq(column, routeId);

  if (error) {
    const code = String(error.code ?? '');
    if (code === '42P01' || code === '42703') return null;
    throw error;
  }

  return {
    label,
    table,
    column,
    count: count ?? 0,
  };
}

function RouteCard({
  route,
  assignedStores,
  availableStores,
  isEditing,
  editCode,
  editName,
  selectedStoreId,
  onStartEdit,
  onCancelEdit,
  onEditCodeChange,
  onEditNameChange,
  onSaveEdit,
  onDeleteRoute,
  onSelectStore,
  onAddStore,
  onRemoveStore,
}: RouteCardProps) {
  return (
    <article style={cardStyle}>
      {isEditing ? (
        <div>
          <h3>Editar ruta</h3>
          <input placeholder="Codigo" value={editCode} onChange={(event) => onEditCodeChange(event.target.value)} style={inputStyle} />
          <input placeholder="Nombre" value={editName} onChange={(event) => onEditNameChange(event.target.value)} style={inputStyle} />
          <button type="button" onClick={() => void onSaveEdit()} style={primaryButtonStyle}>
            Guardar cambios
          </button>
          <button type="button" onClick={onCancelEdit} style={secondaryButtonStyle}>
            Cancelar
          </button>
        </div>
      ) : (
        <div>
          <h3>{route.name}</h3>
          <p>Codigo: {route.code}</p>
          <p>Tiendas: {assignedStores.length}</p>
          <p>Estado: Activa</p>
          <button type="button" onClick={() => onStartEdit(route)} style={secondaryButtonStyle}>
            Editar
          </button>
          <button type="button" onClick={() => void onDeleteRoute(route)} style={dangerButtonStyle}>
            Eliminar ruta
          </button>
        </div>
      )}

      <div style={{ marginTop: '16px' }}>
        <select value={selectedStoreId} onChange={(event) => onSelectStore(route.id, event.target.value)} style={inputStyle}>
          <option value="">Selecciona una tienda</option>
          {availableStores.map((store) => (
            <option key={store.id} value={store.id}>
              {store.code ?? 'Sin codigo'} - {store.name}
            </option>
          ))}
        </select>
        <button type="button" onClick={() => void onAddStore(route.id)} style={primaryButtonStyle}>
          Agregar tienda
        </button>
      </div>

      <div style={{ marginTop: '16px' }}>
        {assignedStores.length === 0 && <p>Sin tiendas asignadas.</p>}

        {assignedStores.map((routeStore) => (
          <div
            key={routeStore.id}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              padding: '8px',
              background: '#f8fafc',
              borderRadius: '8px',
              marginBottom: '8px',
            }}
          >
            <span>
              {routeStore.sequence ?? '-'} - {routeStore.stores?.name ?? 'Tienda sin nombre'}
            </span>
            <button
              type="button"
              onClick={() => void onRemoveStore(routeStore)}
              style={dangerButtonStyle}
              aria-label="Eliminar tienda de la ruta"
            >
              ❌
            </button>
          </div>
        ))}
      </div>
    </article>
  );
}
