import { useStableDataState } from '@/lib/react/useStableDataState';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import L from 'leaflet';
import { MapContainer, Marker, Popup, TileLayer, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { ArrowRight, CheckCircle2, Clock3, ClipboardCheck, Flag, MapPin, Navigation, PackageCheck, Radar, Route } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { getCurrentOperationOperatorId, routeBelongsToOperator, storeBelongsToOperator } from '@/domain/operators/operationScope';
import { finalizeSellerRoute, getSellerRouteClosureDraft } from '@/domain/routes/routeClosure';
import { RouteAssignment, RouteExecution, RouteStoreStop, RouteVisit } from '@/domain/routes/types';
import {
  arrivalSettings,
  completeRouteExecutionOffline,
  estimateRouteKilometers,
  getActiveSellerRouteExecutionOfflineFirst,
  getCachedRouteExecutionForCurrentJourney,
  getEstimatedRemainingMinutes,
  getPrimaryLocation,
  getRouteAssignmentOfflineFirst,
  getRouteExecutionForAssignmentOfflineFirst,
  getRouteStopsOfflineFirst,
  getRouteVisitsOfflineFirst,
  getVisitStateForStore,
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
import { useArrivalDetection } from '@/features/seller/route-execution/useArrivalDetection';
import { getCachedProducts, getLocalInventoryForSeller } from '@/lib/offline/localInventoryRepository';
import { getCachedRouteAssignmentForRoute, saveLocalRouteExecution } from '@/lib/offline/localRouteRepository';
import { beginSellerJourney, finishSellerJourney } from '@/lib/offline/localJourneyRepository';
import { refreshSellerActivityInBackground } from '@/lib/offline/sharedCommercialData';
import { processSyncQueue } from '@/lib/offline/syncProcessor';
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

const nextStoreHeroStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))',
  gap: '16px',
  alignItems: 'stretch',
} satisfies CSSProperties;

const nextStoreHeaderStyle = {
  display: 'flex',
  gap: '12px',
  alignItems: 'center',
  marginBottom: '14px',
} satisfies CSSProperties;

const nextStoreIconStyle = {
  width: '46px',
  height: '46px',
  borderRadius: '14px',
  display: 'grid',
  placeItems: 'center',
  color: '#fff',
  background: 'linear-gradient(135deg, #2563eb, #0f766e)',
  boxShadow: '0 12px 26px rgba(37, 99, 235, 0.22)',
  flex: '0 0 auto',
} satisfies CSSProperties;

const miniMapStyle = {
  position: 'relative',
  height: '220px',
  minWidth: 0,
  minHeight: '190px',
  overflow: 'hidden',
  borderRadius: '16px',
  border: '1px solid #bfdbfe',
  background: '#e0f2fe',
} satisfies CSSProperties;

const arrivalGridStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 130px), 1fr))',
  gap: '10px',
  marginTop: '14px',
} satisfies CSSProperties;

const journeyDoneCardStyle = {
  ...panelStyle,
  overflow: 'hidden',
  padding: 0,
  border: '1px solid #bbf7d0',
  boxShadow: '0 18px 50px rgba(15, 23, 42, 0.08)',
} satisfies CSSProperties;

const journeyDoneHeroStyle = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) auto',
  gap: '16px',
  alignItems: 'center',
  padding: '22px',
  background: 'linear-gradient(135deg, #ecfdf5, #eff6ff)',
  borderBottom: '1px solid #bbf7d0',
} satisfies CSSProperties;

const journeyDoneIconStyle = {
  width: '62px',
  height: '62px',
  borderRadius: '20px',
  display: 'grid',
  placeItems: 'center',
  color: '#fff',
  background: 'linear-gradient(135deg, #16a34a, #0f766e)',
  boxShadow: '0 18px 38px rgba(22, 163, 74, 0.25)',
} satisfies CSSProperties;

const journeyStatsStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 150px), 1fr))',
  gap: '10px',
  padding: '18px 22px',
} satisfies CSSProperties;

const journeyFooterStyle = {
  display: 'grid',
  gap: '12px',
  padding: '0 22px 22px',
} satisfies CSSProperties;

