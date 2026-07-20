import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import { createDevTestRouteForSeller } from '@/domain/routes/devRouteFactory';
import { RouteAssignment, RouteExecution, RouteStoreStop, RouteVisit } from '@/domain/routes/types';
import {
  arrivalSettings,
  completeRouteExecutionOffline,
  estimateRouteKilometers,
  getActiveSellerRouteExecutionOfflineFirst,
  getEstimatedRemainingMinutes,
  getPrimaryLocation,
  getRouteAssignmentOfflineFirst,
  getRouteExecutionForAssignmentOfflineFirst,
  getRouteStopsOfflineFirst,
  getRouteVisitsOfflineFirst,
  startRouteExecution,
  updateRouteExecutionCurrentStoreOffline,
} from '@/domain/routes/routeExecution';
import {
  receiveLoad as receiveDomainLoad,
  finishJourney as finishDomainJourney,
  startJourney as startDomainJourney,
  startRoute as startDomainRoute,
  type SellerNextAction,
} from '@/domain/seller-operation';
import {
  buildOperationState,
  mapRouteLoadToDomain,
  selectPendingRouteLoad,
  type OperationState,
} from '@/features/seller/operation/sellerOperationState';
import { calculateSellerRouteProgress } from '@/features/seller/operation/sellerRouteProgress';
import { useArrivalDetection } from '@/features/seller/route-execution/useArrivalDetection';
import { getLocalInventoryForSeller } from '@/lib/offline/localInventoryRepository';
import { getCachedRouteAssignmentForRoute } from '@/lib/offline/localRouteRepository';
import {
  getCachedRouteLoadItems,
  getCachedRouteLoadsBySeller,
  receiveRouteLoad,
} from '@/lib/offline/localRouteLoadRepository';

type VisitActivation = 'AUTOMATICA' | 'MANUAL';

const panelStyle = {
  background: '#fff',
  border: '1px solid #ddd',
  borderRadius: '12px',
  padding: '18px',
  marginTop: '16px',
} satisfies CSSProperties;

const primaryButtonStyle = {
  width: '100%',
  padding: '14px',
  border: 'none',
  borderRadius: '10px',
  background: '#2563eb',
  color: '#fff',
  fontWeight: 800,
  cursor: 'pointer',
} satisfies CSSProperties;

const secondaryButtonStyle = {
  width: '100%',
  padding: '14px',
  border: '1px solid #cbd5e1',
  borderRadius: '10px',
  background: '#fff',
  color: '#17202a',
  fontWeight: 800,
  cursor: 'pointer',
} satisfies CSSProperties;

