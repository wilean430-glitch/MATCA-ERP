import { RecoveryBoard } from '@/features/recovery/RecoveryBoard';
import { RECOVERIES_CHANGED, readRecoverySnapshot } from '@/features/recovery/recoveryApi';
import { getAssignedRoutesForDate } from '@/domain/routes/fixedRouteAssignments';
import { useStableDataState } from '@/lib/react/useStableDataState';
import { getSellerJourneys } from '@/lib/offline/localJourneyRepository';
import { latestJourney, visitsForJourneyProgress, type JourneyPeriod } from '@/domain/seller-operation/journeyPeriod';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Navigation, MapPin } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { getCurrentOperationOperatorId, routeBelongsToOperator, storeBelongsToOperator } from '@/domain/operators/operationScope';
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
import { OperationPage } from '@/pages/OperationPage';
import { businessDateKey, isInJourneyPeriod, isPreviousBusinessDayActive } from '@/domain/seller-operation/journeyPeriod';
import { loadProspectorDayPlan } from '@/features/prospector/loadProspectorDayStops';
import { ProspectorDayMap } from '@/features/prospector/ProspectorDayMap';
import { CombinationFieldBanner } from '@/features/routes/combinations/CombinationFieldBanner';
import { PreviousJourneyNotice } from '@/components/feedback/PreviousJourneyNotice';
import { selectPendingRouteLoad } from '@/features/seller/operation/sellerOperationState';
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
  const { user, currentOperator, currentMembership, operatorContext, primaryRole } = useAuth();
  const navigate = useNavigate();
  const [availableAssignments, setAvailableAssignments] = useState<RouteAssignment[]>([]);
  const [chosenRouteId, setChosenRouteId] = useState('');
  const [assignment, setAssignment] = useStableDataState<RouteAssignment | null>(null);
  const [stops, setStops] = useStableDataState<RouteStoreStop[]>([]);
  const [visits, setVisits] = useStableDataState<RouteVisit[]>([]);
  const [execution, setExecution] = useStableDataState<RouteExecution | null>(null);
  const [routeState, setRouteState] = useState<RouteScreenState>('NO_ROUTE');
  const [loading, setLoading] = useState(true);
  const [, refreshElapsedTime] = useState(0);
  const routeLoad = useRef(0);
  const [routeLoadMessage, setRouteLoadMessage] = useState('');
  const [startingRoute, setStartingRoute] = useState(false);
  const [startRouteError, setStartRouteError] = useState('');
  const [startRouteSlow, setStartRouteSlow] = useState(false);
  const routeStartCommand = useRef<object | null>(null);
  const [journey, setJourney] = useStableDataState<JourneyPeriod|null>(null);
  const [gpsEnabled, setGpsEnabled] = useState(false);
  const [autoOpening, setAutoOpening] = useState(false);
  const [itineraryReviewActive, setItineraryReviewActive] = useState(false);
  const itineraryReviewRef = useRef(false);
  const onItineraryReviewChange = useCallback((active: boolean) => {
    // A GPS callback may already be queued when calculation starts.
    itineraryReviewRef.current = active;
    setItineraryReviewActive(active);
  }, []);
  const [creatingDevRoute, setCreatingDevRoute] = useState(false);
  const [pendingLoad, setPendingLoad] = useStableDataState<Record<string, unknown> | null>(null);
  const [pendingLoadItems, setPendingLoadItems] = useStableDataState<Record<string, unknown>[]>([]);
  const [loadReceived, setLoadReceived] = useState(false);
  const [sellerInventory, setSellerInventory] = useStableDataState<Record<string, unknown>[]>([]);

  const progressVisits = useMemo(()=>visitsForJourneyProgress(visits, execution ? {...journey, seller_id:execution.seller_id,route_id:execution.route_id,
    started_at:execution.started_at??'',finished_at:execution.completed_at,status:execution.status==='completed'?'completed':'active'} : journey),[visits,execution,journey]);
  const progress = useMemo(()=>calculateRouteProgress(stops,progressVisits),[stops,progressVisits]);
  const nextLocation = getPrimaryLocation(progress.nextStop);
  const estimatedKilometers = useMemo(() => estimateRouteKilometers(stops), [stops]);
  const routeStartedAt = execution?.started_at ?? null;
  const elapsedMinutes = routeStartedAt ? Math.max(Math.floor((Date.now() - new Date(routeStartedAt).getTime()) / 60000), 0) : 0;
  const remainingMinutes = getEstimatedRemainingMinutes(progress.pendingStores);
  const isRouteActive = execution?.status === 'active';
  const isPreviousJourney = isPreviousBusinessDayActive(execution);
  const operationOperatorId = useMemo(
    () => getCurrentOperationOperatorId({ currentOperator, currentMembership, operatorContext }),
    [currentMembership, currentOperator, operatorContext],
  );
  useEffect(() => { setAvailableAssignments([]); setChosenRouteId(''); }, [user?.id, operationOperatorId]);

  useEffect(() => {
    setStartingRoute(false);
    setStartRouteError('');
    setStartRouteSlow(false);
    return () => { routeStartCommand.current = null; };
  }, [user?.id, operationOperatorId, assignment?.route_id]);

  const loadRoute = useCallback(async (localOnly = true) => {
    const loadId = ++routeLoad.current;
    if (!user) {
      setLoading(false);
      return;
    }

    // Keep the visible route mounted during background sync; otherwise its road preview is lost.
    if (localOnly) setRouteLoadMessage('');

    try {
      const journeyRows=await getSellerJourneys(user.id);
      if(routeLoad.current!==loadId)return;
      setJourney(latestJourney(journeyRows));
      const [sellerLoads, inventory] = await Promise.all([
        getCachedRouteLoadsBySeller(user.id, operationOperatorId).catch(() => []),
        getLocalInventoryForSeller(user.id, operationOperatorId, false).catch(() => []),
      ]);
      const scopedSellerLoads = sellerLoads.filter((load) => {
        const loadOperatorId = String(load.operator_id ?? '');
        return !loadOperatorId || loadOperatorId === operationOperatorId;
      });
      const currentPendingLoad =
        selectPendingRouteLoad(scopedSellerLoads);

      if (routeLoad.current !== loadId) return;
      setPendingLoad(currentPendingLoad);
      setPendingLoadItems(currentPendingLoad ? await getCachedRouteLoadItems(String(currentPendingLoad.id)) : []);
      setSellerInventory(inventory);

      const activeExecution = await getActiveSellerRouteExecutionOfflineFirst(user.id, operationOperatorId, localOnly);
      if (routeLoad.current !== loadId) return;

      if (!activeExecution) {
        const choices = await getAssignedRoutesForDate(user.id, operationOperatorId ? [operationOperatorId] : [], localOnly).catch(async error => {
          const code = String(error?.code ?? '');
          if (code === '42501' || code.startsWith('PGRST30')) throw error;
          return getAssignedRoutesForDate(user.id, operationOperatorId ? [operationOperatorId] : [], true);
        });
        if (routeLoad.current !== loadId) return;
        setAvailableAssignments(choices);
        const activeAssignment = await getRouteAssignmentOfflineFirst(user.id, operationOperatorId, true, chosenRouteId || undefined);
        if (routeLoad.current !== loadId) return;

        if (!activeAssignment) {
          clearRouteState(choices.length > 1 ? 'Tienes varias rutas para hoy. Elige cuál vas a recorrer.' : 'Actualmente no existe una ruta asignada para este día.');
          return;
        }

        if (!isAssignmentOwnedByCurrentOperator(activeAssignment, operationOperatorId)) {
          clearRouteState('La ruta asignada no pertenece al operador activo.');
          return;
        }

        const assignmentExecution = await getRouteExecutionForAssignmentOfflineFirst(activeAssignment.id, user.id, operationOperatorId, localOnly);
        if (assignmentExecution) {
          const [routeStops, routeVisits] = await Promise.all([
            getRouteStopsOfflineFirst(activeAssignment.route_id, assignmentExecution.started_at ? new Date(assignmentExecution.started_at) : new Date(), localOnly),
            getRouteVisitsOfflineFirst(activeAssignment.route_id, user.id, localOnly),
          ]);
          if (routeLoad.current !== loadId) return;
          setAssignment(activeAssignment);
          const dayPlan = primaryRole === 'Prospector' && activeAssignment.routes
            ? await loadProspectorDayPlan(user.id, activeAssignment.routes, routeStops, routeVisits, assignmentExecution.started_at ? new Date(assignmentExecution.started_at) : new Date()) : {stops: routeStops, visits: routeVisits};
          if (routeLoad.current !== loadId) return;
          setStops(filterStopsByOperator(dayPlan.stops, operationOperatorId));
          setVisits(dayPlan.visits);
          setExecution(assignmentExecution);
          setGpsEnabled(assignmentExecution.status === 'active');
          setRouteState(assignmentExecution.status === 'active' ? 'ROUTE_ACTIVE' : assignmentExecution.status === 'completed' ? 'ROUTE_COMPLETED' : 'ROUTE_ASSIGNED');
          return;
        }

        const [routeStops, routeVisits] = await Promise.all([
          getRouteStopsOfflineFirst(activeAssignment.route_id, new Date(), localOnly),
          getRouteVisitsOfflineFirst(activeAssignment.route_id, user.id, localOnly),
        ]);
        if (routeLoad.current !== loadId) return;
        setAssignment(activeAssignment);
        const dayPlan = primaryRole === 'Prospector' && activeAssignment.routes
          ? await loadProspectorDayPlan(user.id, activeAssignment.routes, routeStops, routeVisits) : {stops: routeStops, visits: routeVisits};
        if (routeLoad.current !== loadId) return;
        setStops(filterStopsByOperator(dayPlan.stops, operationOperatorId));
        setVisits(dayPlan.visits);
        setExecution(null);
        setGpsEnabled(false);
        setRouteState('ROUTE_ASSIGNED');
        return;
      }

      const activeAssignment = await getRouteAssignmentForExecution(user.id, activeExecution, localOnly);
      if (routeLoad.current !== loadId) return;
      if (activeAssignment && !isAssignmentOwnedByCurrentOperator(activeAssignment, operationOperatorId)) {
        clearRouteState('La ejecucion activa pertenece a una ruta de otro operador.');
        return;
      }
      setAssignment(activeAssignment);

      const [routeStops, routeVisits] = await Promise.all([
        getRouteStopsOfflineFirst(activeExecution.route_id, activeExecution.started_at ? new Date(activeExecution.started_at) : new Date(), localOnly),
        getRouteVisitsOfflineFirst(activeExecution.route_id, user.id, localOnly),
      ]);

      if (routeLoad.current !== loadId) return;
      const dayPlan = primaryRole === 'Prospector' && activeAssignment?.routes
        ? await loadProspectorDayPlan(user.id, activeAssignment.routes, routeStops, routeVisits, activeExecution.started_at ? new Date(activeExecution.started_at) : new Date()) : {stops: routeStops, visits: routeVisits};
      if (routeLoad.current !== loadId) return;
      setStops(filterStopsByOperator(dayPlan.stops, operationOperatorId));
      setVisits(dayPlan.visits);
      setExecution(activeExecution);
      setGpsEnabled(activeExecution.status === 'active');
      setRouteState('ROUTE_ACTIVE');
    } catch (error) {
      if (routeLoad.current !== loadId) return;
      const message = error instanceof Error ? error.message : 'No fue posible cargar la ruta';
      setRouteLoadMessage(message);
      if (localOnly) setRouteState('NO_ROUTE');
    } finally {
      if (routeLoad.current === loadId) {
        refreshElapsedTime(value => value + 1);
        setLoading(false);
        if (localOnly && navigator.onLine) void loadRoute(false);
      }
    }
  }, [operationOperatorId, user?.id, primaryRole, chosenRouteId]);

  useEffect(() => {
    void loadRoute();
    return () => { routeLoad.current += 1; };
  }, [loadRoute]);

  useEffect(() => {
    let refreshTimer: number | undefined;
    let localFirst = false;
    const schedule = (localOnly: boolean) => {
      localFirst = localFirst || localOnly;
      window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => {
        refreshTimer = undefined;
        const readLocalFirst = localFirst;
        localFirst = false;
        void loadRoute(readLocalFirst);
      }, 100);
    };
    const refreshRouteWhenOnline = () => {
      schedule(true);
    };
    const refreshVisibleRoute = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) schedule(false);
    };

    window.addEventListener('online', refreshRouteWhenOnline);
    window.addEventListener('offline-data-refreshed', refreshRouteWhenOnline);
    window.addEventListener('offline-sync-finished', refreshVisibleRoute);
    window.addEventListener('focus', refreshVisibleRoute);
    document.addEventListener('visibilitychange', refreshVisibleRoute);
    const timer = window.setInterval(refreshVisibleRoute, 30000);

    return () => {
      window.removeEventListener('online', refreshRouteWhenOnline);
      window.removeEventListener('offline-data-refreshed', refreshRouteWhenOnline);
      window.removeEventListener('offline-sync-finished', refreshVisibleRoute);
      window.removeEventListener('focus', refreshVisibleRoute);
      document.removeEventListener('visibilitychange', refreshVisibleRoute);
      window.clearInterval(timer);
      window.clearTimeout(refreshTimer);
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
      if (itineraryReviewRef.current) {
        if (activation === 'MANUAL') setRouteLoadMessage('Confirma o cancela la propuesta del recorrido antes de abrir una visita.');
        return;
      }
      if (isPreviousJourney && !window.confirm('Esta ruta pertenece a una jornada anterior sin terminar. ¿Continuar la visita en esa jornada anterior?')) return;

      setAutoOpening(true);

      const query = new URLSearchParams({
        routeId: assignment.route_id,
        activation,
        guided: '1',
      });
      if (primaryRole === 'Prospector') query.set('returnTo', '/prospectos');
      if (assignment.combination_id) query.set('returnTo', '/ruta');
      if (stop.prospect_id) query.set('prospectId', stop.prospect_id);

      navigate(`/visit/${stop.store_id}?${query.toString()}`);
    },
    [assignment, autoOpening, navigate, primaryRole, isPreviousJourney],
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
    enabled: gpsEnabled && isRouteActive && !isPreviousJourney && !itineraryReviewActive && Boolean(progress.nextStop),
    radiusMeters: arrivalSettings.radiusMeters,
    minSeconds: arrivalSettings.minSeconds,
    onArrived: () => {
      if (progress.nextStop) {
        openVisit(progress.nextStop, 'AUTOMATICA');
      }
    },
  });

  async function startRoute() {
    // React state alone cannot stop two clicks before the next render.
    if (routeStartCommand.current) return;
    if (!assignment || !user) {
      setStartRouteError('No se pudo identificar tu sesión o la ruta. Revisa la conexión y vuelve a cargar la ruta; tus datos se conservan.');
      return;
    }
    setStartRouteError('');
    if (execution?.status === 'active') {
      setGpsEnabled(true);
      setRouteState('ROUTE_ACTIVE');
      return;
    }
    const command = {};
    routeStartCommand.current = command;
    setStartingRoute(true);
    setStartRouteSlow(false);
    // Feedback is not cancellation: a write may still finish safely.
    const slowNotice = setTimeout(() => {
      if (routeStartCommand.current === command) setStartRouteSlow(true);
    }, 12000);
    try {
      const startedExecution = await startRouteExecution(assignment, user.id, progress.nextStop?.store_id ?? null);
      if (routeStartCommand.current !== command) return;
      setExecution(startedExecution);
      setGpsEnabled(true);
      setRouteState('ROUTE_ACTIVE');
    } catch (error) {
      if (routeStartCommand.current !== command) return;
      const message =
        error instanceof Error
          ? error.message
          : typeof error === 'object' && error !== null && 'message' in error
            ? String((error as { message: unknown }).message)
            : '';
      setStartRouteError(message.trim() || 'No fue posible iniciar la ruta. Revisa la conexión e inténtalo de nuevo; tus datos se conservan.');
    } finally {
      clearTimeout(slowNotice);
      if (routeStartCommand.current === command) {
        routeStartCommand.current = null;
        setStartingRoute(false);
        setStartRouteSlow(false);
      }
    }
  }

  async function receivePendingLoad() {
    if (!pendingLoad || !user) return;
    if (pendingLoad.delivery_review) { navigate('/inventario'); return; }

    try {
      await receiveRouteLoad(String(pendingLoad.id), user.email ?? user.id);
      setPendingLoad(null);
      setPendingLoadItems([]);
      setLoadReceived(true);
      setSellerInventory(await getLocalInventoryForSeller(user.id, operationOperatorId).catch(() => []));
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

  if (!loading && routeState === 'ROUTE_COMPLETED') return <OperationPage />;

  if (loading) {
    return (
      <div className="page">
        <p>Cargando ruta...</p>
      </div>
    );
  }

  return (
    <div className="page">
      <RouteStartFeedback error={startRouteError} busy={startingRoute} slow={startRouteSlow} />
      {primaryRole === 'Prospector' && <RecoveryBoard compact sellerId={user?.id}/>}
      {!isRouteActive && availableAssignments.length > 1 && <section style={panelStyle}><label>Ruta de hoy<select aria-label="Elegir ruta de hoy" value={chosenRouteId} onChange={event => setChosenRouteId(event.target.value)} style={{...secondaryButtonStyle,width:'100%',marginTop:8}}><option value="">Seleccionar ruta</option>{availableAssignments.map(row => <option key={row.route_id} value={row.route_id}>{row.routes?.name}</option>)}</select></label></section>}
      {isPreviousJourney && execution?.started_at ? (
        <PreviousJourneyNotice startedAt={execution.started_at} onReview={() => navigate(primaryRole === 'Prospector' ? '/prospectos#prospector-liquidacion' : '/operacion')} />
      ) : null}
      {import.meta.env.DEV && (primaryRole === 'Administrador' || primaryRole === 'Supervisor') && (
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
            {pendingLoad.delivery_review ? 'REVISAR ENTREGA EN INVENTARIO' : 'RECIBIR CARGA'}
          </button>
        </section>
      )}

      {!pendingLoad && loadReceived && (
        <section style={{ ...panelStyle, borderColor: '#16a34a', background: '#f0fdf4' }}>
          <h3>Carga recibida correctamente.</h3>
          <button type="button" onClick={() => void startRoute()} disabled={startingRoute} aria-busy={startingRoute} style={{ ...primaryButtonStyle, opacity: startingRoute ? 0.7 : 1 }}>
            {startingRoute ? 'Iniciando…' : 'INICIAR JORNADA'}
          </button>
        </section>
      )}

      {routeState !== 'NO_ROUTE' && assignment && !pendingLoad && (
        <>
          <p className="section-kicker">{getRouteStateLabel(routeState)}</p>
          <h2>
            {assignment.routes?.code} - {assignment.routes?.name}
          </h2>
          {stops.some(stop=>stop.daily_order_date)&&<p style={{color:'#087f70',fontSize:'13px'}}>Orden temporal compartido · {stops.find(stop=>stop.daily_order_date)?.daily_order_date}</p>}
        </>
      )}

      {assignment?.combination_id && <CombinationFieldBanner assignment={assignment} stops={stops} visits={progressVisits}
        active={isRouteActive && !autoOpening && !isPreviousJourney} onChoose={stop => openVisit(stop, 'MANUAL')} />}

      {routeState !== 'NO_ROUTE' && assignment && !pendingLoad && (
      <section style={panelStyle}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 140px), 1fr))', gap: '12px' }}>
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

      {primaryRole === 'Prospector' && assignment && <ProspectorDayMap stops={stops} workDate={businessDateKey(execution?.started_at ?? new Date())}
        routeId={assignment.route_id} sellerId={user?.id} operatorId={operationOperatorId ?? undefined} started={isRouteActive} completed={routeState === 'ROUTE_COMPLETED'}
        visits={progressVisits}
        onConfirmed={setStops} onRefresh={() => void loadRoute(false)} onReviewStateChange={onItineraryReviewChange} />}

      {routeState === 'ROUTE_ASSIGNED' && assignment && !pendingLoad && !loadReceived && (
        <section style={panelStyle}>
          <h3>INICIAR JORNADA</h3>
          <p>Fecha: {new Date().toLocaleDateString()}</p>
          <p>Hora: {new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>
          <p>Ruta: {assignment.routes?.code} - {assignment.routes?.name}</p>
          <p>Tiendas: {progress.totalStores}</p>
          <p>Inventario disponible: {sellerInventory.reduce((sum, item) => sum + Number(item.quantity ?? 0), 0)} piezas</p>
          <button type="button" onClick={() => void startRoute()} disabled={startingRoute} aria-busy={startingRoute} style={{ ...primaryButtonStyle, opacity: startingRoute ? 0.7 : 1 }}>
            {startingRoute ? 'Iniciando…' : 'COMENZAR'}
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

          {!progress.nextStop && <p>{stops.length === 0 ? 'No hay tiendas disponibles para esta ruta.' : 'Todas las tiendas fueron visitadas.'}</p>}

          {progress.nextStop && (
            <>
              <h2>{progress.nextStop.stores?.name ?? 'Tienda sin nombre'}</h2>
              <p>{nextLocation?.address ?? 'Sin direccion registrada'}</p>
              <p>{nextLocation?.reference ?? 'Sin referencia registrada'}</p>

              <div style={{ display: 'grid', gap: '10px', marginTop: '16px' }}>
                {target && (
                  <button
                    type="button"
                    onClick={() => window.open(`https://www.google.com/maps/dir/?api=1&destination=${target.latitude},${target.longitude}&travelmode=driving`, '_blank', 'noopener,noreferrer')}
                    style={{ ...primaryButtonStyle, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}
                  >
                    <Navigation size={20} /> Ir a tienda
                  </button>
                )}
                {!target && <p role="status">Esta tienda no tiene ubicacion GPS registrada.</p>}

                <button type="button" disabled={itineraryReviewActive} onClick={() => openVisit(progress.nextStop!, 'MANUAL')} style={{ ...secondaryButtonStyle, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                  <MapPin size={20} /> Ya llegue / Iniciar visita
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

function RouteStartFeedback({ error, busy, slow }: { error: string; busy: boolean; slow: boolean }) {
  if (!error && !busy) return null;
  return (
    <section role={error ? 'alert' : 'status'} style={{ ...panelStyle, borderColor: error ? '#f59e0b' : '#99d5cd', background: error ? '#fffbeb' : '#f0fdfa' }}>
      <strong>{error ? 'No se pudo comenzar' : 'Iniciando tu ruta…'}</strong>
      <p>{error || (slow ? 'Está tardando más de lo habitual. Seguimos esperando la confirmación; no necesitas pulsar otra vez. Tus datos se conservan.' : 'Estamos preparando tu jornada. Espera la confirmación.')}</p>
    </section>
  );
}
