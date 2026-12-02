import './commercial-map-opportunities.css';
import {Link} from 'react-router-dom';
import { useStableDataState } from '@/lib/react/useStableDataState';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L, { type LatLngBoundsExpression } from 'leaflet';
import { MapContainer, Marker, Popup, TileLayer, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { CheckCircle2, Clock3, Edit, Eye, LocateFixed, MapPin, Navigation, RefreshCw, Route, Search, ShieldAlert, Store } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import type { AppRole } from '@/config/roles';
import type { CommercialMapStore } from '@/domain/stores/storeDuplicateDetection';
import { normalizeStoreText } from '@/domain/stores/storeDuplicateDetection';
import { supabase } from '@/lib/supabase/client';
import { getSyncIdentity } from '@/lib/offline/syncIdentity';

type StoreKind = 'own' | 'matca' | 'partner' | 'missingGps';
type StoreFilter = 'own' | 'matca' | 'partner' | 'missingGps';
const emptyStores: CommercialMapStore[] = [];

const cardStyle = {
  background: '#fff',
  border: '1px solid #e2e8f0',
  borderRadius: '12px',
  padding: '16px',
} satisfies React.CSSProperties;

const actionButtonStyle = {
  border: '1px solid #cbd5e1',
  borderRadius: '10px',
  background: '#fff',
  padding: '8px 10px',
  display: 'inline-flex',
  alignItems: 'center',
  gap: '6px',
  cursor: 'pointer',
  fontWeight: 700,
} satisfies React.CSSProperties;

const disabledButtonStyle = {
  ...actionButtonStyle,
  cursor: 'not-allowed',
  color: '#94a3b8',
  background: '#f8fafc',
} satisfies React.CSSProperties;

const inputStyle = {
  width: '100%',
  border: '1px solid #cbd5e1',
  borderRadius: '10px',
  padding: '11px 12px 11px 38px',
  outline: 'none',
} satisfies React.CSSProperties;

const filterOptions = [
  { label: 'Propias', kind: 'own' as const },
  { label: 'MATCA', kind: 'matca' as const },
  { label: 'Socios', kind: 'partner' as const },
  { label: 'Sin GPS', kind: 'missingGps' as const },
];

export function CommercialMapPage() {
  const navigate = useNavigate();
  const { currentOperator, currentMembership, roles, user } = useAuth();
  const scope = JSON.stringify([user?.id, roles, currentOperator?.id, currentMembership?.operator_id]);
  const activeScope = useRef(scope);
  activeScope.current = scope;
  const mounted = useRef(false);
  const sequence = useRef(0);
  const pending = useRef<{ scope: string; promise: Promise<void> } | null>(null);
  const [snapshot, setSnapshot] = useStableDataState<{ scope: string; stores: CommercialMapStore[] } | null>(null);
  const hasSnapshot = snapshot?.scope === scope;
  const stores = hasSnapshot ? snapshot.stores : emptyStores;
  const [viewReset, setViewReset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [selectedStoreId, setSelectedStoreId] = useState<string | null>(null);
  const [activeFilters, setActiveFilters] = useState<StoreFilter[]>(['own', 'matca', 'partner', 'missingGps']);
  const [searchTerm, setSearchTerm] = useState('');
  const [editPermissions, setEditPermissions] = useStableDataState<Record<string, { status: string; expiresAt: string | null; consumedAt: string | null }>>({});

  const loadCommercialMap = useCallback((force = false): Promise<void> => {
    if (!mounted.current || activeScope.current !== scope || !user?.id) return Promise.resolve();
    if (!force && pending.current?.scope === scope) return pending.current.promise;
    const request = ++sequence.current;
    const identity = getSyncIdentity();
    const current = () => mounted.current && activeScope.current === scope
      && sequence.current === request && getSyncIdentity().generation === identity.generation;
    setLoading(true);
    setMessage(null);

    const promise = (async () => { try {
      const { data, error } = await supabase.rpc('get_commercial_store_map');
      if (!current()) return;
      if (error) throw error;
      const rows = (data ?? []) as CommercialMapStore[];
      setSnapshot({ scope, stores: rows });
      setSelectedStoreId((current) => (current && rows.some((store) => store.store_id === current) ? current : rows[0]?.store_id ?? null));
      if (user?.id && roles.includes('Prospector')) {
        const { data: requests, error: permissionError } = await supabase.from('store_edit_permission_requests')
          .select('store_id, status, expires_at, consumed_at, created_at')
          .eq('requested_by', user.id)
          .order('created_at', { ascending: false });
        if (!current()) return;
        if (permissionError) {
          setEditPermissions({});
          throw permissionError;
        }
        const latestByStore: Record<string, { status: string; expiresAt: string | null; consumedAt: string | null }> = {};
        for (const request of requests ?? []) {
          const storeId = String(request.store_id);
          if (!latestByStore[storeId]) latestByStore[storeId] = { status: request.status, expiresAt: request.expires_at, consumedAt: request.consumed_at };
        }
        setEditPermissions(latestByStore);
      }
    } catch (error) {
      if (!current()) return;
      const failure = error as { code?: string; message?: string };
      if (failure?.code === '42501' || failure?.code?.startsWith('PGRST30')) {
        setSnapshot(null); setEditPermissions({}); setSelectedStoreId(null);
      }
      setMessage(failure?.message || 'No fue posible cargar el mapa comercial.');
    } finally {
      if (current()) setLoading(false);
    } })();
    pending.current = { scope, promise };
    void promise.finally(() => { if (pending.current?.promise === promise) pending.current = null; });
    return promise;
  }, [scope, user?.id]);

  useEffect(() => {
    mounted.current = true;
    setSnapshot(null); setEditPermissions({}); setSelectedStoreId(null);
    void loadCommercialMap();
    return () => { mounted.current = false; sequence.current += 1; pending.current = null; };
  }, [loadCommercialMap]);

  const totals = useMemo(() => buildTotals(stores), [stores]);
  const normalizedSearch = normalizeStoreText(searchTerm);
  const filteredStores = useMemo(() => {
    return stores.filter((store) => {
      if (!activeFilters.includes(getStoreKind(store))) return false;
      if (!normalizedSearch) return true;
      return getStoreSearchText(store).includes(normalizedSearch);
    });
  }, [activeFilters, normalizedSearch, stores]);
  const storesWithGps = filteredStores.filter((store) => hasGps(store));
  const storesWithoutGps = filteredStores.filter((store) => !hasGps(store));
  const mapBounds = getLeafletBounds(storesWithGps);
  const selectedStore = filteredStores.find((store) => store.store_id === selectedStoreId) ?? filteredStores[0] ?? null;

  useEffect(() => {
    if (!selectedStore && filteredStores.length > 0) {
      setSelectedStoreId(filteredStores[0].store_id);
    }
  }, [filteredStores, selectedStore]);

  function toggleFilter(kind: StoreFilter) {
    setActiveFilters((current) => {
      if (current.includes(kind)) {
        const next = current.filter((item) => item !== kind);
        return next.length > 0 ? next : current;
      }
      return [...current, kind];
    });
  }

  function resetView() {
    setViewReset(value => value + 1);
    setSelectedStoreId(filteredStores[0]?.store_id ?? null);
  }

  async function requestStoreEdit(store: CommercialMapStore) {
    const operatorId = currentOperator?.id ?? currentMembership?.operator_id;
    if (!operatorId || !user?.id) {
      setMessage('No se encontró tu usuario u operador para enviar la solicitud.');
      return;
    }
    const { error } = await supabase.from('store_edit_permission_requests').insert({
      store_id: store.store_id,
      operator_id: operatorId,
      requested_by: user.id,
      reason: 'Solicitud de permiso de edición desde el mapa comercial.',
    });
    if (error) {
      setMessage(error.code === '23505' ? 'Ya tienes una solicitud pendiente para esta tienda.' : error.message);
      return;
    }
    await loadCommercialMap(true);
    setMessage(`Solicitud enviada a administración para editar ${store.store_name}.`);
  }

  return (
    <div className="page commercial-map-page">
      <div className="commercial-map-header">
        <div>
          <p className="section-kicker">MULTIOPERADOR</p>
          <h2>Mapa comercial</h2>{roles.some(r=>r==='Administrador'||r==='Supervisor')&&<Link className="commercial-opportunities-link" to="/mapa-comercial/clientes-nuevos"><span className="commercial-opportunities-icon"><Store size={20}/></span><span><strong>Buscar clientes nuevos</strong><small>Prepara un recorrido extra cerca de tus rutas</small></span><Navigation size={18} aria-hidden="true"/></Link>}
          <p className="page-description">Vista territorial de tiendas propias y referencias limitadas de otros operadores para evitar duplicidad operativa.</p>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {roles.includes('Prospector') ? (
            <button type="button" onClick={() => void loadCommercialMap()} style={actionButtonStyle} title="Actualizar solicitudes y permisos">
              <RefreshCw size={16} /> Actualizar
            </button>
          ) : null}
          <button type="button" onClick={resetView} style={actionButtonStyle} className="commercial-map-center-button">
            <LocateFixed size={16} /> Centrar
          </button>
        </div>
      </div>

      {message && (
        <section style={{ ...cardStyle, borderColor: '#f59e0b', marginBottom: '16px' }}>
          <p style={{ margin: 0 }}>{message}</p>
        </section>
      )}

      <section className="commercial-map-toolbar">
        <label style={{ position: 'relative' }}>
          <Search size={18} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: '#64748b' }} />
          <input
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.target.value)}
            placeholder="Buscar por tienda, codigo, operador o direccion"
            style={inputStyle}
          />
        </label>
        <button type="button" onClick={resetView} style={actionButtonStyle} className="commercial-map-toolbar-center">
          <LocateFixed size={16} />
          Centrar
        </button>
      </section>

      <section className="commercial-map-filters">
        {filterOptions.map((item) => {
          const active = activeFilters.includes(item.kind);
          return (
            <button
              key={item.kind}
              type="button"
              onClick={() => toggleFilter(item.kind)}
              className="commercial-map-filter"
              style={{
                ...cardStyle,
                textAlign: 'left',
                cursor: 'pointer',
                borderColor: active ? getKindColor(item.kind) : '#e2e8f0',
                boxShadow: active ? `0 0 0 2px ${getKindColor(item.kind)}22` : 'none',
                opacity: active ? 1 : 0.55,
              }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: '8px', color: getKindColor(item.kind), fontWeight: 900 }}>
                <MapPin size={18} />
                {item.label}
              </span>
              <strong className="commercial-map-filter-count">{totals[item.kind]}</strong>
            </button>
          );
        })}
      </section>

      <section className="commercial-map-layout">
        <div style={cardStyle} className="commercial-map-card">
          {loading && <p role="status">{hasSnapshot ? 'Actualizando mapa…' : 'Cargando mapa...'}</p>}

          {hasSnapshot && (
            <div className="commercial-map-canvas">
              {storesWithGps.length === 0 && (
                <div className="commercial-map-empty">
                  <div>
                    <MapPin size={36} />
                    <p>No hay tiendas con coordenadas GPS para dibujar en el mapa.</p>
                  </div>
                </div>
              )}

              {storesWithGps.length > 0 && (
                <MapContainer center={getMapCenter(storesWithGps)} zoom={13} style={{ height: '100%', width: '100%' }} scrollWheelZoom>
                  <TileLayer
                    attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
                    url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                  />
                  <FitVisibleMarkers bounds={mapBounds} reset={viewReset} />
                  {selectedStore && hasGps(selectedStore) ? <CenterSelectedStore store={selectedStore} /> : null}
                  {storesWithGps.map((store) => {
                    const kind = getStoreKind(store);
                    const selected = selectedStore?.store_id === store.store_id;
                    return (
                      <Marker
                        key={store.store_id}
                        position={[Number(store.latitude), Number(store.longitude)]}
                        icon={createStoreMarkerIcon(kind, selected)}
                        eventHandlers={{ click: () => setSelectedStoreId(store.store_id) }}
                      >
                        <Popup>
                          <strong>{store.store_name}</strong>
                          <br />
                          {store.owner_operator_name}
                          <br />
                          {getKindLabel(kind)}
                        </Popup>
                      </Marker>
                    );
                  })}
                </MapContainer>
              )}
            </div>
          )}
        </div>

        <aside className="commercial-map-aside">
          <section style={cardStyle}>
            <h3 style={{ marginTop: 0 }}>Operador actual</h3>
            <p style={{ margin: '0 0 10px' }}>{currentOperator?.name ?? 'Sin operador activo'}</p>
            <p style={{ margin: 0, color: '#64748b' }}>{filteredStores.length} tiendas visibles con los filtros actuales.</p>
          </section>

          {selectedStore && (
            <StoreDetailCard
              store={selectedStore}
              roles={roles}
              editPermission={editPermissions[selectedStore.store_id]}
              onNavigate={navigate}
              onRequestEdit={() => void requestStoreEdit(selectedStore)}
            />
          )}

          <StoreList
            title="Tiendas con GPS"
            stores={storesWithGps}
            selectedStoreId={selectedStore?.store_id ?? null}
            onSelect={setSelectedStoreId}
          />

          <StoreList
            title="Tiendas sin GPS"
            stores={storesWithoutGps}
            selectedStoreId={selectedStore?.store_id ?? null}
            onSelect={setSelectedStoreId}
          />
        </aside>
      </section>
    </div>
  );
}