export function OperationPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [operation, setOperation] = useState<OperationState | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [gpsEnabled, setGpsEnabled] = useState(false);
  const [autoOpening, setAutoOpening] = useState(false);
  const [creatingDevRoute, setCreatingDevRoute] = useState(false);

  const progress = useMemo(() => calculateSellerRouteProgress(operation?.stops ?? [], operation?.visits ?? []), [operation]);
  const nextLocation = getPrimaryLocation(progress.nextStop);
  const estimatedKilometers = useMemo(() => estimateRouteKilometers(operation?.stops ?? []), [operation]);
  const routeStartedAt = operation?.execution?.started_at ?? null;
  const elapsedMinutes = routeStartedAt ? Math.max(Math.floor((Date.now() - new Date(routeStartedAt).getTime()) / 60000), 0) : 0;
  const remainingMinutes = getEstimatedRemainingMinutes(progress.pendingStores);
  const isRouteActive = operation?.execution?.status === 'active';

  const loadOperation = useCallback(async () => {
    if (!user) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setMessage('');

    try {
      const [sellerLoads, inventory] = await Promise.all([
        getCachedRouteLoadsBySeller(user.id).catch(() => []),
        getLocalInventoryForSeller(user.id).catch(() => []),
      ]);
      const currentPendingLoad = selectPendingRouteLoad(sellerLoads);
      const pendingLoadItems = currentPendingLoad ? await getCachedRouteLoadItems(String(currentPendingLoad.id)) : [];
      const activeExecution = await getActiveSellerRouteExecutionOfflineFirst(user.id);

      if (!activeExecution) {
        const activeAssignment = await getRouteAssignmentOfflineFirst(user.id);

        if (!activeAssignment) {
          setOperation(buildOperationState(user.id, null, [], [], null, currentPendingLoad, pendingLoadItems, inventory));
          setMessage('Actualmente no existe una ruta asignada.');
          return;
        }

        const assignmentExecution = await getRouteExecutionForAssignmentOfflineFirst(activeAssignment.id, user.id);
        const routeStops = await getRouteStopsOfflineFirst(activeAssignment.route_id);
        const routeVisits = assignmentExecution
          ? await getRouteVisitsOfflineFirst(activeAssignment.route_id, user.id)
          : [];

        setOperation(buildOperationState(user.id, activeAssignment, routeStops, routeVisits, assignmentExecution, currentPendingLoad, pendingLoadItems, inventory));
        setGpsEnabled(assignmentExecution?.status === 'active');
        return;
      }

      const activeAssignment = await getRouteAssignmentForExecution(user.id, activeExecution);
      const [routeStops, routeVisits] = await Promise.all([
        getRouteStopsOfflineFirst(activeExecution.route_id),
        getRouteVisitsOfflineFirst(activeExecution.route_id, user.id),
      ]);

      setOperation(buildOperationState(user.id, activeAssignment, routeStops, routeVisits, activeExecution, currentPendingLoad, pendingLoadItems, inventory));
      setGpsEnabled(activeExecution.status === 'active');
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'No fue posible cargar la operacion';
      setMessage(errorMessage);
      setOperation(null);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadOperation();
  }, [loadOperation]);

  useEffect(() => {
    const refreshWhenOnline = () => {
      void loadOperation();
    };

    window.addEventListener('online', refreshWhenOnline);
    return () => window.removeEventListener('online', refreshWhenOnline);
  }, [loadOperation]);

  useEffect(() => {
    if (!operation?.execution || !progress.nextStop) return;
    if (operation.execution.status !== 'active') return;
    if (operation.execution.current_store_id === progress.nextStop.store_id) return;

    updateRouteExecutionCurrentStoreOffline(operation.execution.id, progress.nextStop.store_id)
      .then(() => loadOperation())
      .catch((error) => console.error('[OperationPage] could not update current store', error));
  }, [loadOperation, operation?.execution, progress.nextStop]);

  const openVisit = useCallback(
    (stop: RouteStoreStop, activation: VisitActivation) => {
      if (!operation?.assignment || autoOpening) return;

      setAutoOpening(true);
      const query = new URLSearchParams({
        routeId: operation.assignment.route_id,
        activation,
        guided: '1',
      });

      navigate(`/visit/${stop.store_id}?${query.toString()}`);
    },
    [autoOpening, navigate, operation?.assignment],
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

  async function receivePendingLoad() {
    if (!operation?.pendingLoad || !user) return;

    const domainLoad = mapRouteLoadToDomain(operation.pendingLoad, user.id, operation.assignment?.route_id ?? operation.execution?.route_id ?? '');
    const validation = receiveDomainLoad(domainLoad).validation;
    if (!validation.allowed) {
      alert(validation.message);
      return;
    }

    try {
      await receiveRouteLoad(String(operation.pendingLoad.id), user.email ?? user.id);
      await loadOperation();
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'No fue posible recibir la carga';
      alert(errorMessage);
    }
  }

  async function beginJourneyOrRoute() {
    if (!operation?.assignment || !user) return;

    const journey = operation.snapshot.journey;
    const route = operation.snapshot.route;
    if (!journey || !route) return;

    const journeyValidation = operation.nextAction === 'INICIAR_JORNADA' ? startDomainJourney(journey).validation : { allowed: true, message: '' };
    if (!journeyValidation.allowed) {
      alert(journeyValidation.message);
      return;
    }

    const routeValidation = startDomainRoute({ ...journey, state: 'JORNADA_INICIADA' }, route).validation;
    if (!routeValidation.allowed) {
      alert(routeValidation.message);
      return;
    }

    try {
      const startedExecution = await startRouteExecution(operation.assignment, user.id, progress.nextStop?.store_id ?? null);
      setGpsEnabled(true);
      setOperation(buildOperationState(user.id, operation.assignment, operation.stops, operation.visits, startedExecution, null, [], operation.sellerInventory));
      if (progress.nextStop) openVisit(progress.nextStop, 'MANUAL');
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'No fue posible iniciar la operacion';
      alert(errorMessage);
    }
  }

  async function createTestRoute() {
    if (!user || creatingDevRoute) return;

    setCreatingDevRoute(true);
    try {
      await createDevTestRouteForSeller(user.id);
      await loadOperation();
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'No fue posible crear la ruta de prueba';
      alert(errorMessage);
    } finally {
      setCreatingDevRoute(false);
    }
  }

  async function finishJourney() {
    if (!operation?.snapshot.journey || !operation.execution) return;

    const validation = finishDomainJourney(operation.snapshot.journey, progress.pendingStores).validation;
    if (!validation.allowed) {
      alert(validation.message);
      return;
    }

    try {
      await completeRouteExecutionOffline(operation.execution.id);
      await loadOperation();
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'No fue posible finalizar la jornada';
      alert(errorMessage);
    }
  }

  if (loading) {
    return (
      <div className="page">
        <p>Cargando operacion...</p>
      </div>
    );
  }

  const nextAction = operation?.nextAction ?? 'ESPERAR_RUTA';

  return (
    <div className="page">
      <p className="section-kicker">Operacion</p>
      <h2>Operacion del vendedor</h2>

      {import.meta.env.DEV && (
        <section style={{ ...panelStyle, borderColor: '#f59e0b', background: '#fffbeb' }}>
          <p className="section-kicker">MODO DE PRUEBAS</p>
          <h3>Ruta de prueba</h3>
          <p>Crea una ruta real de desarrollo con tiendas, asignacion y carga pendiente del vendedor.</p>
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

      {nextAction === 'ESPERAR_RUTA' && (
        <section style={panelStyle}>
          <h3>Sin operacion asignada</h3>
          <p>{message || 'Actualmente no hay ruta ni carga disponible para este vendedor.'}</p>
        </section>
      )}

      {nextAction === 'RECIBIR_CARGA' && operation?.pendingLoad && (
        <section style={panelStyle}>
          <p className="section-kicker">Carga pendiente</p>
          <h3>Carga pendiente</h3>
          <p>
            <strong>Supervisor:</strong> {String(operation.pendingLoad.created_by ?? operation.pendingLoad.loaded_by ?? operation.pendingLoad.actor ?? 'No registrado')}
          </p>
          <p>
            <strong>Folio:</strong> {String(operation.pendingLoad.load_number ?? operation.pendingLoad.id)}
          </p>
          <div style={{ marginTop: '14px' }}>
            <strong>Productos:</strong>
            {operation.pendingLoadItems.length === 0 ? (
              <p>Sin productos cargados localmente.</p>
            ) : (
              <div style={{ display: 'grid', gap: '8px', marginTop: '10px' }}>
                {operation.pendingLoadItems.map((item) => (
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

      {(nextAction === 'INICIAR_JORNADA' || nextAction === 'INICIAR_RUTA') && operation?.assignment && (
        <section style={panelStyle}>
          <h3>{nextAction === 'INICIAR_JORNADA' ? 'INICIAR JORNADA' : 'INICIAR RUTA'}</h3>
          <p>Fecha: {new Date().toLocaleDateString()}</p>
          <p>Hora: {new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>
          <p>Ruta: {operation.assignment.routes?.code} - {operation.assignment.routes?.name}</p>
          <p>Tiendas: {progress.totalStores}</p>
          <p>Inventario disponible: {operation.sellerInventory.reduce((sum, item) => sum + Number(item.quantity ?? 0), 0)} piezas</p>
          <button type="button" onClick={() => void beginJourneyOrRoute()} style={primaryButtonStyle}>
            COMENZAR
          </button>
        </section>
      )}

      {(nextAction === 'INICIAR_VISITA' || nextAction === 'IR_SIGUIENTE_TIENDA') && operation?.assignment && (
        <>
          <RouteSummaryPanel
            assignment={operation.assignment}
            progress={progress}
            estimatedKilometers={estimatedKilometers}
            elapsedMinutes={elapsedMinutes}
            remainingMinutes={remainingMinutes}
          />
          <NextStorePanel
            nextStop={progress.nextStop}
            nextLocation={nextLocation}
            target={target}
            arrival={arrival}
            onOpen={(stop) => openVisit(stop, 'MANUAL')}
          />
        </>
      )}

      {nextAction === 'REGISTRAR_VENTA' && operation?.execution?.current_store_id && (
        <section style={panelStyle}>
          <h3>Continuar visita</h3>
          <p>Hay una visita en curso. Continua el flujo comercial desde la tienda actual.</p>
          {progress.nextStop && (
            <button type="button" onClick={() => openVisit(progress.nextStop!, 'MANUAL')} style={primaryButtonStyle}>
              CONTINUAR VISITA
            </button>
          )}
        </section>
      )}

      {nextAction === 'FINALIZAR_JORNADA' && (
        <section style={panelStyle}>
          <h3>Ruta completada</h3>
          <p>Has terminado todas las visitas programadas.</p>
          <button type="button" onClick={() => void finishJourney()} style={primaryButtonStyle}>
            FINALIZAR JORNADA
          </button>
        </section>
      )}

      {nextAction === 'IR_LIQUIDACION' && (
        <section style={panelStyle}>
          <h3>Pendiente de liquidacion</h3>
          <p>La operacion esta lista para continuar con liquidacion en la siguiente entrega.</p>
        </section>
      )}
    </div>
  );
}

function RouteSummaryPanel({
  assignment,
  progress,
  estimatedKilometers,
  elapsedMinutes,
  remainingMinutes,
}: {
  assignment: RouteAssignment;
  progress: ReturnType<typeof calculateSellerRouteProgress>;
  estimatedKilometers: number;
  elapsedMinutes: number;
  remainingMinutes: number;
}) {
  return (
    <section style={panelStyle}>
      <p className="section-kicker">Ruta activa</p>
      <h3>
        {assignment.routes?.code} - {assignment.routes?.name}
      </h3>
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
          {progress.completedStores} / {progress.totalStores} tiendas completadas - {progress.percent}%
        </p>
        <p>
          Tiempo transcurrido: {elapsedMinutes} min - Tiempo estimado restante: {remainingMinutes} min
        </p>
      </div>
    </section>
  );
}

function NextStorePanel({
  nextStop,
  nextLocation,
  target,
  arrival,
  onOpen,
}: {
  nextStop: RouteStoreStop | null;
  nextLocation: ReturnType<typeof getPrimaryLocation>;
  target: { latitude: number; longitude: number } | null;
  arrival: ReturnType<typeof useArrivalDetection>;
  onOpen: (stop: RouteStoreStop) => void;
}) {
  return (
    <section style={panelStyle}>
      <h3>Siguiente tienda</h3>
      {!nextStop && <p>Ruta finalizada.</p>}

      {nextStop && (
        <>
          <h2>{nextStop.stores?.name ?? 'Tienda sin nombre'}</h2>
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
            <button type="button" onClick={() => onOpen(nextStop)} style={primaryButtonStyle}>
              ABRIR VISITA
            </button>
          </div>
          <div style={{ marginTop: '16px', padding: '12px', background: '#f8fafc', borderRadius: '8px' }}>
            <strong>GPS de llegada</strong>
            <p>Radio: {arrivalSettings.radiusMeters} m - Tiempo minimo: {arrivalSettings.minSeconds} s</p>
            <p>Distancia actual: {arrival.distanceMeters !== null ? `${arrival.distanceMeters} m` : 'esperando GPS'}</p>
            <p>Tiempo dentro del radio: {arrival.secondsInside} s</p>
            {arrival.error && <p style={{ color: '#b91c1c' }}>{arrival.error}</p>}
          </div>
        </>
      )}
    </section>
  );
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
