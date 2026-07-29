import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import { createDevTestRouteForSeller } from '@/domain/routes/devRouteFactory';
import { RouteAssignment, RouteExecution, RouteStoreStop, RouteVisit } from '@/domain/routes/types';
import {
  arrivalSettings,
  calculateRouteProgress,
  estimateRouteKilometers,
  getActiveSellerRouteExecutionOfflineFirst,
  getRouteAssignmentOfflineFirst,
  getEstimatedRemainingMinutes,
  getPrimaryLocation,
  getRouteExecutionForAssignmentOfflineFirst,
  getRouteStopsOfflineFirst,
  getRouteVisitsOfflineFirst,
  startRouteExecution,
  updateRouteExecutionCurrentStoreOffline,
} from '@/domain/routes/routeExecution';
import { useArrivalDetection } from '@/features/seller/route-execution/useArrivalDetection';
import {
  getCachedRouteAssignmentForRoute,
} from '@/lib/offline/localRouteRepository';
import { getLocalInventoryForSeller } from '@/lib/offline/localInventoryRepository';
import {
  getCachedRouteLoadItems,
  getCachedRouteLoadsBySeller,
  receiveRouteLoad,
} from '@/lib/offline/localRouteLoadRepository';

type VisitActivation = 'AUTOMATICA' | 'MANUAL';
type RouteScreenState = 'NO_ROUTE' | 'ROUTE_ASSIGNED' | 'ROUTE_ACTIVE' | 'ROUTE_COMPLETED';

const panelStyle = {
  background: '#fff',
  border: '1px solid #ddd',
  borderRadius: '12px',
  padding: '18px',
  marginTop: '16px',
} satisfies React.CSSProperties;

const primaryButtonStyle = {
  width: '100%',
  padding: '14px',
  border: 'none',
  borderRadius: '10px',
  background: '#2563eb',
  color: '#fff',
  fontWeight: 800,
  cursor: 'pointer',
} satisfies React.CSSProperties;

const secondaryButtonStyle = {
  width: '100%',
  padding: '14px',
  border: '1px solid #cbd5e1',
  borderRadius: '10px',
  background: '#fff',
  color: '#17202a',
  fontWeight: 800,
  cursor: 'pointer',
} satisfies React.CSSProperties;