function StoreList({
  title,
  stores,
  selectedStoreId,
  onSelect,
}: {
  title: string;
  stores: CommercialMapStore[];
  selectedStoreId: string | null;
  onSelect: (storeId: string) => void;
}) {
  return (
    <section style={cardStyle} className="commercial-map-list-card">
      <h3 style={{ marginTop: 0 }}>{title}</h3>
      {stores.length === 0 && <p>No hay tiendas para mostrar.</p>}
      {stores.map((store) => {
        const kind = getStoreKind(store);
        const selected = selectedStoreId === store.store_id;
        return (
          <button
            key={store.store_id}
            type="button"
            onClick={() => onSelect(store.store_id)}
            style={{
              width: '100%',
              textAlign: 'left',
              border: selected ? `1px solid ${getKindColor(kind)}` : '1px solid #e2e8f0',
              background: selected ? '#f8fafc' : '#fff',
              borderRadius: '10px',
              padding: '10px',
              marginBottom: '8px',
              cursor: 'pointer',
            }}
          >
            <strong>{store.store_name}</strong>
            <span style={{ display: 'block', color: '#64748b', fontSize: '13px' }}>{store.store_code ?? 'Sin codigo'} - {store.owner_operator_name}</span>
            <span style={{ display: 'block', color: '#64748b', fontSize: '12px' }}>{store.address ?? store.reference ?? 'Sin ubicacion textual'}</span>
          </button>
        );
      })}
    </section>
  );
}

