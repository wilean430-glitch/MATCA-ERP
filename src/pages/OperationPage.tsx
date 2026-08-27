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
  selectCurrentRouteLoad,
  selectPendingRouteLoad,
  type OperationState,
  type OperationViewState,
} from '@/features/seller/operation/sellerOperationState';
import { calculateSellerRouteProgress } from '@/features/seller/operation/sellerRouteProgress';
import { createFallbackTestLoadForSeller, createFictitiousTestLoadForSeller, resetSellerTestFlow } from '@/features/seller/operation/resetSellerTestFlow';
import { useArrivalDetection } from '@/features/seller/route-execution/useArrivalDetection';
import { getCachedProducts, getLocalInventoryForSeller } from '@/lib/offline/localInventoryRepository';
import { getCachedRouteAssignmentForRoute, saveLocalRouteExecution } from '@/lib/offline/localRouteRepository';
import {
  getCachedRouteLoadItems,
  getCachedRouteLoadsBySeller,
  receiveRouteLoad,
} from '@/lib/offline/localRouteLoadRepository';

const OPERATION_LOAD_TIMEOUT_MS = 12000;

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
  const { profile, user } = useAuth();
  const navigate = useNavigate();
  const [operation, setOperation] = useState<OperationState | null>(null);
  const [loading, setLoading] = useState(true);
  const [viewState, setViewState] = useState<OperationViewState>('LOADING');
  const [message, setMessage] = useState('');
  const [gpsEnabled, setGpsEnabled] = useState(false);
  const [autoOpening, setAutoOpening] = useState(false);
  const [creatingDevRoute, setCreatingDevRoute] = useState(false);
  const [resettingDevFlow, setResettingDevFlow] = useState(false);
  const [productNames, setProductNames] = useState<Map<string, string>>(() => new Map());

  const progress = useMemo(() => calculateSellerRouteProgress(operation?.stops ?? [], operation?.visits ?? []), [operation]);
  const nextLocation = getPrimaryLocation(progress.nextStop);
  const estimatedKilometers = useMemo(() => estimateRouteKilometers(operation?.stops ?? []), [operation]);
  const routeStartedAt = operation?.execution?.started_at ?? null;
  const elapsedMinutes = routeStartedAt ? Math.max(Math.floor((Date.now() - new Date(routeStartedAt).getTime()) / 60000), 0) : 0;
  const remainingMinutes = getEstimatedRemainingMinutes(progress.pendingStores);
  const isRouteActive = operation?.execution?.status === 'active';
  const sellerName = profile?.display_name || profile?.full_name || user?.email || 'vendedor';
  const loadedInventoryPieces = operation?.pendingLoadItems.length
    ? operation.pendingLoadItems.reduce((sum, item) => sum + Number(item.quantity ?? item.loaded_quantity ?? item.planned_quantity ?? 0), 0)
    : operation?.sellerInventory.reduce((sum, item) => sum + Number(item.quantity ?? 0), 0) ?? 0;

  const loadOperation = useCallback(async () => {
    if (!user) {
      setViewState('ERROR');
      setLoading(false);
      return;
    }

    setLoading(true);
    setViewState('LOADING');
    setMessage('');

    try {
      const [sellerLoads, inventory, cachedProducts] = await withTimeout(
        Promise.all([
          getCachedRouteLoadsBySeller(user.id).catch(() => []),
          getLocalInventoryForSeller(user.id).catch(() => []),
          getCachedProducts().catch(() => []),
        ]),
        'carga base de operacion',
      );
      setProductNames(buildProductNameMap(cachedProducts));
      const currentLoad = selectCurrentRouteLoad(sellerLoads);
      const currentPendingLoad = selectPendingRouteLoad(sellerLoads);
      const loadItemsSource = currentPendingLoad ?? currentLoad;
      const pendingLoadItems = loadItemsSource ? await getCachedRouteLoadItems(String(loadItemsSource.id)) : [];
      const activeExecution = await withTimeout(getActiveSellerRouteExecutionOfflineFirst(user.id), 'consulta de ejecucion activa');

      if (!activeExecution) {
        const activeAssignment = await withTimeout(getRouteAssignmentOfflineFirst(user.id), 'consulta de ruta asignada');

        if (!activeAssignment) {
          const nextOperation = buildOperationState(user.id, null, [], [], null, currentLoad, pendingLoadItems, inventory);
          setOperation(nextOperation);
          setViewState(nextOperation.viewState);
          setMessage('No tienes una ruta asignada para hoy.');
          return;
        }

        const assignmentExecution = await withTimeout(
          getRouteExecutionForAssignmentOfflineFirst(activeAssignment.id, user.id),
          'consulta de ejecucion de ruta asignada',
        );
        const routeStops = await withTimeout(getRouteStopsOfflineFirst(activeAssignment.route_id), 'consulta de tiendas de ruta');
        const routeVisits = assignmentExecution
          ? await withTimeout(getRouteVisitsOfflineFirst(activeAssignment.route_id, user.id), 'consulta de visitas de ruta')
          : [];

        const nextOperation = buildOperationState(user.id, activeAssignment, routeStops, routeVisits, assignmentExecution, currentLoad, pendingLoadItems, inventory);
        setOperation(nextOperation);
        setViewState(nextOperation.viewState);
        setGpsEnabled(assignmentExecution?.status === 'active');
        if (nextOperation.viewState === 'EMPTY_NO_LOAD') {
          setMessage('Tu ruta esta lista, pero aun no tienes carga preparada o recibida.');
        } else if (nextOperation.viewState === 'EMPTY_NO_STORES') {
          setMessage('Esta ruta todavia no tiene tiendas asignadas.');
        }
        return;
      }

      const activeAssignment = await withTimeout(getRouteAssignmentForExecution(user.id, activeExecution), 'resolucion de ruta para ejecucion');
      const [routeStops, routeVisits] = await Promise.all([
        withTimeout(getRouteStopsOfflineFirst(activeExecution.route_id), 'consulta de tiendas de ejecucion'),
        withTimeout(getRouteVisitsOfflineFirst(activeExecution.route_id, user.id), 'consulta de visitas de ejecucion'),
      ]);

      const nextOperation = buildOperationState(user.id, activeAssignment, routeStops, routeVisits, activeExecution, currentLoad, pendingLoadItems, inventory);
      setOperation(nextOperation);
      setViewState(nextOperation.viewState);
      setGpsEnabled(activeExecution.status === 'active');
      if (nextOperation.viewState === 'EMPTY_NO_STORES') {
        setMessage('Esta ruta todavia no tiene tiendas asignadas.');
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'No fue posible cargar la operacion';
      setMessage(errorMessage);
      setOperation(null);
      setGpsEnabled(false);
      setViewState('ERROR');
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
      setMessage(validation.message);
      return;
    }

    try {
      const received = await receiveRouteLoad(String(operation.pendingLoad.id), user.email ?? user.id);
      setOperation(buildOperationState(
        user.id,
        operation.assignment,
        operation.stops,
        operation.visits,
        operation.execution,
        received.routeLoad as Record<string, unknown>,
        operation.pendingLoadItems,
        operation.sellerInventory,
      ));
      await loadOperation();
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'No fue posible recibir la carga';
      setMessage(errorMessage);
    }
  }

  async function beginJourneyOrRoute() {
    if (!operation?.assignment || !user) return;

    const journey = operation.snapshot.journey;
    const route = operation.snapshot.route;
    if (!journey || !route) return;

    try {
      if (operation.nextAction === 'INICIAR_JORNADA') {
        const journeyValidation = startDomainJourney(journey).validation;
        if (!journeyValidation.allowed) {
          setMessage(journeyValidation.message);
          return;
        }

        const pendingExecution = await saveLocalRouteExecution({
          route_assignment_id: operation.assignment.id,
          route_id: operation.assignment.route_id,
          seller_id: user.id,
          seller_load_id: journey.loadId ?? null,
          started_at: new Date().toISOString(),
          completed_at: null,
          current_store_id: null,
          status: 'pending',
        });
        setOperation(buildOperationState(
          user.id,
          operation.assignment,
          operation.stops,
          operation.visits,
          pendingExecution as unknown as RouteExecution,
          operation.currentLoad,
          operation.pendingLoadItems,
          operation.sellerInventory,
        ));
        setGpsEnabled(false);
        void loadOperation();
        return;
      }

      const routeValidation = startDomainRoute(journey, route).validation;
      if (!routeValidation.allowed) {
        setMessage(routeValidation.message);
        return;
      }

      const startedExecution = await startRouteExecution(operation.assignment, user.id, progress.nextStop?.store_id ?? null);
      setGpsEnabled(true);
      setOperation(buildOperationState(user.id, operation.assignment, operation.stops, operation.visits, startedExecution, operation.currentLoad, operation.pendingLoadItems, operation.sellerInventory));
      if (progress.nextStop) openVisit(progress.nextStop, 'MANUAL');
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'No fue posible iniciar la operacion';
      setMessage(errorMessage);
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
      setMessage(errorMessage);
    } finally {
      setCreatingDevRoute(false);
    }
  }

  async function resetTestFlow(mode: 'normal' | 'fictitious') {
    if (!user || resettingDevFlow) return;

    setResettingDevFlow(true);
    try {
      await resetSellerTestFlow(user.id);
      if (mode === 'normal') {
        await createDevTestRouteForSeller(user.id);
      } else {
        try {
          await createDevTestRouteForSeller(user.id);
        } catch (error) {
          const recovered = await createFallbackTestLoadForSeller(user.id);
          if (!recovered && !isDevLoadStockError(error)) throw error;
        }
        const createdFictitiousLoad = await createFictitiousTestLoadForSeller(user.id);
        if (!createdFictitiousLoad) throw new Error('No fue posible crear la carga ficticia de prueba.');
      }
      await loadOperation();
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'No fue posible reiniciar el flujo de pruebas';
      setMessage(errorMessage);
    } finally {
      setResettingDevFlow(false);
    }
  }

  async function finishJourney() {
    if (!operation?.snapshot.journey || !operation.execution) return;

    const validation = finishDomainJourney(operation.snapshot.journey, progress.pendingStores).validation;
    if (!validation.allowed) {
      setMessage(validation.message);
      return;
    }

    try {
      await completeRouteExecutionOffline(operation.execution.id);
      await loadOperation();
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'No fue posible finalizar la jornada';
      setMessage(errorMessage);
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
  const routeName = formatAssignedRouteName(operation?.assignment);
  const loadStatusLabel = resolveLoadStatusLabel(operation);
  const storeCount = operation?.stops.length ?? 0;

  return (
    <div className="page">
      <p className="section-kicker">Operacion</p>
      <h2>Operacion del vendedor</h2>

      {import.meta.env.DEV && (
        <section style={{ ...panelStyle, borderColor: '#f59e0b', background: '#fffbeb' }}>
          <p className="section-kicker">MODO DE PRUEBAS</p>
          <h3>Herramientas de prueba</h3>
          <p>Elige como quieres restaurar el flujo del vendedor.</p>
          <div style={{ display: 'grid', gap: '10px' }}>
            <button
              type="button"
              onClick={() => void resetTestFlow('normal')}
              disabled={resettingDevFlow || creatingDevRoute || loading}
              style={{
                ...secondaryButtonStyle,
                background: resettingDevFlow ? '#f1f5f9' : '#fff',
                cursor: resettingDevFlow || creatingDevRoute || loading ? 'not-allowed' : 'pointer',
              }}
            >
              {resettingDevFlow ? 'Reiniciando flujo...' : 'Reinicio normal'}
            </button>
            <button
              type="button"
              onClick={() => void resetTestFlow('fictitious')}
              disabled={resettingDevFlow || creatingDevRoute || loading}
              style={{
                ...primaryButtonStyle,
                background: resettingDevFlow ? '#94a3b8' : '#2563eb',
                cursor: resettingDevFlow || creatingDevRoute || loading ? 'not-allowed' : 'pointer',
              }}
            >
              {resettingDevFlow ? 'Reiniciando flujo...' : 'Reinicio con carga ficticia'}
            </button>
            {nextAction === 'ESPERAR_RUTA' && (
              <button
                type="button"
                onClick={() => void createTestRoute()}
                disabled={creatingDevRoute || resettingDevFlow || loading}
                style={{
                  ...secondaryButtonStyle,
                  background: creatingDevRoute ? '#f1f5f9' : '#fff',
                  cursor: creatingDevRoute || resettingDevFlow || loading ? 'not-allowed' : 'pointer',
                }}
              >
                {creatingDevRoute ? 'Creando ruta de prueba...' : 'Crear ruta de prueba'}
              </button>
            )}
          </div>
        </section>
      )}

      {viewState === 'EMPTY_NO_ROUTE' && (
        <section style={panelStyle}>
          <h3>No tienes una ruta asignada para hoy.</h3>
          <div style={{ display: 'grid', gap: '10px', margin: '16px 0' }}>
            <Metric label="Ruta asignada" value="No disponible" />
            <Metric label="Carga" value="No disponible" />
            <Metric label="Tiendas" value={0} />
          </div>
          <p>{message || 'Contacta a Administracion o Supervisor.'}</p>
          <button type="button" onClick={() => void loadOperation()} style={primaryButtonStyle}>
            Actualizar
          </button>
        </section>
      )}

      {viewState === 'EMPTY_NO_LOAD' && operation?.assignment && (
        <section style={panelStyle}>
          <h3>Ruta asignada</h3>
          <div style={{ display: 'grid', gap: '10px', margin: '16px 0' }}>
            <Metric label="Ruta asignada" value={routeName} />
            <Metric label="Carga" value="Pendiente" />
            <Metric label="Tiendas" value={storeCount} />
          </div>
          <p>{message || 'Tu ruta esta lista, pero aun no tienes carga preparada o recibida.'}</p>
          <button type="button" onClick={() => void loadOperation()} style={primaryButtonStyle}>
            Actualizar
          </button>
        </section>
      )}

      {viewState === 'EMPTY_NO_STORES' && operation && (
        <section style={panelStyle}>
          <h3>Ruta preparada</h3>
          <div style={{ display: 'grid', gap: '10px', margin: '16px 0' }}>
            <Metric label="Ruta asignada" value={routeName} />
            <Metric label="Carga" value={loadStatusLabel} />
            <Metric label="Tiendas" value={0} />
          </div>
          <p>{message || 'Esta ruta todavia no tiene tiendas asignadas.'}</p>
          <button type="button" onClick={() => void loadOperation()} style={primaryButtonStyle}>
            Actualizar
          </button>
        </section>
      )}

      {viewState === 'ERROR' && (
        <section style={panelStyle}>
          <h3>No fue posible cargar la operacion</h3>
          <p>{message || 'Ocurrio un error de red o de consulta. Intenta de nuevo.'}</p>
          <button type="button" onClick={() => void loadOperation()} style={primaryButtonStyle}>
            Reintentar
          </button>
        </section>
      )}

      {viewState === 'READY' && nextAction === 'RECIBIR_CARGA' && operation?.pendingLoad && (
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
                    <span>{getRouteLoadItemProductName(item, productNames)}</span>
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

      {viewState === 'READY' && nextAction === 'INICIAR_JORNADA' && operation?.assignment && (
        <section style={panelStyle}>
          <p className="section-kicker">Inicio de jornada</p>
          <h2>Hola, {sellerName}</h2>
          <p>Bienvenido.</p>
          <p>Hoy tienes asignado:</p>
          <div style={{ display: 'grid', gap: '10px', margin: '16px 0' }}>
            <Metric label="Ruta asignada" value={`${operation.assignment.routes?.code ?? ''} ${operation.assignment.routes?.name ?? ''}`.trim() || operation.assignment.route_id} />
            <Metric label="Tiendas por visitar" value={progress.totalStores} />
            <Metric label="Tiempo estimado" value={`${remainingMinutes} min`} />
            <Metric label="Kilometros aproximados" value={`${estimatedKilometers.toFixed(1)} km`} />
            <Metric label="Inventario asignado" value={loadedInventoryPieces > 0 ? `${loadedInventoryPieces} piezas` : 'Pendiente por confirmar'} />
          </div>
          <button type="button" onClick={() => void beginJourneyOrRoute()} style={primaryButtonStyle}>
            COMENZAR JORNADA
          </button>
        </section>
      )}

      {viewState === 'READY' && nextAction === 'INICIAR_RUTA' && operation?.assignment && (
        <section style={panelStyle}>
          <p className="section-kicker">Carga recibida</p>
          <h3>Carga recibida correctamente</h3>
          <div style={{ display: 'grid', gap: '8px', margin: '12px 0' }}>
            {operation.pendingLoadItems.length === 0 ? (
              <p>Sin detalle de productos cargados localmente.</p>
            ) : (
              operation.pendingLoadItems.map((item) => (
                <div key={String(item.id)} style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                  <span>{getRouteLoadItemProductName(item, productNames)}</span>
                  <strong>{Number(item.quantity ?? item.loaded_quantity ?? item.planned_quantity ?? 0)}</strong>
                </div>
              ))
            )}
          </div>
          <p>Fecha: {new Date().toLocaleDateString()}</p>
          <p>Hora: {new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>
          <p>Ruta: {operation.assignment.routes?.code} - {operation.assignment.routes?.name}</p>
          <p>Tiendas: {progress.totalStores}</p>
          <button type="button" onClick={() => void beginJourneyOrRoute()} style={primaryButtonStyle}>
            INICIAR RUTA
          </button>
        </section>
      )}

      {viewState === 'READY' && (nextAction === 'INICIAR_VISITA' || nextAction === 'IR_SIGUIENTE_TIENDA') && operation?.assignment && (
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

      {viewState === 'READY' && nextAction === 'REGISTRAR_VENTA' && operation?.execution?.current_store_id && (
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

      {viewState === 'READY' && nextAction === 'FINALIZAR_JORNADA' && (
        <section style={panelStyle}>
          <h3>Ruta completada</h3>
          <p>Has terminado todas las visitas programadas.</p>
          <button type="button" onClick={() => void finishJourney()} style={primaryButtonStyle}>
            FINALIZAR JORNADA
          </button>
        </section>
      )}

      {viewState === 'READY' && nextAction === 'IR_LIQUIDACION' && (
        <section style={panelStyle}>
          <h3>Pendiente de liquidacion</h3>
          <p>La operacion esta lista para continuar con liquidacion en la siguiente entrega.</p>
        </section>
      )}
    </div>
  );
}

function withTimeout<T>(promise: Promise<T>, label: string, timeoutMs = OPERATION_LOAD_TIMEOUT_MS) {
  return Promise.race<T>([
    promise,
    new Promise<T>((_, reject) => {
      window.setTimeout(() => reject(new Error(`${label} excedio ${timeoutMs}ms`)), timeoutMs);
    }),
  ]);
}

function formatAssignedRouteName(assignment: RouteAssignment | null | undefined) {
  if (!assignment) return 'No disponible';

  const label = `${assignment.routes?.code ?? ''} ${assignment.routes?.name ?? ''}`.trim();
  return label || assignment.route_id;
}

function resolveLoadStatusLabel(operation: OperationState | null) {
  if (operation?.pendingLoad) return 'Pendiente';
  if (operation?.currentLoad) return 'Disponible';
  return 'No disponible';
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

function isDevLoadStockError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return message.includes('stock') || message.includes('carga de prueba');
}

function buildProductNameMap(products: Record<string, unknown>[]) {
  const names = new Map<string, string>();
  for (const product of products) {
    const id = String(product.id ?? product.local_id ?? product.remote_id ?? '');
    const name = String(product.name ?? '').trim();
    if (id && name) names.set(id, name);
  }
  return names;
}

function getRouteLoadItemProductName(item: Record<string, unknown>, productNames: Map<string, string>) {
  const explicitName = String(item.product_name ?? item.productName ?? '').trim();
  if (explicitName) return explicitName;

  const productId = String(item.product_id ?? item.productId ?? '').trim();
  return productNames.get(productId) ?? 'Producto sin nombre';
}