export function RouteExecutionPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [assignment, setAssignment] = useState<RouteAssignment | null>(null);
  const [stops, setStops] = useState<RouteStoreStop[]>([]);
  const [visits, setVisits] = useState<RouteVisit[]>([]);
  const [execution, setExecution] = useState<RouteExecution | null>(null);
  const [routeState, setRouteState] = useState<RouteScreenState>('NO_ROUTE');
  const [loading, setLoading] = useState(true);
  const [routeLoadMessage, setRouteLoadMessage] = useState('');
  const [gpsEnabled, setGpsEnabled] = useState(false);
  const [autoOpening, setAutoOpening] = useState(false);
  const [creatingDevRoute, setCreatingDevRoute] = useState(false);
  const [pendingLoad, setPendingLoad] = useState<Record<string, unknown> | null>(null);
  const [pendingLoadItems, setPendingLoadItems] = useState<Record<string, unknown>[]>([]);
  const [loadReceived, setLoadReceived] = useState(false);
  const [sellerInventory, setSellerInventory] = useState<Record<string, unknown>[]>([]);

  const progress = useMemo(() => calculateRouteProgress(stops, visits), [stops, visits]);
  const nextLocation = getPrimaryLocation(progress.nextStop);
  const estimatedKilometers = useMemo(() => estimateRouteKilometers(stops), [stops]);
  const routeStartedAt = execution?.started_at ?? null;
  const elapsedMinutes = routeStartedAt ? Math.max(Math.floor((Date.now() - new Date(routeStartedAt).getTime()) / 60000), 0) : 0;
  const remainingMinutes = getEstimatedRemainingMinutes(progress.pendingStores);
  const isRouteActive = execution?.status === 'active';

  const loadRoute = useCallback(async () => {
    if (!user) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setRouteLoadMessage('');

    try {
      const [sellerLoads, inventory] = await Promise.all([
        getCachedRouteLoadsBySeller(user.id).catch(() => []),
        getLocalInventoryForSeller(user.id).catch(() => []),
      ]);
      const currentPendingLoad =
        sellerLoads.find((load) => !load.inventory_applied_at && !load.inventoryAppliedAt && load.status !== 'received') ?? null;

      setPendingLoad(currentPendingLoad);
      setPendingLoadItems(currentPendingLoad ? await getCachedRouteLoadItems(String(currentPendingLoad.id)) : []);
      setSellerInventory(inventory);

      const activeExecution = await getActiveSellerRouteExecutionOfflineFirst(user.id);

      if (!activeExecution) {
        const activeAssignment = await getRouteAssignmentOfflineFirst(user.id);

        if (!activeAssignment) {
          clearRouteState('Actualmente no existe una ruta asignada.');
          return;
        }

        const assignmentExecution = await getRouteExecutionForAssignmentOfflineFirst(activeAssignment.id, user.id);
        if (assignmentExecution && assignmentExecution.status !== 'active') {
          const [routeStops, routeVisits] = await Promise.all([
            getRouteStopsOfflineFirst(activeAssignment.route_id),
            getRouteVisitsOfflineFirst(activeAssignment.route_id, user.id),
          ]);
          setAssignment(activeAssignment);
          setStops(routeStops);
          setVisits(routeVisits);
          setExecution(assignmentExecution);
          setGpsEnabled(false);
          setRouteState('ROUTE_COMPLETED');
          return;
        }

        const routeStops = await getRouteStopsOfflineFirst(activeAssignment.route_id);
        setAssignment(activeAssignment);
        setStops(routeStops);
        setVisits([]);
        setExecution(null);
        setGpsEnabled(false);
        setRouteState('ROUTE_ASSIGNED');
        return;
      }

      const activeAssignment = await getRouteAssignmentForExecution(user.id, activeExecution);
      setAssignment(activeAssignment);

      const [routeStops, routeVisits] = await Promise.all([
        getRouteStopsOfflineFirst(activeExecution.route_id),
        getRouteVisitsOfflineFirst(activeExecution.route_id, user.id),
      ]);

      setStops(routeStops);
      setVisits(routeVisits);
      setExecution(activeExecution);
      setGpsEnabled(activeExecution.status === 'active');
      setRouteState('ROUTE_ACTIVE');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'No fue posible cargar la ruta';
      setRouteLoadMessage(message);
      setRouteState('NO_ROUTE');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadRoute();
  }, [loadRoute]);

  useEffect(() => {
    const refreshRouteWhenOnline = () => {
      void loadRoute();
    };

    window.addEventListener('online', refreshRouteWhenOnline);

    return () => {
      window.removeEventListener('online', refreshRouteWhenOnline);
    };
  }, [loadRoute]);

  useEffect(() => {
    if (!execution || !progress.nextStop) return;
    if (execution.status !== 'active') return;
    if (execution.current_store_id === progress.nextStop.store_id) return;

    updateRouteExecutionCurrentStoreOffline(execution.id, progress.nextStop.store_id)
      .then(setExecution)
      .catch((error) => console.error('[RouteExecutionPage] could not update current store', error));
  }, [execution, progress.nextStop]);

  const openVisit = useCallback(
    (stop: RouteStoreStop, activation: VisitActivation) => {
      if (!assignment || autoOpening) return;

      setAutoOpening(true);

      const query = new URLSearchParams({
        routeId: assignment.route_id,
        activation,
        guided: '1',
      });

      navigate(`/visit/${stop.store_id}?${query.toString()}`);
    },
    [assignment, autoOpening, navigate],
  );

  const target =
    nextLocation?.latitude !== null && nextLocation?.longitude !== null && nextLocation?.latitude !== undefined && nextLocation?.longitude !== undefined
      ? {
          latitude: Number(nextLocation.latitude),
          longitude: Number(nextLocation.longitude),
        }
      : null;

  const arrival = useArrivalDetection({
    target,
    enabled: gpsEnabled && isRouteActive && Boolean(progress.nextStop),
    radiusMeters: arrivalSettings.radiusMeters,
    minSeconds: arrivalSettings.minSeconds,
    onArrived: () => {
      if (progress.nextStop) {
        openVisit(progress.nextStop, 'AUTOMATICA');
      }
    },
  });

  async function startRoute() {
    if (!assignment || !user) return;
    if (execution?.status === 'active') {
      if (progress.nextStop) openVisit(progress.nextStop, 'MANUAL');
      return;
    }

    try {
      const startedExecution = await startRouteExecution(assignment, user.id, progress.nextStop?.store_id ?? null);
      setExecution(startedExecution);
      setGpsEnabled(true);
      setRouteState('ROUTE_ACTIVE');
      if (progress.nextStop) openVisit(progress.nextStop, 'MANUAL');
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : typeof error === 'object' && error !== null && 'message' in error
            ? String((error as { message: unknown }).message)
            : 'No fue posible iniciar la ruta';

      setRouteLoadMessage(message);
    }
  }

  async function receivePendingLoad() {
    if (!pendingLoad || !user) return;

    try {
      await receiveRouteLoad(String(pendingLoad.id), user.email ?? user.id);
      setPendingLoad(null);
      setPendingLoadItems([]);
      setLoadReceived(true);
      setSellerInventory(await getLocalInventoryForSeller(user.id).catch(() => []));
      void loadRoute();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'No fue posible recibir la carga';
      setRouteLoadMessage(message);
    }
  }

  async function createTestRoute() {
    if (!user || creatingDevRoute) return;

    setCreatingDevRoute(true);
    try {
      await createDevTestRouteForSeller(user.id);
      await loadRoute();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'No fue posible crear la ruta de prueba';
      setRouteLoadMessage(message);
    } finally {
      setCreatingDevRoute(false);
    }
  }

  if (loading) {
    return (
      <div className="page">
        <p>Cargando ruta...</p>
      </div>
    );
  }

  return (
    <div className="page">
      {import.meta.env.DEV && (
        <section style={{ ...panelStyle, borderColor: '#f59e0b', background: '#fffbeb' }}>
          <p className="section-kicker">MODO DE PRUEBAS</p>
          <h3>Ruta de prueba</h3>
          <p>Crea una ruta real de desarrollo con 3 tiendas, asignacion, ejecucion y carga del vendedor.</p>
          <button
            type="button"
            onClick={() => void createTestRoute()}
            disabled={creatingDevRoute || loading}
            style={{
              ...secondaryButtonStyle,
              background: creatingDevRoute ? '#f1f5f9' : '#fff',
              cursor: creatingDevRoute || loading ? 'not-allowed' : 'pointer',
            }}
          >
            {creatingDevRoute ? 'Creando ruta de prueba...' : 'Crear ruta de prueba'}
          </button>
        </section>
      )}

      {routeState === 'NO_ROUTE' && (
        <>
          <p className="section-kicker">RUTA</p>
          <h2>Sin ruta asignada</h2>
          <p className="page-description">{routeLoadMessage || 'Actualmente no existe una ruta asignada.'}</p>
        </>
      )}

      {pendingLoad && (
        <section style={panelStyle}>
          <p className="section-kicker">Carga pendiente</p>
          <h2>Carga pendiente</h2>
          <p>
            <strong>Supervisor:</strong> {String(pendingLoad.created_by ?? pendingLoad.loaded_by ?? pendingLoad.actor ?? 'No registrado')}
          </p>
          <p>
            <strong>Folio:</strong> {String(pendingLoad.load_number ?? pendingLoad.id)}
          </p>
          <div style={{ marginTop: '14px' }}>
            <strong>Productos:</strong>
            {pendingLoadItems.length === 0 ? (
              <p>Sin productos cargados localmente.</p>
            ) : (
              <div style={{ display: 'grid', gap: '8px', marginTop: '10px' }}>
                {pendingLoadItems.map((item) => (
                  <div key={String(item.id)} style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                    <span>{String(item.product_name ?? item.product_id ?? 'Producto')}</span>
                    <strong>{Number(item.quantity ?? item.loaded_quantity ?? item.planned_quantity ?? 0)}</strong>
                  </div>
                ))}
              </div>
            )}
          </div>
          <button type="button" onClick={() => void receivePendingLoad()} style={{ ...primaryButtonStyle, marginTop: '18px' }}>
            RECIBIR CARGA
          </button>
        </section>
      )}

      {!pendingLoad && loadReceived && (
        <section style={{ ...panelStyle, borderColor: '#16a34a', background: '#f0fdf4' }}>
          <h3>Carga recibida correctamente.</h3>
          <button type="button" onClick={() => void startRoute()} style={primaryButtonStyle}>
            INICIAR JORNADA
          </button>
        </section>
      )}

      {routeState !== 'NO_ROUTE' && assignment && !pendingLoad && (
        <>
          <p className="section-kicker">{getRouteStateLabel(routeState)}</p>
          <h2>
            {assignment.routes?.code} - {assignment.routes?.name}
          </h2>
        </>
      )}

      {routeState !== 'NO_ROUTE' && assignment && !pendingLoad && (
      <section style={panelStyle}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: '12px' }}>
          <Metric label="Tiendas" value={progress.totalStores} />
          <Metric label="Completadas" value={progress.completedStores} />
          <Metric label="Pendientes" value={progress.pendingStores} />
          <Metric label="Kilometros est." value={`${estimatedKilometers} km`} />
        </div>

        <div style={{ marginTop: '16px' }}>
          <strong>Progreso</strong>
          <div style={{ height: '10px', background: '#e5e7eb', borderRadius: '999px', marginTop: '8px' }}>
            <div
              style={{
                width: `${progress.percent}%`,
                height: '10px',
                background: '#16a34a',
                borderRadius: '999px',
              }}
            />
          </div>
          <p>
            {progress.completedStores} / {progress.totalStores} tiendas completadas · {progress.percent}%
          </p>
          <p>
            Tiempo transcurrido: {elapsedMinutes} min · Tiempo estimado restante: {remainingMinutes} min
          </p>
        </div>
      </section>
      )}

      {routeState === 'ROUTE_ASSIGNED' && assignment && !pendingLoad && !loadReceived && (
        <section style={panelStyle}>
          <h3>INICIAR JORNADA</h3>
          <p>Fecha: {new Date().toLocaleDateString()}</p>
          <p>Hora: {new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>
          <p>Ruta: {assignment.routes?.code} - {assignment.routes?.name}</p>
          <p>Tiendas: {progress.totalStores}</p>
          <p>Inventario disponible: {sellerInventory.reduce((sum, item) => sum + Number(item.quantity ?? 0), 0)} piezas</p>
          <button type="button" onClick={() => void startRoute()} style={primaryButtonStyle}>
            COMENZAR
          </button>
        </section>
      )}

      {routeState === 'ROUTE_COMPLETED' && (
        <section style={panelStyle}>
          <h3>Ruta finalizada</h3>
          <p>La jornada fue finalizada correctamente. Actualmente no hay una ruta activa para trabajar.</p>
        </section>
      )}

      {routeState === 'ROUTE_ACTIVE' && isRouteActive && !pendingLoad && (
        <section style={panelStyle}>
          <h3>Siguiente tienda</h3>

          {!progress.nextStop && <p>Ruta finalizada.</p>}

          {progress.nextStop && (
            <>
              <h2>{progress.nextStop.stores?.name ?? 'Tienda sin nombre'}</h2>
              <p>{nextLocation?.address ?? 'Sin direccion registrada'}</p>
              <p>{nextLocation?.reference ?? 'Sin referencia registrada'}</p>

              <div style={{ display: 'grid', gap: '10px', marginTop: '16px' }}>
                {target && (
                  <button
                    type="button"
                    onClick={() => window.open(`https://www.google.com/maps?q=${target.latitude},${target.longitude}`, '_blank')}
                    style={secondaryButtonStyle}
                  >
                    Navegar
                  </button>
                )}

                <button type="button" onClick={() => openVisit(progress.nextStop!, 'MANUAL')} style={primaryButtonStyle}>
                  ABRIR VISITA
                </button>
              </div>

              <div style={{ marginTop: '16px', padding: '12px', background: '#f8fafc', borderRadius: '8px' }}>
                <strong>GPS de llegada</strong>
                <p>Radio: {arrivalSettings.radiusMeters} m · Tiempo minimo: {arrivalSettings.minSeconds} s</p>
                <p>Distancia actual: {arrival.distanceMeters !== null ? `${arrival.distanceMeters} m` : 'esperando GPS'}</p>
                <p>Tiempo dentro del radio: {arrival.secondsInside} s</p>
                {arrival.error && <p style={{ color: '#b91c1c' }}>{arrival.error}</p>}
              </div>
            </>
          )}
        </section>
      )}

    </div>
  );

  function clearRouteState(message: string) {
    setAssignment(null);
    setStops([]);
    setVisits([]);
    setExecution(null);
    setGpsEnabled(false);
    setRouteState('NO_ROUTE');
    setRouteLoadMessage(message);
  }
}