function StoreDetailCard({ store, roles, editPermission, onNavigate, onRequestEdit }: {
  store: CommercialMapStore;
  roles: AppRole[];
  editPermission?: { status: string; expiresAt: string | null; consumedAt: string | null };
  onNavigate: (path: string) => void;
  onRequestEdit: () => void;
}) {
  const kind = getStoreKind(store);
  const canManageRoutes = roles.includes('Administrador') || roles.includes('Supervisor');
  const canVisit = roles.includes('Administrador') || roles.includes('Vendedor');
  const isProspector = roles.includes('Prospector');
  const canEditDirectly = canManageRoutes || (!isProspector && store.is_own_store);
  const editPermissionActive = editPermission?.status === 'APPROVED'
    && !editPermission.consumedAt
    && Boolean(editPermission.expiresAt && Date.parse(editPermission.expiresAt) > Date.now());
  const mapsUrl = hasGps(store) ? `https://www.google.com/maps?q=${Number(store.latitude)},${Number(store.longitude)}` : null;

  return (
    <section style={{ ...cardStyle, borderColor: getKindColor(kind) }} className="commercial-map-detail-card">
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: getKindColor(kind), fontWeight: 900 }}>
        <Store size={18} />
        {getKindLabel(kind)}
      </span>
      <h3 style={{ marginBottom: '6px' }}>{store.store_name}</h3>
      <p style={{ margin: '0 0 4px', color: '#475569' }}>{store.address ?? 'Direccion no disponible'}</p>
      <p style={{ margin: '0 0 12px', color: '#64748b' }}>{store.reference ?? 'Sin referencia'}</p>
      <p style={{ margin: '0 0 12px' }}>
        Operador: <strong>{store.owner_operator_name}</strong>
      </p>

      {store.is_own_store ? (
        <div className="commercial-map-actions">
          <button type="button" style={actionButtonStyle} onClick={() => onNavigate(`/tiendas?storeId=${store.store_id}`)}>
            <Eye size={16} />
            Ver detalle
          </button>
          {canEditDirectly ? (
            <button type="button" style={actionButtonStyle} onClick={() => onNavigate(`/tiendas?storeId=${store.store_id}&edit=1`)}>
              <Edit size={16} /> Editar
            </button>
          ) : isProspector && editPermissionActive ? (
            <button type="button" style={{ ...actionButtonStyle, color: '#166534', borderColor: '#86efac' }} onClick={() => onNavigate(`/prospectos/tienda/${store.store_id}/editar`)}>
              <CheckCircle2 size={16} /> Editar autorizado
            </button>
          ) : isProspector ? (
            <button type="button" style={actionButtonStyle} onClick={onRequestEdit} disabled={editPermission?.status === 'PENDING'}>
              {editPermission?.status === 'PENDING' ? <Clock3 size={16} /> : <Edit size={16} />}
              {editPermission?.status === 'PENDING' ? 'Solicitud pendiente' : 'Solicitar permiso para editar'}
            </button>
          ) : null}
          {canManageRoutes ? (
            <button type="button" style={actionButtonStyle} onClick={() => onNavigate('/rutas')}>
              <Route size={16} />
              Asignar a ruta
            </button>
          ) : (
            <button type="button" style={disabledButtonStyle} disabled>Ruta no disponible</button>
          )}
          {canVisit ? (
            <button type="button" style={actionButtonStyle} onClick={() => onNavigate(`/visit/${store.store_id}?returnTo=/mapa-comercial`)}>
              <Navigation size={16} />
              Visitar
            </button>
          ) : (
            <button type="button" style={disabledButtonStyle} disabled>Visita no disponible</button>
          )}
          {mapsUrl ? (
            <button type="button" style={actionButtonStyle} onClick={() => window.open(mapsUrl, '_blank', 'noopener,noreferrer')}>
              <MapPin size={16} />
              Abrir mapa
            </button>
          ) : null}
        </div>
      ) : (
        <div style={{ display: 'grid', gap: '8px' }}>
          <p style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#92400e', margin: 0 }}>
            <ShieldAlert size={18} />
            Referencia territorial limitada: esta tienda pertenece a otro operador.
          </p>
          <div className="commercial-map-actions">
            <button type="button" style={disabledButtonStyle} disabled>Editar bloqueado</button>
            <button type="button" style={disabledButtonStyle} disabled>Visita bloqueada</button>
            <button type="button" style={disabledButtonStyle} disabled>Ruta bloqueada</button>
            <button type="button" style={disabledButtonStyle} disabled>Duplicado bloqueado</button>
            {mapsUrl ? (
              <button type="button" style={actionButtonStyle} onClick={() => window.open(mapsUrl, '_blank', 'noopener,noreferrer')}>
                <MapPin size={16} />
                Abrir mapa
              </button>
            ) : null}
          </div>
        </div>
      )}
    </section>
  );
}