export function OperationPage() {
  const { profile, user, currentOperator, currentMembership, operatorContext, roles = [] } = useAuth();
  const includeSharedTeam = roles.includes('Administrador') || roles.includes('Supervisor');
  const includeSharedPlanning = roles.includes('Administrador') || roles.includes('Produccion');
  const navigate = useNavigate();
  const [operation, setOperation] = useStableDataState<OperationState | null>(null);
  const [loading, setLoading] = useState(true);
  const [, refreshElapsedTime] = useState(0);
  const [viewState, setViewState] = useState<OperationViewState>('LOADING');
  const [message, setMessage] = useState('');
  const [gpsEnabled, setGpsEnabled] = useState(false);
  const [autoOpening, setAutoOpening] = useState(false);
  const [productNames, setProductNames] = useState<Map<string, string>>(() => new Map());

  const progress = useMemo(() => calculateSellerRouteProgress(operation?.stops ?? [], operation?.visits ?? []), [operation]);
  const nextLocation = getPrimaryLocation(progress.nextStop);
  const estimatedKilometers = useMemo(() => estimateRouteKilometers(operation?.stops ?? []), [operation]);
  const routeStartedAt = operation?.execution?.started_at ?? null;
  const elapsedMinutes = routeStartedAt ? Math.max(Math.floor(((operation?.execution?.completed_at ? new Date(operation.execution.completed_at).getTime() : Date.now()) - new Date(routeStartedAt).getTime()) / 60000), 0) : 0;
  const remainingMinutes = getEstimatedRemainingMinutes(progress.pendingStores);
  const isRouteActive = operation?.execution?.status === 'active';
  const sellerName = profile?.display_name || profile?.full_name || user?.email || 'vendedor';
  const operationOperatorId = useMemo(
    () => getCurrentOperationOperatorId({ currentOperator, currentMembership, operatorContext }),
    [currentMembership, currentOperator, operatorContext],
  );
  const loadedInventoryPieces = operation?.pendingLoadItems.length
    ? operation.pendingLoadItems.reduce((sum, item) => sum + Number(item.quantity ?? item.loaded_quantity ?? item.planned_quantity ?? 0), 0)
    : operation?.sellerInventory.reduce((sum, item) => sum + Number(item.quantity ?? 0), 0) ?? 0;

  const operationLoad = useRef(0);
  const visibleOperationScope = useRef('');
  const loadOperation = useCallback(async (localOnly = true) => {
    const loadId = ++operationLoad.current;
    if (!user) {
      setViewState('ERROR');
      setLoading(false);
      return;
    }

    const scopeKey = JSON.stringify([user.id, operationOperatorId]);
    if (visibleOperationScope.current !== scopeKey) {
      setLoading(true); setViewState('LOADING'); setOperation(null); setMessage('');
    }

    try {
      if (!localOnly) await withTimeout(refreshSellerActivityInBackground([user.id], {
        includeTeam: includeSharedTeam, includePlanning: includeSharedPlanning,
      }), 'consulta de jornada compartida').catch(error => {
        console.warn('[OperationPage] using locally saved journey', error);
      });
      const [sellerLoads, inventory, cachedProducts] = await withTimeout(
        Promise.all([
          getCachedRouteLoadsBySeller(user.id, operationOperatorId).catch(() => []),
          getLocalInventoryForSeller(user.id, operationOperatorId, false).catch(() => []),
          getCachedProducts().catch(() => []),
        ]),
        'carga base de operacion',
      );
      if (operationLoad.current !== loadId) return;
      setProductNames(buildProductNameMap(cachedProducts));
      const scopedSellerLoads = sellerLoads.filter((load) => {
        const loadOperatorId = String(load.operator_id ?? '');
        return !loadOperatorId || loadOperatorId === operationOperatorId;
      });
      const currentLoad = selectCurrentRouteLoad(scopedSellerLoads);
      const currentPendingLoad = selectPendingRouteLoad(scopedSellerLoads);
      const loadItemsSource = currentPendingLoad ?? currentLoad;
      const pendingLoadItems = loadItemsSource ? await getCachedRouteLoadItems(String(loadItemsSource.id)) : [];
      const activeExecution = await withTimeout(getActiveSellerRouteExecutionOfflineFirst(user.id, operationOperatorId, localOnly), 'consulta de ejecucion activa');
      if (operationLoad.current !== loadId) return;

      if (!activeExecution) {
        const activeAssignment = await withTimeout(getRouteAssignmentOfflineFirst(user.id, operationOperatorId, localOnly), 'consulta de ruta asignada');
        if (operationLoad.current !== loadId) return;

        if (!activeAssignment) {
          const nextOperation = buildOperationState(user.id, null, [], [], null, currentLoad, pendingLoadItems, inventory);
          visibleOperationScope.current = scopeKey;
          setOperation(nextOperation);
          setViewState(nextOperation.viewState);
          setMessage('No tienes una ruta asignada para hoy.');
          return;
        }

        if (!isAssignmentOwnedByCurrentOperator(activeAssignment, operationOperatorId)) {
          setOperation(null);
          setViewState('ERROR');
          setMessage('La ruta asignada no pertenece al operador activo.');
          return;
        }

        const assignmentExecution = await withTimeout(
          getRouteExecutionForAssignmentOfflineFirst(activeAssignment.id, user.id, operationOperatorId, localOnly),
          'consulta de ejecucion de ruta asignada',
        );
        const routeExecution = assignmentExecution ?? await getCachedRouteExecutionForCurrentJourney(user.id, activeAssignment.route_id, operationOperatorId);
        const routeStops = filterStopsByOperator(
          await withTimeout(getRouteStopsOfflineFirst(activeAssignment.route_id, routeExecution?.started_at ? new Date(routeExecution.started_at) : new Date(), localOnly), 'consulta de tiendas de ruta'),
          operationOperatorId,
        );
        const routeVisits = routeExecution
          ? await withTimeout(getRouteVisitsOfflineFirst(activeAssignment.route_id, user.id, localOnly), 'consulta de visitas de ruta')
          : [];

        if (operationLoad.current !== loadId) return;
        const nextOperation = buildOperationState(user.id, activeAssignment, routeStops, routeVisits, routeExecution, currentLoad, pendingLoadItems, inventory);
        visibleOperationScope.current = scopeKey;
          setOperation(nextOperation);
        setViewState(nextOperation.viewState);
        setGpsEnabled(routeExecution?.status === 'active');
        if (nextOperation.viewState === 'EMPTY_NO_LOAD') {
          setMessage('Tu ruta esta lista, pero aun no tienes carga preparada o recibida.');
        } else if (nextOperation.viewState === 'EMPTY_NO_STORES') {
          setMessage('Esta ruta todavia no tiene tiendas asignadas.');
        }
        return;
      }

      const activeAssignment = await withTimeout(getRouteAssignmentForExecution(user.id, activeExecution, localOnly), 'resolucion de ruta para ejecucion');
      if (operationLoad.current !== loadId) return;
      if (activeAssignment && !isAssignmentOwnedByCurrentOperator(activeAssignment, operationOperatorId)) {
        setOperation(null);
        setViewState('ERROR');
        setMessage('La ejecucion activa pertenece a una ruta de otro operador.');
        return;
      }
      const [routeStops, routeVisits] = await Promise.all([
        withTimeout(getRouteStopsOfflineFirst(activeExecution.route_id, activeExecution.started_at ? new Date(activeExecution.started_at) : new Date(), localOnly), 'consulta de tiendas de ejecucion'),
        withTimeout(getRouteVisitsOfflineFirst(activeExecution.route_id, user.id, localOnly), 'consulta de visitas de ejecucion'),
      ]);

      if (operationLoad.current !== loadId) return;
      const nextOperation = buildOperationState(user.id, activeAssignment, filterStopsByOperator(routeStops, operationOperatorId), routeVisits, activeExecution, currentLoad, pendingLoadItems, inventory);
      visibleOperationScope.current = scopeKey;
          setOperation(nextOperation);
      setViewState(nextOperation.viewState);
      setGpsEnabled(activeExecution.status === 'active');
      if (nextOperation.viewState === 'EMPTY_NO_STORES') {
        setMessage('Esta ruta todavia no tiene tiendas asignadas.');
      }
    } catch (error) {
      if (operationLoad.current !== loadId) return;
      const errorMessage = error instanceof Error ? error.message : 'No fue posible cargar la operacion';
      setMessage(errorMessage);
      if (localOnly && visibleOperationScope.current !== scopeKey) { setOperation(null); setGpsEnabled(false); setViewState('ERROR'); }
    } finally {
      if (operationLoad.current === loadId) {
        refreshElapsedTime(value => value + 1);
        setLoading(false);
        if (localOnly && navigator.onLine) void loadOperation(false);
      }
    }
  }, [operationOperatorId, user?.id, includeSharedTeam, includeSharedPlanning]);

  useEffect(() => {
    void loadOperation();
    return () => { operationLoad.current += 1; };
  }, [loadOperation]);

  useEffect(() => {
    let refreshTimer: number | undefined;
    const refreshWhenOnline = () => {
      window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => { void loadOperation(); }, 100);
    };

    window.addEventListener('online', refreshWhenOnline);
    window.addEventListener('offline-data-refreshed', refreshWhenOnline);
    return () => {
      window.clearTimeout(refreshTimer);
      window.removeEventListener('online', refreshWhenOnline);
      window.removeEventListener('offline-data-refreshed', refreshWhenOnline);
    };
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
      if (!storeBelongsToOperator(stop.stores as Record<string, unknown> | null, operationOperatorId)) {
        setMessage('Esta tienda pertenece a otro operador y no puede visitarse desde esta operacion.');
        return;
      }

      setAutoOpening(true);
      const query = new URLSearchParams({
        routeId: operation.assignment.route_id,
        activation,
        guided: '1',
      });

      navigate(`/visit/${stop.store_id}?${query.toString()}`);
    },
    [autoOpening, navigate, operation?.assignment, operationOperatorId],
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
    if (operation.pendingLoad.delivery_review) { navigate('/inventario'); return; }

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

        if (operation.assignment.combination_id) {
          const combinedExecution = await startRouteExecution(operation.assignment, user.id, progress.nextStop?.store_id ?? null);
          setOperation(buildOperationState(user.id, operation.assignment, operation.stops, operation.visits,
            combinedExecution, operation.currentLoad, operation.pendingLoadItems, operation.sellerInventory));
          setGpsEnabled(true); void loadOperation(); return;
        }
        await beginSellerJourney(user.id, operationOperatorId, operation.assignment.route_id);
        const pendingExecution = await saveLocalRouteExecution({
          route_assignment_id: operation.assignment.id,
          route_id: operation.assignment.route_id,
          seller_id: user.id,
          operator_id: operation.assignment.routes?.owner_operator_id ?? operationOperatorId,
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
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'No fue posible iniciar la operacion';
      setMessage(errorMessage);
    }
  }

  async function finishJourney() {
    if (!operation?.execution || !user) {
      setMessage('No se encontro una ruta activa para finalizar. Actualiza la operacion e intenta de nuevo.');
      return;
    }

    const journey = operation.snapshot.journey;
    if (journey) {
      const validation = finishDomainJourney(journey, progress.pendingStores).validation;
      if (!validation.allowed) {
        setMessage(validation.message);
        return;
      }
    } else if (progress.pendingStores > 0) {
      setMessage('Aun tienes tiendas pendientes. Termina las visitas antes de finalizar la jornada.');
      return;
    }

    try {
      const closureDraft = await getSellerRouteClosureDraft(user.id, operationOperatorId);
      let completedExecution: RouteExecution = {
        ...operation.execution,
        completed_at: new Date().toISOString(),
        current_store_id: null,
        status: 'completed',
      };

      if (closureDraft?.execution.id === operation.execution.id) {
        try {
          await finalizeSellerRoute(closureDraft, 'Jornada finalizada desde operacion del vendedor.');
          completedExecution = {
            ...closureDraft.execution,
            completed_at: new Date().toISOString(),
            current_store_id: null,
            status: 'completed',
          };
        } catch (closureError) {
          // A failed formal closure must not mark the route complete.
          throw closureError;
        }
      } else {
        throw new Error('No se pudo verificar el cierre de la ruta activa. Actualiza la operación antes de reintentar.');
      }

      const nextOperation = buildOperationState(
        user.id,
        operation.assignment,
        operation.stops,
        operation.visits,
        completedExecution,
        operation.currentLoad,
        operation.pendingLoadItems,
        operation.sellerInventory,
      );
      setOperation(nextOperation);
      setViewState(nextOperation.viewState);
      setGpsEnabled(false);
      setMessage('');
      await finishSellerJourney(user.id);
      void processSyncQueue();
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
  const operationDate = new Date(operation?.execution?.started_at ?? Date.now()).toLocaleDateString('es-MX', { timeZone: 'America/Mexico_City' });

  return (
    <div className="page">
      <p className="section-kicker">Mi ruta de hoy</p>
      <h2 style={{ marginBottom: '4px' }}>{routeName !== 'No disponible' ? routeName : 'Operacion diaria'}</h2>
      {operation?.stops.some(stop=>stop.daily_order_date)&&<p style={{color:'#087f70',fontSize:'13px'}}>Orden temporal compartido · {operation.stops.find(stop=>stop.daily_order_date)?.daily_order_date}</p>}
      <p style={{ marginTop: 0, color: '#64748b' }}>
        {sellerName} · {operationDate}
      </p>

      {viewState === 'EMPTY_NO_ROUTE' && (
        <section style={panelStyle}>
          <p className="section-kicker">Ruta pendiente</p>
          <h3>No tienes ruta preparada para hoy</h3>
          <div style={{ display: 'grid', gap: '10px', margin: '16px 0' }}>
            <Metric label="Ruta asignada" value="No disponible" />
            <Metric label="Estado" value="Pendiente" />
            <Metric label="Tiendas de hoy" value={0} />
          </div>
          <p>{message || 'Contacta a Administracion o Supervisor para preparar tu operacion del dia.'}</p>
          <button type="button" onClick={() => void loadOperation()} style={primaryButtonStyle}>
            Actualizar operacion
          </button>
        </section>
      )}

      {viewState === 'EMPTY_NO_LOAD' && operation?.assignment && (
        <section style={panelStyle}>
          <p className="section-kicker">Ruta asignada</p>
          <h3>{routeName}</h3>
          <div style={{ display: 'grid', gap: '10px', margin: '16px 0' }}>
            <Metric label="Estado" value="Carga pendiente" />
            <Metric label="Tiendas de hoy" value={storeCount} />
            <Metric label="Visitadas" value={progress.completedStores} />
            <Metric label="Pendientes" value={progress.pendingStores} />
          </div>
          <p>{message || 'Tu ruta esta asignada. Espera la carga preparada para continuar con tu jornada.'}</p>
          <button type="button" onClick={() => void loadOperation()} style={primaryButtonStyle}>
            Actualizar operacion
          </button>
        </section>
      )}

      {viewState === 'EMPTY_NO_STORES' && operation && (
        <section style={panelStyle}>
          <p className="section-kicker">Ruta preparada</p>
          <h3>{routeName}</h3>
          <div style={{ display: 'grid', gap: '10px', margin: '16px 0' }}>
            <Metric label="Carga" value={loadStatusLabel} />
            <Metric label="Tiendas de hoy" value={0} />
            <Metric label="Estado" value="Sin visitas para hoy" />
          </div>
          <p>{message || 'Esta ruta no tiene tiendas que toquen hoy.'}</p>
          <button type="button" onClick={() => void loadOperation()} style={primaryButtonStyle}>
            Actualizar operacion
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
          <p className="section-kicker">Carga preparada</p>
          <h3>Confirma tu carga para iniciar jornada</h3>
          <div style={{ display: 'grid', gap: '10px', margin: '16px 0' }}>
            <Metric label="Ruta asignada" value={routeName} />
            <Metric label="Tiendas de hoy" value={storeCount} />
            <Metric label="Estado" value="Carga pendiente" />
          </div>
          <p>
            <strong>Supervisor:</strong> {String(operation.pendingLoad.created_by ?? operation.pendingLoad.loaded_by ?? operation.pendingLoad.actor ?? 'No registrado')}
          </p>
          <p>
            <strong>Folio:</strong> {String(operation.pendingLoad.load_number ?? operation.pendingLoad.id)}
          </p>
          <div style={{ marginTop: '14px' }}>
            <strong>Productos:</strong>
            {operation.pendingLoadItems.length === 0 ? (
              <p>Sin productos registrados en la carga.</p>
            ) : (
              <div style={{ display: 'grid', gap: '8px', marginTop: '10px' }}>
                {operation.pendingLoadItems.map((item) => (
                  <div key={String(item.id)} style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                    <span>{getRouteLoadItemProductName(item, productNames)}</span>
                    <strong>{Number(item.quantity ?? item.loaded_quantity ?? item.planned_quantity ?? 0)}</strong>
                  </div>
                ))}
              </div>
            )}
          </div>
          <button type="button" onClick={() => void receivePendingLoad()} style={{ ...primaryButtonStyle, marginTop: '18px' }}>
            {operation.pendingLoad.delivery_review ? 'Revisar entrega en Inventario' : 'Confirmar carga'}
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
            sellerName={sellerName}
          />
          <NextStorePanel
            nextStop={progress.nextStop}
            nextLocation={nextLocation}
            target={target}
            arrival={arrival}
            onOpen={(stop) => openVisit(stop, 'MANUAL')}
          />
          <TodayStoresPanel stops={operation.stops} visits={operation.visits} />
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
        <JourneyCompletePanel
          routeName={routeName}
          sellerName={sellerName}
          progress={progress}
          estimatedKilometers={estimatedKilometers}
          elapsedMinutes={elapsedMinutes}
          onFinish={() => void finishJourney()}
        />
      )}

      {viewState === 'READY' && nextAction === 'IR_LIQUIDACION' && (
        <JourneySummaryPanel
          routeName={routeName}
          sellerName={sellerName}
          operationDate={operationDate}
          progress={progress}
          estimatedKilometers={estimatedKilometers}
          elapsedMinutes={elapsedMinutes}
          stops={operation?.stops ?? []}
          visits={operation?.visits ?? []}
          completedAt={operation?.execution?.completed_at ?? null}
        />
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

function JourneyCompletePanel({
  routeName,
  sellerName,
  progress,
  estimatedKilometers,
  elapsedMinutes,
  onFinish,
}: {
  routeName: string;
  sellerName: string;
  progress: ReturnType<typeof calculateSellerRouteProgress>;
  estimatedKilometers: number;
  elapsedMinutes: number;
  onFinish: () => void;
}) {
  return (
    <section style={journeyDoneCardStyle}>
      <div style={journeyDoneHeroStyle}>
        <div style={{ minWidth: 0 }}>
          <p className="section-kicker" style={{ margin: 0 }}>
            Ruta completada
          </p>
          <h2 style={{ margin: '8px 0 0', fontSize: 'clamp(30px, 5vw, 44px)', lineHeight: 1.05 }}>Terminaste todas las visitas</h2>
          <p style={{ margin: '10px 0 0', color: '#475569', fontSize: '18px' }}>
            Cierra la jornada para guardar el cierre operativo y ver tu resumen del dia.
          </p>
        </div>
        <div style={journeyDoneIconStyle}>
          <CheckCircle2 size={38} />
        </div>
      </div>

      <div style={journeyStatsStyle}>
        <JourneyStat icon={<Route size={20} />} label="Ruta" value={routeName} />
        <JourneyStat icon={<ClipboardCheck size={20} />} label="Vendedor" value={sellerName} />
        <JourneyStat icon={<CheckCircle2 size={20} />} label="Visitadas" value={`${progress.completedStores}/${progress.totalStores}`} />
        <JourneyStat icon={<MapPin size={20} />} label="Kilometros est." value={`${estimatedKilometers.toFixed(1)} km`} />
        <JourneyStat icon={<Clock3 size={20} />} label="Tiempo operativo" value={`${elapsedMinutes} min`} />
        <JourneyStat icon={<Flag size={20} />} label="Pendientes" value={progress.pendingStores} />
      </div>

      <div style={journeyFooterStyle}>
        <div style={{ height: '10px', background: '#e5e7eb', borderRadius: '999px', overflow: 'hidden' }}>
          <div style={{ width: `${progress.percent}%`, height: '100%', background: '#16a34a', borderRadius: '999px' }} />
        </div>
        <button
          type="button"
          onClick={onFinish}
          style={{ ...primaryButtonStyle, minHeight: '60px', background: '#16a34a', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}
        >
          Finalizar jornada
          <ArrowRight size={20} />
        </button>
      </div>
    </section>
  );
}

function JourneySummaryPanel({
  routeName,
  sellerName,
  operationDate,
  progress,
  estimatedKilometers,
  elapsedMinutes,
  stops,
  visits,
  completedAt,
}: {
  routeName: string;
  sellerName: string;
  operationDate: string;
  progress: ReturnType<typeof calculateSellerRouteProgress>;
  estimatedKilometers: number;
  elapsedMinutes: number;
  stops: RouteStoreStop[];
  visits: RouteVisit[];
  completedAt: string | null;
}) {
  return (
    <section style={journeyDoneCardStyle}>
      <div style={journeyDoneHeroStyle}>
        <div style={{ minWidth: 0 }}>
          <p className="section-kicker" style={{ margin: 0 }}>
            En espera de supervisor
          </p>
          <h2 style={{ margin: '8px 0 0', fontSize: 'clamp(30px, 5vw, 44px)', lineHeight: 1.05 }}>Jornada terminada</h2>
          <p style={{ margin: '10px 0 0', color: '#475569', fontSize: '18px' }}>
            Tu jornada quedo cerrada. Espera a que el supervisor reciba tu carga y confirme la liquidacion.
          </p>
        </div>
        <div style={journeyDoneIconStyle}>
          <Flag size={38} />
        </div>
      </div>

      <div style={journeyStatsStyle}>
        <JourneyStat icon={<Route size={20} />} label="Ruta" value={routeName} />
        <JourneyStat icon={<ClipboardCheck size={20} />} label="Vendedor" value={sellerName} />
        <JourneyStat icon={<Clock3 size={20} />} label="Fecha" value={operationDate} />
        <JourneyStat icon={<CheckCircle2 size={20} />} label="Visitadas" value={`${progress.completedStores}/${progress.totalStores}`} />
        <JourneyStat icon={<MapPin size={20} />} label="Kilometros est." value={`${estimatedKilometers.toFixed(1)} km`} />
        <JourneyStat icon={<PackageCheck size={20} />} label="Cierre" value={completedAt ? new Date(completedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Registrado'} />
      </div>

      <div style={journeyFooterStyle}>
        <section style={{ ...panelStyle, marginTop: 0 }}>
          <h3 style={{ marginTop: 0 }}>Tiendas trabajadas</h3>
          <div style={{ display: 'grid', gap: '10px' }}>
            {stops.map((stop) => {
              const state = getVisitStateForStore(stop.store_id, visits);
              return (
                <div
                  key={stop.id}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'auto minmax(0, 1fr) auto',
                    gap: '10px',
                    alignItems: 'center',
                    padding: '12px',
                    borderRadius: '12px',
                    background: '#f8fafc',
                    border: '1px solid #e2e8f0',
                  }}
                >
                  <strong style={{ color: '#2563eb' }}>{stop.sequence ?? '-'}</strong>
                  <span style={{ minWidth: 0, fontWeight: 800, overflowWrap: 'anywhere' }}>{stop.stores?.name ?? 'Tienda sin nombre'}</span>
                  <VisitStateBadge state={state} />
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </section>
  );
}

function JourneyStat({ icon, label, value }: { icon: ReactNode; label: string; value: string | number }) {
  return (
    <div style={{ display: 'grid', gap: '8px', minHeight: '98px', padding: '14px', borderRadius: '12px', background: '#fff', border: '1px solid #e2e8f0' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#2563eb' }}>
        {icon}
        <span style={{ color: '#64748b', fontSize: '12px', fontWeight: 800, textTransform: 'uppercase' }}>{label}</span>
      </div>
      <strong style={{ fontSize: '22px', lineHeight: 1.15, overflowWrap: 'anywhere' }}>{value}</strong>
    </div>
  );
}

function RouteSummaryPanel({
  assignment,
  progress,
  estimatedKilometers,
  elapsedMinutes,
  remainingMinutes,
  sellerName,
}: {
  assignment: RouteAssignment;
  progress: ReturnType<typeof calculateSellerRouteProgress>;
  estimatedKilometers: number;
  elapsedMinutes: number;
  remainingMinutes: number;
  sellerName: string;
}) {
  return (
    <section style={panelStyle}>
      <p className="section-kicker">Mi ruta de hoy</p>
      <h2 style={{ marginBottom: '4px' }}>{assignment.routes?.name ?? 'Ruta asignada'}</h2>
      <p style={{ marginTop: 0, color: '#64748b' }}>
        Codigo: {assignment.routes?.code ?? assignment.route_id} · Vendedor: {sellerName}
      </p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 140px), 1fr))', gap: '12px' }}>
        <Metric label="Tiendas de hoy" value={progress.totalStores} />
        <Metric label="Visitadas" value={progress.completedStores} />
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
  const navigationUrl = target
    ? `https://www.google.com/maps/dir/?api=1&destination=${target.latitude},${target.longitude}&travelmode=driving`
    : '';

  return (
    <section style={panelStyle}>
      <div style={nextStoreHeaderStyle}>
        <div style={nextStoreIconStyle}>
          <Navigation size={24} />
        </div>
        <div>
          <p className="section-kicker" style={{ margin: 0 }}>
            Proximo destino
          </p>
          <h3 style={{ margin: '4px 0 0' }}>Primero ve a la tienda</h3>
        </div>
      </div>
      {!nextStop && <p>No hay tiendas pendientes en la ruta de hoy.</p>}

      {nextStop && (
        <>
          <div style={nextStoreHeroStyle}>
            <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
              <h2 style={{ marginTop: 0 }}>{nextStop.stores?.name ?? 'Tienda sin nombre'}</h2>
              <p style={{ marginTop: 0, color: '#64748b' }}>
                Abre la ruta para llegar. Cuando estes en la tienda, inicia la visita.
              </p>
              <div style={{ display: 'grid', gap: '8px', marginTop: '12px' }}>
                <StoreInfoLine label="Direccion" value={nextLocation?.address ?? 'Sin direccion registrada'} />
                <StoreInfoLine label="Referencia" value={nextLocation?.reference ?? 'Sin referencia registrada'} />
                <StoreInfoLine label="GPS" value={target ? `${target.latitude.toFixed(5)}, ${target.longitude.toFixed(5)}` : 'Sin GPS registrado'} />
              </div>
            </div>

            <div style={miniMapStyle} aria-label="Mapa de ubicacion de la siguiente tienda">
              {target ? (
                <NextStoreMiniMap target={target} storeName={nextStop.stores?.name ?? 'Tienda sin nombre'} />
              ) : (
                <div
                  style={{
                    height: '100%',
                    minHeight: '190px',
                    display: 'grid',
                    placeItems: 'center',
                    textAlign: 'center',
                    color: '#64748b',
                    padding: '18px',
                  }}
                >
                  <div>
                    <MapPin size={30} />
                    <strong style={{ display: 'block', marginTop: '8px', color: '#0f172a' }}>Sin GPS</strong>
                    <span>Registra coordenadas para abrir navegacion.</span>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '10px', marginTop: '16px' }}>
            {target ? (
              <button
                type="button"
                onClick={() => window.open(navigationUrl, '_blank', 'noopener,noreferrer')}
                style={{ ...primaryButtonStyle, background: '#0f766e', display: 'inline-flex', justifyContent: 'center', gap: '8px', alignItems: 'center' }}
              >
                <Navigation size={20} />
                Ir a tienda
              </button>
            ) : (
              <button
                type="button"
                disabled
                style={{
                  ...primaryButtonStyle,
                  background: '#94a3b8',
                  cursor: 'not-allowed',
                  display: 'inline-flex',
                  justifyContent: 'center',
                  gap: '8px',
                  alignItems: 'center',
                }}
              >
                <MapPin size={20} />
                Sin ruta GPS
              </button>
            )}
            <button
              type="button"
              onClick={() => onOpen(nextStop)}
              style={{ ...secondaryButtonStyle, display: 'inline-flex', justifyContent: 'center', gap: '8px', alignItems: 'center' }}
            >
              Ya llegue / Iniciar visita
              <ArrowRight size={20} />
            </button>
          </div>

          <div style={{ marginTop: '16px', padding: '14px', background: '#f8fafc', borderRadius: '14px', border: '1px solid #e2e8f0' }}>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <Radar size={18} color="#2563eb" />
              <strong>GPS de llegada</strong>
            </div>
            <div style={arrivalGridStyle}>
              <ArrivalMetric icon={<MapPin size={16} />} label="Radio" value={`${arrivalSettings.radiusMeters} m`} />
              <ArrivalMetric
                icon={<Navigation size={16} />}
                label="Distancia"
                value={arrival.distanceMeters !== null ? `${arrival.distanceMeters} m` : 'esperando GPS'}
              />
              <ArrivalMetric icon={<Clock3 size={16} />} label="Tiempo dentro" value={`${arrival.secondsInside} s`} />
            </div>
            {arrival.error && <p style={{ color: '#b91c1c' }}>{arrival.error}</p>}
          </div>
        </>
      )}
    </section>
  );
}

function NextStoreMiniMap({ target, storeName }: { target: { latitude: number; longitude: number }; storeName: string }) {
  const icon = useMemo(
    () =>
      L.divIcon({
        className: 'operation-next-store-marker',
        html: '<span><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"/><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="M15 22v-4a3 3 0 0 0-6 0v4"/><path d="M2 7h20"/><path d="M22 7v3a2 2 0 0 1-4 0V7"/><path d="M18 7v3a2 2 0 0 1-4 0V7"/><path d="M14 7v3a2 2 0 0 1-4 0V7"/><path d="M10 7v3a2 2 0 0 1-4 0V7"/><path d="M6 7v3a2 2 0 0 1-4 0V7"/></svg></span>',
        iconSize: [44, 44],
        iconAnchor: [22, 42],
        popupAnchor: [0, -40],
      }),
    [],
  );

  return (
    <MapContainer
      key={`${target.latitude}-${target.longitude}`}
      center={[target.latitude, target.longitude]}
      zoom={16}
      style={{ height: '220px', width: '100%' }}
      scrollWheelZoom={false}
      dragging
      zoomControl={false}
      attributionControl={false}
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <RefreshMiniMap target={target} />
      <Marker position={[target.latitude, target.longitude]} icon={icon}>
        <Popup>{storeName}</Popup>
      </Marker>
    </MapContainer>
  );
}

function RefreshMiniMap({ target }: { target: { latitude: number; longitude: number } }) {
  const map = useMap();

  useEffect(() => {
    map.setView([target.latitude, target.longitude], 16);
    window.setTimeout(() => map.invalidateSize(), 150);
  }, [map, target]);

  return null;
}

function ArrivalMetric({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'auto minmax(0, 1fr)',
        gap: '8px',
        alignItems: 'center',
        border: '1px solid #e2e8f0',
        borderRadius: '12px',
        background: '#fff',
        padding: '10px',
      }}
    >
      <span style={{ color: '#2563eb', display: 'grid', placeItems: 'center' }}>{icon}</span>
      <span>
        <small style={{ display: 'block', color: '#64748b', fontWeight: 700 }}>{label}</small>
        <strong>{value}</strong>
      </span>
    </div>
  );
}

function TodayStoresPanel({ stops, visits }: { stops: RouteStoreStop[]; visits: RouteVisit[] }) {
  return (
    <section style={panelStyle}>
      <h3>Tiendas de hoy</h3>
      {stops.length === 0 ? (
        <p>Esta ruta no tiene tiendas que toquen hoy.</p>
      ) : (
        <div style={{ display: 'grid', gap: '10px' }}>
          {stops.map((stop) => {
            const state = getVisitStateForStore(stop.store_id, visits);
            const location = getPrimaryLocation(stop);
            return (
              <div
                key={stop.id}
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'auto minmax(0,1fr)',
                  gap: '10px',
                  alignItems: 'start',
                  border: '1px solid #e2e8f0',
                  borderRadius: '10px',
                  padding: '10px',
                  background: '#f8fafc',
                }}
              >
                <strong style={{ color: '#2563eb' }}>{stop.sequence ?? '-'}</strong>
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                    <strong style={{ overflowWrap: 'break-word' }}>{stop.stores?.name ?? 'Tienda sin nombre'}</strong>
                    <VisitStateBadge state={state} />
                  </div>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '6px' }}>
                    {stop.stores?.visit_frequency && <SmallBadge>{stop.stores.visit_frequency}</SmallBadge>}
                    <SmallBadge>{location ? 'Con GPS' : 'Sin GPS'}</SmallBadge>
                  </div>
                  <p style={{ margin: '6px 0 0', color: '#64748b', fontSize: '13px' }}>
                    {location?.address ?? location?.reference ?? 'Sin direccion registrada'}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function StoreInfoLine({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: 'grid', gap: '2px' }}>
      <span style={{ color: '#64748b', fontSize: '12px', fontWeight: 800 }}>{label}</span>
      <span style={{ color: '#0f172a' }}>{value}</span>
    </div>
  );
}

function SmallBadge({ children }: { children: ReactNode }) {
  return (
    <span style={{ background: '#e0f2fe', color: '#075985', borderRadius: '999px', padding: '4px 8px', fontSize: '12px', fontWeight: 800 }}>
      {children}
    </span>
  );
}

function VisitStateBadge({ state }: { state: ReturnType<typeof getVisitStateForStore> }) {
  const styles: Record<string, CSSProperties> = {
    pendiente: { background: '#fef3c7', color: '#92400e' },
    en_proceso: { background: '#dbeafe', color: '#1d4ed8' },
    completada: { background: '#dcfce7', color: '#166534' },
  };
  const labels: Record<string, string> = {
    pendiente: 'Pendiente',
    en_proceso: 'En proceso',
    completada: 'Completada',
  };

  return (
    <span style={{ borderRadius: '999px', padding: '4px 8px', fontSize: '12px', fontWeight: 800, ...(styles[state] ?? styles.pendiente) }}>
      {labels[state] ?? state}
    </span>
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

async function getRouteAssignmentForExecution(sellerId: string, execution: RouteExecution, localOnly = false) {
  const activeAssignment = await getRouteAssignmentOfflineFirst(sellerId, execution.operator_id ?? null, localOnly).catch(() => null);
  if (activeAssignment?.route_id === execution.route_id) return activeAssignment;

  const cachedAssignment = (await getCachedRouteAssignmentForRoute(
    sellerId,
    execution.route_id,
    execution.operator_id ? [execution.operator_id] : [],
  )) as unknown as RouteAssignment | null;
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
      owner_operator_id: execution.operator_id ?? null,
    },
  } satisfies RouteAssignment;
}

function isAssignmentOwnedByCurrentOperator(assignment: RouteAssignment | null, operatorId: string | null) {
  if (!assignment) return false;
  return routeBelongsToOperator(assignment.routes as unknown as Record<string, unknown> | null, operatorId);
}

function filterStopsByOperator(stops: RouteStoreStop[], operatorId: string | null) {
  return stops.filter((stop) => storeBelongsToOperator(stop.stores as Record<string, unknown> | null, operatorId));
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