function getRouteStateLabel(routeState: RouteScreenState) {
  if (routeState === 'ROUTE_ACTIVE') return 'RUTA ACTIVA';
  if (routeState === 'ROUTE_COMPLETED') return 'RUTA FINALIZADA';
  return 'RUTA ASIGNADA';
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return (
    <div style={{ padding: '12px', background: '#f8fafc', borderRadius: '8px' }}>
      <p style={{ margin: 0, color: '#64748b', fontSize: '13px' }}>{label}</p>
      <strong style={{ fontSize: '22px' }}>{value}</strong>
    </div>
  );
}

async function getRouteAssignmentForExecution(sellerId: string, execution: RouteExecution) {
  const activeAssignment = await getRouteAssignmentOfflineFirst(sellerId).catch(() => null);
  if (activeAssignment?.route_id === execution.route_id) return activeAssignment;

  const cachedAssignment = (await getCachedRouteAssignmentForRoute(sellerId, execution.route_id)) as unknown as RouteAssignment | null;
  if (cachedAssignment) return cachedAssignment;

  return {
    id: execution.route_assignment_id ?? execution.route_id,
    route_id: execution.route_id,
    user_id: sellerId,
    assigned_date: new Date().toISOString().slice(0, 10),
    is_active: true,
    routes: {
      id: execution.route_id,
      code: execution.route_id,
      name: 'Ruta activa',
    },
  } satisfies RouteAssignment;
}