function getStoreKind(store: CommercialMapStore): StoreKind {
  if (!hasGps(store)) return 'missingGps';
  if (store.is_own_store) return 'own';
  if (store.owner_operator_code === 'MATCA' || store.owner_operator_type === 'OWNER') return 'matca';
  return 'partner';
}

function getKindLabel(kind: StoreKind) {
  if (kind === 'own') return 'Tienda propia';
  if (kind === 'matca') return 'Tienda MATCA';
  if (kind === 'partner') return 'Tienda de Socio';
  return 'Sin GPS';
}

function getKindColor(kind: StoreKind) {
  if (kind === 'own') return '#2563eb';
  if (kind === 'matca') return '#16a34a';
  if (kind === 'partner') return '#f97316';
  return '#64748b';
}

function getKindInitial(kind: StoreKind) {
  if (kind === 'own') return 'P';
  if (kind === 'matca') return 'M';
  if (kind === 'partner') return 'S';
  return 'G';
}

function hasGps(store: CommercialMapStore) {
  return Number.isFinite(Number(store.latitude)) && Number.isFinite(Number(store.longitude));
}

function getStoreSearchText(store: CommercialMapStore) {
  return normalizeStoreText([
    store.store_name,
    store.store_code,
    store.owner_operator_name,
    store.owner_operator_code,
    store.address,
    store.reference,
  ].filter(Boolean).join(' '));
}

