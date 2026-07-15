import { FormEvent, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase/client';

type Route = {
  id: string;
  code: string;
  name: string;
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

export function RoutesPage() {
  const [routes, setRoutes] = useState<Route[]>([]);
  const [routeStores, setRouteStores] = useState<RouteStore[]>([]);
  const [stores, setStores] = useState<Store[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [routeCode, setRouteCode] = useState('');
  const [routeName, setRouteName] = useState('');
  const [editingRouteId, setEditingRouteId] = useState<string | null>(null);
  const [editRouteCode, setEditRouteCode] = useState('');
  const [editRouteName, setEditRouteName] = useState('');
  const [selectedStoresByRoute, setSelectedStoresByRoute] = useState<Record<string, string>>({});

  async function loadRoutes() {
    const { data, error } = await supabase.from('routes').select('id, code, name').order('name');

    if (error) {
      alert(error.message);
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
      alert(error.message);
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
      alert(error.message);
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
      alert('Completa todos los campos');
      return;
    }

    const { error } = await supabase.from('routes').insert({
      code: routeCode.trim(),
      name: routeName.trim(),
    });

    if (error) {
      alert(error.message);
      return;
    }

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
      alert('Completa codigo y nombre');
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
      alert(error.message);
      return;
    }

    cancelEditRoute();
    await loadRoutes();
  }

  async function deleteRoute(route: Route) {
    const confirmed = window.confirm(`Eliminar la ruta "${route.name}" y sus tiendas asignadas?`);

    if (!confirmed) return;

    const { error: routeStoresError } = await supabase.from('route_stores').delete().eq('route_id', route.id);

    if (routeStoresError) {
      alert(routeStoresError.message);
      return;
    }

    const { error: routeError } = await supabase.from('routes').delete().eq('id', route.id);

    if (routeError) {
      alert(routeError.message);
      return;
    }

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
      alert('Selecciona una tienda');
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
      alert(error.message);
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
      alert(error.message);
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