function buildTotals(stores: CommercialMapStore[]) {
  return {
    own: stores.filter((store) => getStoreKind(store) === 'own').length,
    matca: stores.filter((store) => getStoreKind(store) === 'matca').length,
    partner: stores.filter((store) => getStoreKind(store) === 'partner').length,
    missingGps: stores.filter((store) => getStoreKind(store) === 'missingGps').length,
  };
}

function getLeafletBounds(stores: CommercialMapStore[]): LatLngBoundsExpression | null {
  const points = stores
    .filter(hasGps)
    .map((store) => [Number(store.latitude), Number(store.longitude)] as [number, number]);
  return points.length > 0 ? points : null;
}

function getMapCenter(stores: CommercialMapStore[]): [number, number] {
  const points = stores.filter(hasGps);
  if (points.length === 0) return [19.4326, -99.1332];

  const totals = points.reduce(
    (acc, store) => ({
      latitude: acc.latitude + Number(store.latitude),
      longitude: acc.longitude + Number(store.longitude),
    }),
    { latitude: 0, longitude: 0 },
  );

  return [totals.latitude / points.length, totals.longitude / points.length];
}

function FitVisibleMarkers({ bounds, reset }: { bounds: LatLngBoundsExpression | null; reset: number }) {
  const map = useMap();
  const signature = JSON.stringify(bounds);

  useEffect(() => {
    if (!bounds) return;
    map.fitBounds(bounds, { padding: [34, 34], maxZoom: 16 });
  }, [signature, map, reset]); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
}

function CenterSelectedStore({ store }: { store: CommercialMapStore }) {
  const map = useMap();
  const { store_id: id, latitude, longitude } = store;

  useEffect(() => {
    if (!hasGps(store)) return;
    map.flyTo([Number(store.latitude), Number(store.longitude)], Math.max(map.getZoom(), 15), {
      duration: 0.45,
    });
  }, [map, id, latitude, longitude]); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
}

function createStoreMarkerIcon(kind: StoreKind, selected: boolean) {
  const size = selected ? 38 : 30;
  const color = getKindColor(kind);
  const label = getKindInitial(kind);

  return L.divIcon({
    className: '',
    iconSize: [size, size],
    iconAnchor: [size / 2, size],
    popupAnchor: [0, -size],
    html: `
      <div style="
        width:${size}px;
        height:${size}px;
        border-radius: 999px 999px 999px 4px;
        transform: rotate(-45deg);
        background:${color};
        border:${selected ? 4 : 3}px solid ${selected ? '#0f172a' : '#fff'};
        box-shadow:0 10px 24px rgba(15,23,42,.28);
        display:grid;
        place-items:center;
      ">
        <span style="
          transform: rotate(45deg);
          color:#fff;
          font-size:11px;
          font-weight:900;
          line-height:1;
        ">${label}</span>
      </div>
    `,
  });
}
