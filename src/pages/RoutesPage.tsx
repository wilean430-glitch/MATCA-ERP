import { PermanentRoutes } from '@/features/routes/PermanentRoutes';
import { saveFixedRoute } from '@/domain/routes/fixedRouteEditor';
import { deferredPage as lazy } from '@/app/deferredPage';
import { Link } from 'react-router-dom';
import { FormEvent, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, CalendarDays, Check, ChevronDown, LocateFixed, MapPin, MoreHorizontal, Pencil, Plus, RotateCcw, Route as RouteIcon, Save, Store as StoreIcon, Trash2, UserRound, X } from 'lucide-react';
import { routeMapStops } from '@/features/routes/routeMapModel';
import { routeWeekPresentation } from '@/features/routes/routeWeekPresentation';
import { useDailyRoutePlan } from '@/features/routes/useDailyRoutePlan';
import { RouteRemovalDialog } from '@/features/routes/RouteRemovalDialog';
import './routes-page.css';
import { useAuth } from '@/app/providers/AuthProvider';
import { assignSellerToRoute, clearSellerFromRoute, getAssignableSellers, type AssignableSeller } from '@/domain/routes/routeAssignments';
import {
  ROUTE_VISIT_DAYS,
  formatDistance,
  getAlternativeRouteWithCapacity,
  getRouteExchangeSuggestion,
  getOperationalRouteStoresForDate,
  getRouteCapacity,
  getRouteOptimizationRecommendation,
  getRouteSuggestions,
  isStoreDueForWeek,
  isRouteStoreDueForWeek,
  normalizeVisitDay,
  type RouteExchangeSuggestion,
  type RouteOptimizationRecommendation,
  type RouteVisitDay,
} from '@/domain/routes/fixedRoutePlanning';
import { applyRouteOwnerScope, getRequiredRouteOwnerId, getRouteOwnerScope } from '@/domain/routes/routeOwnership';
import { getTodayDateKey } from '@/domain/routes/routeExecution';
import { applyStoreOwnerScope, getStoreOwnerScope } from '@/domain/stores/storeOwnership';
import { supabase } from '@/lib/supabase/client';
import { VisitDatePicker } from '@/features/routes/VisitDatePicker';
import { routeScheduleErrorMessage } from '@/features/routes/routeScheduleError';
import { RouteVisitScheduleDialog } from '@/features/routes/RouteVisitScheduleDialog';
import { firstRouteVisit, routeDateLabel, validateRouteVisit } from '@/features/routes/visitCalendar';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';

const RoutePreviewMap = lazy(() => import('@/features/routes/RoutePreviewMap'));

type Route = {
  is_active: boolean | null;
  first_visit_date?: string | null;
  id: string;
  code: string;
  name: string;
  visit_day?: string | null;
  max_stores?: number | null;
  default_seller_id?: string | null;
  owner_operator_id?: string | null;
  deleted_at?: string | null;
};

type Store = {
  id: string;
  code: string | null;
  name: string;
  visit_day?: string | null;
  visit_frequency?: string | null;
  visit_cycle_start_date?: string | null;
  operative_status?: string | null;
  owner_operator_id?: string | null;
  store_locations?: Array<{
    latitude: number | null;
    longitude: number | null;
    is_primary: boolean | null;
  }> | null;
};

type RouteStore = {
  visit_cycle_start_date?: string | null;
  id: string;
  route_id: string;
  store_id: string;
  sequence: number | null;
  is_active: boolean | null;
  routes?: Pick<Route, 'id' | 'owner_operator_id'> | null;
  stores: Store | null;
};

type RouteCardProps = {
  canManageCalendar?: boolean;
  onSchedule?: (routeId: string, storeId?: string) => void;
  viewerId?: string;
  route: Route;
  assignedStores: RouteStore[];
  availableStores: Store[];
  allStores: Store[];
  isEditing: boolean;
  editCode: string;
  editName: string;
  selectedStoreId: string;
  sellers: AssignableSeller[];
  routes: Route[];
  routeStores: RouteStore[];
  selectedDay: RouteVisitDay;
  editVisitDay: string;
  editMaxStores: string;
  editDefaultSellerId: string;
  onStartEdit: (route: Route) => void;
  onCancelEdit: () => void;
  onEditCodeChange: (value: string) => void;
  onEditNameChange: (value: string) => void;
  onEditVisitDayChange: (value: string) => void;
  onEditMaxStoresChange: (value: string) => void;
  onEditDefaultSellerChange: (value: string) => void;
  onSaveEdit: () => Promise<void>;
  onDeleteRoute: (route: Route) => Promise<void>;
  onPrepareToday: (route: Route) => Promise<void>;
  onSelectStore: (routeId: string, storeId: string) => void;
  onAddStore: (routeId: string, storeId?: string) => Promise<void>;
  onRemoveStore: (routeStore: RouteStore) => Promise<void>;
  onApplyExchange: (exchange: RouteExchangeSuggestion) => Promise<void>;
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

const disabledButtonStyle = {
  ...secondaryButtonStyle,
  color: '#94a3b8',
  background: '#f8fafc',
  cursor: 'not-allowed',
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

type StorePreparationFilter = 'incomplete' | 'missing_day' | 'missing_frequency' | 'missing_gps' | 'ready';

const VISIT_FREQUENCIES = ['Semanal', 'Quincenal', 'Mensual', 'Ocasional'] as const;
const PREPARATION_PAGE_SIZE = 36;

export function RoutesPage() {
  const { user, roles, primaryRole, currentMembership, currentOperator, operatorContext } = useAuth();
  const canManageCalendar = (roles ?? [primaryRole]).some(role => role === 'Administrador' || role === 'Supervisor');
  const [firstVisitDate, setFirstVisitDate] = useState('');
  const [schedule, setSchedule] = useState<{ routeId: string; ids: string[]; adding: boolean; date: string } | null>(null);
  const [scheduleBusy, setScheduleBusy] = useState(false), [scheduleError, setScheduleError] = useState('');
  const scheduleLock = useRef(false);
  const [archived, setArchived] = useState<Route[]>([]);
  const [routes, setRoutes] = useState<Route[]>([]);
  const [routeStores, setRouteStores] = useState<RouteStore[]>([]);
  const [stores, setStores] = useState<Store[]>([]);
  const [sellers, setSellers] = useState<AssignableSeller[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [removalRoute, setRemovalRoute] = useState<Route | null>(null);
  const ownerInput = useMemo(() => ({ currentMembership, currentOperator, operatorContext }), [currentMembership, currentOperator, operatorContext]);
  const ownerScope = useMemo(() => getStoreOwnerScope(ownerInput), [ownerInput]);
  const routeOwnerScope = useMemo(() => getRouteOwnerScope(ownerInput), [ownerInput]);
  const ownerScopeKey = ownerScope.join('|');
  const [showForm, setShowForm] = useState(false);
  const [selectedDay, setSelectedDay] = useState<RouteVisitDay>('Lunes');
  const [routeCode, setRouteCode] = useState('');
  const [routeName, setRouteName] = useState('');
  const [routeVisitDay, setRouteVisitDay] = useState<RouteVisitDay>('Lunes');
  const [routeMaxStores, setRouteMaxStores] = useState('20');
  const [routeDefaultSellerId, setRouteDefaultSellerId] = useState('');
  const [editingRouteId, setEditingRouteId] = useState<string | null>(null);
  const [editRouteCode, setEditRouteCode] = useState('');
  const [editRouteName, setEditRouteName] = useState('');
  const [editRouteVisitDay, setEditRouteVisitDay] = useState('');
  const [editRouteMaxStores, setEditRouteMaxStores] = useState('');
  const [editRouteDefaultSellerId, setEditRouteDefaultSellerId] = useState('');
  const [selectedStoresByRoute, setSelectedStoresByRoute] = useState<Record<string, string>>({});
  const [storePreparationFilter, setStorePreparationFilter] = useState<StorePreparationFilter>('incomplete');
  const [selectedPreparationStoreIds, setSelectedPreparationStoreIds] = useState<string[]>([]);
  const [preparationPage, setPreparationPage] = useState(1);
  const [bulkVisitDay, setBulkVisitDay] = useState<RouteVisitDay>('Lunes');
  const [bulkVisitFrequency, setBulkVisitFrequency] = useState<(typeof VISIT_FREQUENCIES)[number]>('Semanal');
  const [isPreparationOpen, setIsPreparationOpen] = useState(false);

  async function loadRoutes() {
    const { data, error } = await applyRouteOwnerScope(
      supabase.from('routes').select('id, code, name, is_active, visit_day, first_visit_date, max_stores, default_seller_id, owner_operator_id, deleted_at'),
      routeOwnerScope,
    ).order('name');

    if (error) {
      setMessage(error.message);
      return;
    }

    setRoutes((data ?? []).filter((r:Route)=>!r.deleted_at));
    setArchived((data ?? []).filter((r:Route)=>r.deleted_at));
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
        visit_cycle_start_date,
        routes (
          id,
          owner_operator_id
        ),
        stores (
          id,
          name,
          code,
          visit_day,
          visit_frequency,
          visit_cycle_start_date,
          operative_status,
          owner_operator_id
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
      routes: Array.isArray(routeStore.routes) ? routeStore.routes[0] : routeStore.routes,
    }));

    const scopedRouteStores = ownerScope.length > 0
      ? normalizedRouteStores.filter((routeStore) => {
        const routeOwnerId = String((routeStore.routes as RouteStore['routes'])?.owner_operator_id ?? '');
        const storeOwnerId = String((routeStore.stores as Store | null)?.owner_operator_id ?? '');
        return ownerScope.includes(routeOwnerId) && routeOwnerId === storeOwnerId;
      })
      : [];

    setRouteStores(scopedRouteStores as unknown as RouteStore[]);
  }

  async function loadStores() {
    const { data, error } = await applyStoreOwnerScope(
      supabase
        .from('stores')
        .select('id, name, code, visit_day, visit_frequency, visit_cycle_start_date, operative_status, owner_operator_id, store_locations(latitude, longitude, is_primary)'),
      ownerScope,
    ).order('name');

    if (error) {
      setMessage(error.message);
      return;
    }

    setStores(data ?? []);
  }

  async function loadSellers() {
    try {
      setSellers(await getAssignableSellers({ operatorIds: ownerScope }));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No fue posible cargar vendedores.');
    }
  }

  async function loadPageData() {
    setLoading(true);
    await Promise.all([loadRoutes(), loadRouteStores(), loadStores(), loadSellers()]);
    setLoading(false);
  }

  useEffect(() => {
    void loadPageData();
  }, [ownerScopeKey]);

  async function createRoute(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManageCalendar) { setMessage('Solo administradores y supervisores pueden programar rutas.'); return; }
    const startDate = firstVisitDate || firstRouteVisit(routeVisitDay);
    const dateError = validateRouteVisit(startDate, routeVisitDay);
    if (dateError) { setMessage(dateError); return; }

    if (!routeCode.trim() || !routeName.trim()) {
      setMessage('Completa todos los campos');
      return;
    }

    const owner = getRequiredRouteOwnerId(ownerInput);
    if (!owner.ownerId) {
      setMessage(owner.error ?? 'No se encontro un operador activo para asignar la ruta.');
      return;
    }

    const sellerValidation = await validateSellerForRouteOwner(routeDefaultSellerId, owner.ownerId);
    if (!sellerValidation.valid) {
      setMessage(sellerValidation.message);
      return;
    }

    const { error } = await supabase
      .from('routes')
      .insert({
        code: routeCode.trim(),
        name: routeName.trim(),
        visit_day: routeVisitDay,
        first_visit_date: startDate,
        max_stores: parseOptionalPositiveInteger(routeMaxStores),
        default_seller_id: routeDefaultSellerId || null,
        owner_operator_id: owner.ownerId,
      })
      .select('id')
      .single();

    if (error) {
      setMessage(error.message);
      return;
    }

    const { error: trialProcessError } = await supabase.rpc('process_matured_prospect_trials', { target_prospectist_id: null });

    setMessage(trialProcessError
      ? `Ruta creada, pero no se pudo procesar la lista de espera: ${trialProcessError.message}`
      : routeDefaultSellerId ? 'Ruta creada con vendedor fijo. Aparecerá en su día de visita. Se reviso la lista de espera.' : 'Ruta creada correctamente. Se reviso la lista de espera.');
    setRouteCode('');
    setFirstVisitDate('');
    setRouteName('');
    setRouteVisitDay(selectedDay);
    setRouteMaxStores('20');
    setRouteDefaultSellerId('');
    setShowForm(false);
    await loadRoutes();
  }

  function startEditRoute(route: Route) {
    setEditingRouteId(route.id);
    setEditRouteCode(route.code);
    setEditRouteName(route.name);
    setEditRouteVisitDay(normalizeVisitDay(route.visit_day) ?? selectedDay);
    setEditRouteMaxStores(route.max_stores ? String(route.max_stores) : '');
    setEditRouteDefaultSellerId(route.default_seller_id ?? '');
  }

  function cancelEditRoute() {
    setEditingRouteId(null);
    setEditRouteCode('');
    setEditRouteName('');
    setEditRouteVisitDay('');
    setEditRouteMaxStores('');
    setEditRouteDefaultSellerId('');
  }

  async function updateRoute() {
    if (!editingRouteId) return;

    if (!editRouteCode.trim() || !editRouteName.trim()) {
      setMessage('Completa codigo y nombre');
      return;
    }

    const route = routes.find((item) => item.id === editingRouteId);
    const ownerOperatorId = route?.owner_operator_id ?? null;
    const sellerValidation = await validateSellerForRouteOwner(editRouteDefaultSellerId, ownerOperatorId);
    if (!sellerValidation.valid) {
      setMessage(sellerValidation.message);
      return;
    }

    try {
      await saveFixedRoute(editingRouteId, editRouteDefaultSellerId || null, {
        code: editRouteCode.trim(), name: editRouteName.trim(), visit_day: editRouteVisitDay || null,
        max_stores: parseOptionalPositiveInteger(editRouteMaxStores),
      });
    } catch (error) { setMessage(getRouteAssignmentErrorMessage(error)); return; }

    const { error: trialProcessError } = await supabase.rpc('process_matured_prospect_trials', { target_prospectist_id: null });

    setMessage(trialProcessError
      ? `Ruta actualizada, pero no se pudo procesar la lista de espera: ${trialProcessError.message}`
      : editRouteDefaultSellerId ? 'Ruta actualizada con vendedor fijo. Aparecerá en su día de visita. Se reviso la lista de espera.' : 'Ruta actualizada correctamente. Se reviso la lista de espera.');
    cancelEditRoute();
    await loadRoutes();
  }

  async function deleteRoute(route: Route) {
    setRemovalRoute(route);
  }

  function selectStore(routeId: string, storeId: string) {
    setSelectedStoresByRoute((current) => ({
      ...current,
      [routeId]: storeId,
    }));
  }

  async function addStoreToRoute(routeId: string, explicitStoreId?: string) {
    const storeId = explicitStoreId ?? selectedStoresByRoute[routeId];

    if (!storeId) {
      setMessage('Selecciona una tienda');
      return;
    }
    if (!canManageCalendar) { setMessage('Solo administradores y supervisores pueden programar tiendas.'); return; }

    const route = routes.find((item) => item.id === routeId);
    const store = stores.find((item) => item.id === storeId);
    if (!route?.owner_operator_id || !store?.owner_operator_id || route.owner_operator_id !== store.owner_operator_id) {
      setMessage('La tienda seleccionada no pertenece al mismo operador de la ruta.');
      return;
    }

    if (getRouteCapacity(route, routeStores).isFull) {
      setMessage('La ruta ya alcanzo su capacidad maxima.');
      return;
    }

    setScheduleError('');
    setSchedule({ routeId, ids: [storeId], adding: true, date: firstRouteVisit(route.visit_day ?? '', route.first_visit_date) });
  }

  function openSchedule(routeId: string, storeId?: string) {
    if (!canManageCalendar) return;
    const route = routes.find(r => r.id === routeId);
    if (!route) return;
    const stops = routeStores.filter(s => s.route_id === routeId && (!storeId || s.store_id === storeId));
    setScheduleError('');
    setSchedule({ routeId, ids: stops.map(s => s.store_id), adding: false,
      date: firstRouteVisit(route.visit_day ?? '', stops.length === 1 ? stops[0].visit_cycle_start_date : route.first_visit_date) });
  }
  async function confirmSchedule(date: string, ids: string[]) {
    if (!schedule || scheduleLock.current || !canManageCalendar) return;
    const identity = getSyncIdentity(); scheduleLock.current = true; setScheduleBusy(true); setScheduleError('');
    try {
      if (!navigator.onLine) throw new Error('Necesitas conexion para confirmar la programacion.');
      const { error } = schedule.adding ? await supabase.rpc('schedule_route_store', { p_route_id: schedule.routeId,
        p_store_id: ids[0], p_first_date: date, p_existing: false, p_expected_date: null })
        : await supabase.rpc('schedule_route_visits', { p_route_id: schedule.routeId, p_first_date: date,
          p_stores: ids.map(id => ({ store_id: id, expected_date: routeStores.find(s => s.route_id === schedule.routeId && s.store_id === id)?.visit_cycle_start_date ?? null })) });
      assertSyncIdentity(identity);
      if (error) {
        const message = await routeScheduleErrorMessage(error, schedule.routeId, date, ids.map(id => ({
          id, name: stores.find(store => store.id === id)?.name ?? 'Tienda sin nombre',
          currentDate: routeStores.find(stop => stop.route_id === schedule.routeId && stop.store_id === id)?.visit_cycle_start_date,
        })));
        assertSyncIdentity(identity);
        throw new Error(message);
      }
      setSelectedStoresByRoute(current => ({ ...current, [schedule.routeId]: '' }));
      setSchedule(null); setMessage('Programacion confirmada. No se modifico historial de visitas, ventas ni inventario.');
      await loadRouteStores();
    } catch (error) { setScheduleError(error instanceof Error ? error.message : 'No se confirmo la programacion.'); }
    finally { scheduleLock.current = false; setScheduleBusy(false); }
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

  async function applyRouteExchange(exchange: RouteExchangeSuggestion) {
    if (!canManageCalendar) { setMessage('Solo administradores y supervisores pueden programar tiendas.'); return; }
    if (!exchange.canApply || !exchange.fullRoute || !exchange.targetRoute || !exchange.candidateStore || !exchange.candidateRouteStoreId) {
      setMessage('El intercambio no es suficientemente seguro para aplicarse automaticamente.');
      return;
    }

    const newStore = stores.find((store) => store.id === exchange.newStore.id);
    const candidateRouteStore = routeStores.find((routeStore) => routeStore.id === exchange.candidateRouteStoreId);
    const fullRoute = routes.find((route) => route.id === exchange.fullRoute?.id);
    const targetRoute = routes.find((route) => route.id === exchange.targetRoute?.id);

    if (!newStore || !candidateRouteStore || !fullRoute || !targetRoute) {
      setMessage('No fue posible validar la informacion actual del intercambio.');
      return;
    }

    if (!fullRoute.owner_operator_id || !targetRoute.owner_operator_id || !newStore.owner_operator_id || fullRoute.owner_operator_id !== targetRoute.owner_operator_id || fullRoute.owner_operator_id !== newStore.owner_operator_id) {
      setMessage('El intercambio no cumple el aislamiento por operador.');
      return;
    }

    if (routeStores.some((routeStore) => routeStore.store_id === newStore.id)) {
      setMessage('La tienda sugerida ya esta asignada a una ruta activa.');
      return;
    }

    if (candidateRouteStore.route_id !== fullRoute.id) {
      setMessage('La tienda candidata ya no pertenece a la ruta recomendada.');
      return;
    }

    if (getRouteCapacity(targetRoute, routeStores).isFull) {
      setMessage('La ruta alternativa ya no tiene capacidad disponible.');
      return;
    }

    const newStoreDate = firstRouteVisit(fullRoute.visit_day ?? '', fullRoute.first_visit_date);
    const candidateDate = firstRouteVisit(targetRoute.visit_day ?? '', targetRoute.first_visit_date);
    const confirmed = window.confirm(`${exchange.explanation}\nPrimera visita de ${newStore.name}: ${routeDateLabel(newStoreDate)}.\nPrimera visita de ${exchange.candidateStore.name}: ${routeDateLabel(candidateDate)}.\nNo se modifica historial de visitas, ventas ni cierres. Confirmar intercambio y fechas?`);
    if (!confirmed) return;

    const targetAssignedStores = routeStores.filter((routeStore) => routeStore.route_id === targetRoute.id);
    const targetNextSequence = targetAssignedStores.length + 1;

    const { error: moveError } = await supabase
      .from('route_stores')
      .update({
        route_id: targetRoute.id,
        visit_cycle_start_date: candidateDate,
        sequence: targetNextSequence,
        is_active: true,
      })
      .eq('id', candidateRouteStore.id);

    if (moveError) {
      setMessage(moveError.message);
      return;
    }

    const { error: insertError } = await supabase.from('route_stores').insert({
      route_id: fullRoute.id,
      visit_cycle_start_date: newStoreDate,
      store_id: newStore.id,
      sequence: exchange.candidateSequence ?? routeStores.filter((routeStore) => routeStore.route_id === fullRoute.id).length,
      is_active: true,
    });

    if (insertError) {
      setMessage(insertError.message);
      await loadRouteStores();
      return;
    }

    setMessage('Intercambio aplicado correctamente. No se modifico historial operativo pasado.');
    await loadRouteStores();
  }

  async function prepareTodayOperation(route: Route) {
    if (!route.default_seller_id) {
      setMessage('Configura un vendedor fijo antes de preparar la operacion de hoy.');
      return;
    }

    if (!route.owner_operator_id || !ownerScope.includes(route.owner_operator_id)) {
      setMessage('La ruta no pertenece al operador activo.');
      return;
    }

    const assignedStores = routeStoresByRoute[route.id] ?? [];
    const operationalStores = getOperationalRouteStoresForDate(assignedStores);

    if (operationalStores.length === 0) {
      setMessage('Esta ruta no tiene tiendas activas que toquen esta semana.');
      return;
    }

    try {
      await assignSellerToRoute(route.id, route.default_seller_id, getTodayDateKey());
      setMessage(`Operacion de hoy preparada para ${operationalStores.length} tienda${operationalStores.length === 1 ? '' : 's'}. El vendedor ya puede entrar a su ruta.`);
      await loadPageData();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No fue posible preparar la operacion de hoy.');
    }
  }

  function togglePreparationStore(storeId: string) {
    setSelectedPreparationStoreIds((current) => (
      current.includes(storeId) ? current.filter((id) => id !== storeId) : [...current, storeId]
    ));
  }

  function selectVisiblePreparationStores(storeIds: string[]) {
    setSelectedPreparationStoreIds((current) => [...new Set([...current, ...storeIds])]);
  }

  function clearPreparationSelection() {
    setSelectedPreparationStoreIds([]);
  }

  async function prepareSelectedStores() {
    const selectedIds = selectedPreparationStoreIds.filter((storeId) => stores.some((store) => store.id === storeId));
    if (selectedIds.length === 0) {
      setMessage('Selecciona al menos una tienda para preparar.');
      return;
    }

    const owner = getRequiredRouteOwnerId(ownerInput);
    if (!owner.ownerId) {
      setMessage(owner.error ?? 'No se encontro un operador activo para preparar tiendas.');
      return;
    }

    const { data, error } = await supabase
      .from('stores')
      .update({
        visit_day: bulkVisitDay,
        visit_frequency: bulkVisitFrequency,
      })
      .in('id', selectedIds)
      .eq('owner_operator_id', owner.ownerId)
      .select('id');

    if (error) {
      setMessage(error.message);
      return;
    }

    const updatedCount = data?.length ?? 0;
    setMessage(`${updatedCount} tienda${updatedCount === 1 ? '' : 's'} preparada${updatedCount === 1 ? '' : 's'} para rutas. No fueron asignadas automaticamente.`);
    setSelectedPreparationStoreIds([]);
    await loadPageData();
  }

  const routeStoresByRoute = useMemo(() => {
    return routeStores.reduce<Record<string, RouteStore[]>>((groups, routeStore) => {
      const current = groups[routeStore.route_id] ?? [];
      groups[routeStore.route_id] = [...current, routeStore].sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
      return groups;
    }, {});
  }, [routeStores]);

  const visibleRoutes = useMemo(() => {
    return routes.filter((route) => {
      const routeDay = normalizeVisitDay(route.visit_day);
      return routeDay === selectedDay || routeDay === null;
    });
  }, [routes, selectedDay]);

  const storePreparationCounts = useMemo(() => {
    return stores.reduce(
      (counts, store) => {
        if (!hasVisitDay(store)) counts.missingDay += 1;
        if (!hasVisitFrequency(store)) counts.missingFrequency += 1;
        if (!hasStoreGps(store)) counts.missingGps += 1;
        if (isStoreReadyForRouteSuggestion(store)) counts.ready += 1;
        return counts;
      },
      { missingDay: 0, missingFrequency: 0, missingGps: 0, ready: 0 },
    );
  }, [stores]);

  const preparationStores = useMemo(() => {
    return stores.filter((store) => {
      if (storePreparationFilter === 'missing_day') return !hasVisitDay(store);
      if (storePreparationFilter === 'missing_frequency') return !hasVisitFrequency(store);
      if (storePreparationFilter === 'missing_gps') return !hasStoreGps(store);
      if (storePreparationFilter === 'ready') return isStoreReadyForRouteSuggestion(store);
      return !isStoreReadyForRouteSuggestion(store);
    });
  }, [stores, storePreparationFilter]);

  useEffect(() => {
    setPreparationPage(1);
  }, [storePreparationFilter, selectedDay]);

  const preparationTotalPages = Math.max(1, Math.ceil(preparationStores.length / PREPARATION_PAGE_SIZE));
  const currentPreparationPage = Math.min(preparationPage, preparationTotalPages);
  const pagedPreparationStores = useMemo(() => {
    const start = (currentPreparationPage - 1) * PREPARATION_PAGE_SIZE;
    return preparationStores.slice(start, start + PREPARATION_PAGE_SIZE);
  }, [currentPreparationPage, preparationStores]);

  const pendingOptimizationRows = useMemo(() => {
    const activeRouteIds = new Set(routes.map((route) => route.id));
    const assignedStoreIds = new Set(
      routeStores
        .filter((routeStore) => activeRouteIds.has(routeStore.route_id))
        .map((routeStore) => routeStore.store_id),
    );

    return stores
      .filter((store) => !assignedStoreIds.has(store.id))
      .filter((store) => normalizeVisitDay(store.visit_day) === selectedDay)
      .filter((store) => (store.operative_status ?? 'activa') === 'activa')
      .map((store) => {
        const recommendation = getRouteOptimizationRecommendation({ store, routes, routeStores, stores, selectedDay });
        return {
          recommendation,
          exchange: getRouteExchangeSuggestion({ recommendation, routes, routeStores, stores, selectedDay }),
        };
      })
      .filter(({ recommendation, exchange }) => recommendation.status === 'pending_no_capacity' || recommendation.status === 'manual_review' || exchange.reasonCode === 'candidate_found');
  }, [routes, routeStores, selectedDay, stores]);

  return (
    <div className="page routes-page">
      <p className="section-kicker">MODULO</p>
      <h2>Rutas</h2>
      {canManageCalendar && <PermanentRoutes operator={currentOperator} archived={archived} key={ownerScopeKey} routes={routes} stops={routeStores} reload={loadPageData} />}
      {canManageCalendar && <Link to="/rutas/combinar" className="route-button route-button-primary" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, margin: '12px 0' }}><CalendarDays size={17}/> Combinar por un día</Link>}

      <section style={cardStyle}>
        <h3 style={{ marginTop: 0 }}>Rutas fijas inteligentes</h3>
        <p style={{ marginTop: 0, color: '#64748b' }}>Selecciona el dia base para revisar capacidad, vendedor fijo y tiendas sugeridas.</p>
        <select value={selectedDay} onChange={(event) => {
          const day = normalizeVisitDay(event.target.value) ?? 'Lunes';
          setSelectedDay(day);
          setRouteVisitDay(day);
        }} style={inputStyle}>
          {ROUTE_VISIT_DAYS.map((day) => <option key={day} value={day}>{day}</option>)}
        </select>
      </section>

      <section style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', alignItems: 'flex-start', flexWrap: 'wrap' }}>
          <div>
            <h3 style={{ marginTop: 0, marginBottom: '6px' }}>Preparar tiendas para rutas</h3>
            <p style={{ margin: 0, color: '#64748b' }}>Asigna dia y frecuencia a varias tiendas propias. Esto solo alimenta sugerencias; no asigna tiendas a rutas.</p>
          </div>
          <div style={{ display: 'grid', gap: '8px', justifyItems: 'end' }}>
            <strong style={{ color: '#0f172a' }}>{selectedPreparationStoreIds.length} seleccionada{selectedPreparationStoreIds.length === 1 ? '' : 's'}</strong>
            <button type="button" onClick={() => setIsPreparationOpen((current) => !current)} style={{ ...primaryButtonStyle, marginTop: 0 }}>
              {isPreparationOpen ? 'Ocultar preparacion' : 'Mostrar preparacion'}
            </button>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 150px), 1fr))', gap: '10px', marginTop: '14px' }}>
          <SmallMetric label="Sin dia" value={String(storePreparationCounts.missingDay)} />
          <SmallMetric label="Sin frecuencia" value={String(storePreparationCounts.missingFrequency)} />
          <SmallMetric label="Listas" value={String(storePreparationCounts.ready)} />
          <SmallMetric label="Sin GPS" value={String(storePreparationCounts.missingGps)} />
        </div>

        {isPreparationOpen && (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '14px' }}>
              {[
                ['incomplete', 'Incompletas'],
                ['missing_day', 'Sin dia'],
                ['missing_frequency', 'Sin frecuencia'],
                ['missing_gps', 'Sin GPS'],
                ['ready', 'Listas'],
              ].map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setStorePreparationFilter(value as StorePreparationFilter)}
                  style={{
                    ...secondaryButtonStyle,
                    background: storePreparationFilter === value ? '#eff6ff' : '#fff',
                    borderColor: storePreparationFilter === value ? '#2563eb' : '#cbd5e1',
                    color: storePreparationFilter === value ? '#1d4ed8' : '#334155',
                  }}
                >
                  {label}
                </button>
              ))}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: '10px', marginTop: '14px' }}>
              <select value={bulkVisitDay} onChange={(event) => setBulkVisitDay(normalizeVisitDay(event.target.value) ?? 'Lunes')} style={inputStyle}>
                {ROUTE_VISIT_DAYS.map((day) => <option key={day} value={day}>{day}</option>)}
              </select>
              <select value={bulkVisitFrequency} onChange={(event) => setBulkVisitFrequency(event.target.value as (typeof VISIT_FREQUENCIES)[number])} style={inputStyle}>
                {VISIT_FREQUENCIES.map((frequency) => <option key={frequency} value={frequency}>{frequency}</option>)}
              </select>
              <button type="button" onClick={() => void prepareSelectedStores()} style={{ ...primaryButtonStyle, marginTop: 0 }}>
                Preparar seleccionadas
              </button>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '4px' }}>
              <button type="button" onClick={() => selectVisiblePreparationStores(pagedPreparationStores.map((store) => store.id))} style={secondaryButtonStyle}>
                Seleccionar visibles
              </button>
              <button type="button" onClick={clearPreparationSelection} style={secondaryButtonStyle}>
                Limpiar seleccion
              </button>
            </div>

            {preparationStores.length > PREPARATION_PAGE_SIZE && (
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '10px', marginTop: '12px' }}>
                <p style={{ margin: 0, color: '#64748b' }}>
                  Pagina {currentPreparationPage} de {preparationTotalPages} · mostrando {pagedPreparationStores.length} de {preparationStores.length} tiendas
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                  <button type="button" onClick={() => setPreparationPage((page) => Math.max(1, page - 1))} disabled={currentPreparationPage <= 1} style={currentPreparationPage <= 1 ? disabledButtonStyle : secondaryButtonStyle}>
                    Anterior
                  </button>
                  {Array.from({ length: preparationTotalPages }, (_, index) => index + 1).map((page) => (
                    <button
                      key={page}
                      type="button"
                      onClick={() => setPreparationPage(page)}
                      style={{
                        ...(page === currentPreparationPage ? primaryButtonStyle : secondaryButtonStyle),
                        marginTop: 0,
                        minWidth: '42px',
                        justifyContent: 'center',
                      }}
                    >
                      {page}
                    </button>
                  ))}
                  <button type="button" onClick={() => setPreparationPage((page) => Math.min(preparationTotalPages, page + 1))} disabled={currentPreparationPage >= preparationTotalPages} style={currentPreparationPage >= preparationTotalPages ? disabledButtonStyle : secondaryButtonStyle}>
                    Siguiente
                  </button>
                </div>
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '10px', marginTop: '14px' }}>
              {pagedPreparationStores.map((store) => (
                <label key={store.id} style={{ display: 'grid', gridTemplateColumns: 'auto minmax(0,1fr)', gap: '10px', alignItems: 'start', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '10px', background: '#f8fafc' }}>
                  <input
                    type="checkbox"
                    checked={selectedPreparationStoreIds.includes(store.id)}
                    onChange={() => togglePreparationStore(store.id)}
                    style={{ marginTop: '4px' }}
                  />
                  <span style={{ minWidth: 0 }}>
                    <strong style={{ display: 'block', color: '#0f172a', overflowWrap: 'break-word' }}>{store.name}</strong>
                    <span style={{ display: 'block', color: '#64748b', fontSize: '12px' }}>
                      {store.code ?? 'Sin codigo'} · {store.visit_day || 'Sin dia'} · {store.visit_frequency || 'Sin frecuencia'} · {hasStoreGps(store) ? 'Con GPS' : 'Sin GPS'}
                    </span>
                  </span>
                </label>
              ))}
              {preparationStores.length === 0 && <p style={{ margin: 0, color: '#64748b' }}>No hay tiendas en este filtro.</p>}
            </div>
            {preparationStores.length > PREPARATION_PAGE_SIZE && (
              <p style={{ marginBottom: 0, color: '#64748b' }}>
                Hay {preparationStores.length} tiendas en este filtro. Cambia de pagina para revisar todas sin saturar la pantalla.
              </p>
            )}
          </>
        )}
      </section>

      {pendingOptimizationRows.length > 0 && (
        <section style={cardStyle}>
          <details>
            <summary style={{ cursor: 'pointer', fontWeight: 800 }}>Pendientes de asignar ({pendingOptimizationRows.length})</summary>
            <p style={{ color: '#64748b' }}>Tiendas del dia que requieren revision manual por falta de GPS, falta de rutas o capacidad insuficiente.</p>
            <div style={{ display: 'grid', gap: '10px' }}>
              {pendingOptimizationRows.map(({ recommendation, exchange }) => (
                <OptimizationRow
                  key={recommendation.store.id}
                  recommendation={recommendation}
                  exchange={exchange}
                  onAddStore={addStoreToRoute}
                  onApplyExchange={applyRouteExchange}
                />
              ))}
            </div>
          </details>
        </section>
      )}

      {message && (
        <section style={{ ...cardStyle, borderColor: '#cbd5e1' }}>
          <p style={{ margin: 0 }}>{message}</p>
        </section>
      )}

      {removalRoute ? <RouteRemovalDialog key={removalRoute.id} route={removalRoute} onCancel={() => setRemovalRoute(null)}
        onRemoved={archived => {
          setRemovalRoute(null);
          setMessage(archived ? 'Ruta archivada. El historial se conserva.' : 'Ruta eliminada correctamente.');
          void loadPageData().catch(error => setMessage(`La operacion fue confirmada, pero no se pudieron recargar las rutas: ${String(error)}`));
        }} /> : null}

      {schedule && <RouteVisitScheduleDialog key={`${schedule.routeId}:${schedule.ids.join(',')}:${schedule.adding}`}
        title={schedule.adding ? 'Agregar tienda a la ruta' : 'Programar visitas'}
        day={routes.find(r => r.id === schedule.routeId)?.visit_day ?? ''} initialDate={schedule.date}
        stores={schedule.ids.map(id => { const store = stores.find(s => s.id === id); return { id, name: store?.name ?? 'Tienda', frequency: store?.visit_frequency }; })}
        busy={scheduleBusy} error={scheduleError} onCancel={() => { if (!scheduleBusy) setSchedule(null); }}
        onConfirm={(date, ids) => void confirmSchedule(date, ids)} />}

      {canManageCalendar && <button type="button" onClick={() => setShowForm((current) => !current)} style={primaryButtonStyle}>
        Generar ruta
      </button>}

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
          <select value={routeVisitDay} onChange={(event) => { setRouteVisitDay(normalizeVisitDay(event.target.value) ?? 'Lunes'); setFirstVisitDate(''); }} style={inputStyle}>
            {ROUTE_VISIT_DAYS.map((day) => <option key={day} value={day}>{day}</option>)}
          </select>
          <VisitDatePicker label="Primera salida" day={routeVisitDay} value={firstVisitDate || firstRouteVisit(routeVisitDay)} onChange={setFirstVisitDate} />
          <input
            placeholder="Capacidad maxima de tiendas"
            value={routeMaxStores}
            onChange={(event) => setRouteMaxStores(event.target.value)}
            style={inputStyle}
            inputMode="numeric"
          />
          <select value={routeDefaultSellerId} onChange={(event) => setRouteDefaultSellerId(event.target.value)} style={inputStyle}>
            <option value="">Sin vendedor fijo</option>
            {sellers.map((seller) => <option key={seller.user_id} value={seller.user_id}>{seller.full_name}</option>)}
          </select>
          <button type="submit" style={primaryButtonStyle}>
            Guardar ruta
          </button>
        </form>
      )}

      <div style={{ marginTop: '20px' }}>
        {loading && <p>Cargando rutas...</p>}

        {!loading &&
          visibleRoutes.map((route) => (
            <RouteCard
              key={route.id}
              viewerId={user?.id ?? ''}
              route={route}
              assignedStores={routeStoresByRoute[route.id] ?? []}
              availableStores={stores.filter(
                (store) =>
                  !routeStores.some((routeStore) => routeStore.route_id === route.id && routeStore.store_id === store.id),
              )}
              allStores={stores}
              isEditing={editingRouteId === route.id}
              editCode={editRouteCode}
              editName={editRouteName}
              selectedStoreId={selectedStoresByRoute[route.id] ?? ''}
              sellers={sellers}
              routes={routes}
              routeStores={routeStores}
              selectedDay={selectedDay}
              editVisitDay={editRouteVisitDay}
              editMaxStores={editRouteMaxStores}
              editDefaultSellerId={editRouteDefaultSellerId}
              onStartEdit={startEditRoute}
              onCancelEdit={cancelEditRoute}
              onEditCodeChange={setEditRouteCode}
              onEditNameChange={setEditRouteName}
              onEditVisitDayChange={setEditRouteVisitDay}
              onEditMaxStoresChange={setEditRouteMaxStores}
              onEditDefaultSellerChange={setEditRouteDefaultSellerId}
              onSaveEdit={updateRoute}
              onDeleteRoute={deleteRoute}
              onPrepareToday={prepareTodayOperation}
              onSelectStore={selectStore}
              onAddStore={addStoreToRoute}
              onRemoveStore={removeStoreFromRoute}
              onApplyExchange={applyRouteExchange}
              canManageCalendar={canManageCalendar}
              onSchedule={openSchedule}
            />
          ))}
        {!loading && visibleRoutes.length === 0 && <p>No hay rutas configuradas para {selectedDay}.</p>}
      </div>
    </div>
  );
}

export function RouteCard({
  viewerId='',
  route,
  assignedStores,
  availableStores,
  allStores,
  isEditing,
  editCode,
  editName,
  selectedStoreId,
  sellers,
  routes,
  routeStores,
  selectedDay,
  editVisitDay,
  editMaxStores,
  editDefaultSellerId,
  onStartEdit,
  onCancelEdit,
  onEditCodeChange,
  onEditNameChange,
  onEditVisitDayChange,
  onEditMaxStoresChange,
  onEditDefaultSellerChange,
  onSaveEdit,
  onDeleteRoute,
  onPrepareToday,
  onSelectStore,
  onAddStore,
  onRemoveStore,
  onApplyExchange,
  canManageCalendar = false,
  onSchedule,
}: RouteCardProps) {
  const capacity = getRouteCapacity(route, routeStores);
  const defaultSellerName = route.default_seller_id
    ? sellers.find((seller) => seller.user_id === route.default_seller_id)?.full_name ?? 'Responsable asignado (nombre no disponible)'
    : 'Sin vendedor fijo';
  const suggestions = getRouteSuggestions({ route, routes, routeStores, stores: allStores, selectedDay }).filter((suggestion) =>
    availableStores.some((store) => store.id === suggestion.store.id),
  );
  const optimizedSuggestions = suggestions.map((suggestion) => {
    const recommendation = getRouteOptimizationRecommendation({ store: suggestion.store, routes, routeStores, stores: allStores, selectedDay });
    return {
      recommendation,
      exchange: getRouteExchangeSuggestion({ recommendation, routes, routeStores, stores: allStores, selectedDay }),
    };
  });
  const fixedMapStops = routeMapStops(assignedStores, allStores).map(stop=>({...stop,
    dueToday:isRouteStoreDueForWeek(assignedStores.find(row=>row.id===stop.id)!)}));
  const dailyPlan=useDailyRoutePlan(route.id,route.default_seller_id??'',route.owner_operator_id??'',viewerId,fixedMapStops);
  const presentation = routeWeekPresentation(dailyPlan.stops);
  const assignedDueStores = presentation.due.map(stop => assignedStores.find(row => row.id === stop.id)!);
  const assignedNotDueStores = presentation.other.map(stop => assignedStores.find(row => row.id === stop.id)!);
  const mapStops = presentation.due;
  const mapRoad = dailyPlan.road && JSON.stringify(dailyPlan.road.storeIds) === JSON.stringify(mapStops.map(stop => stop.storeId ?? stop.id)) ? dailyPlan.road : null;
  const withoutGps = mapStops.filter(stop => !stop.position);
  const alternativeRoute = capacity.isFull
    ? getAlternativeRouteWithCapacity({ currentRouteId: route.id, routes, routeStores, selectedDay })
    : null;

  return (
    <article className="route-workspace">
      {isEditing ? (
        <div className="route-edit">
          <h3>Editar ruta</h3>
          <div className="route-edit-fields">
          <label>Codigo<input value={editCode} onChange={(event) => onEditCodeChange(event.target.value)} /></label>
          <label>Nombre<input value={editName} onChange={(event) => onEditNameChange(event.target.value)} /></label>
          <label>Dia base<select value={editVisitDay} onChange={(event) => onEditVisitDayChange(event.target.value)}>
            {ROUTE_VISIT_DAYS.map((day) => <option key={day} value={day}>{day}</option>)}
          </select></label>
          <label>Capacidad maxima
          <input
            value={editMaxStores}
            onChange={(event) => onEditMaxStoresChange(event.target.value)}
            inputMode="numeric"
          /></label>
          <label>Vendedor fijo<select value={editDefaultSellerId} onChange={(event) => onEditDefaultSellerChange(event.target.value)}>
            <option value="">Sin vendedor fijo</option>
            {editDefaultSellerId && !sellers.some(seller => seller.user_id === editDefaultSellerId) && <option value={editDefaultSellerId}>Responsable actual (nombre no disponible)</option>}
            {sellers.map((seller) => <option key={seller.user_id} value={seller.user_id}>{seller.full_name}</option>)}
          </select></label>
          </div>
          <div className="route-actions">
          <button type="button" onClick={() => void onSaveEdit()} className="route-button route-button-primary">
            <Save size={16} /> Guardar cambios
          </button>
          <button type="button" onClick={onCancelEdit} className="route-button">
            <X size={16} /> Cancelar
          </button>
          </div>
        </div>
      ) : (
        <header className="route-workspace-header">
          <div className="route-heading"><span className="route-heading-icon"><RouteIcon size={23} /></span><div><div className="route-code">{route.code}</div><h3>{route.name}</h3></div><span className="route-status"><Check size={13} /> Activa</span></div>
          <div className="route-actions">
            <button type="button" onClick={() => void onPrepareToday(route)} className="route-button route-button-primary"><ArrowRight size={16} /> Preparar operacion de hoy</button>
            <details className="route-action-menu"><summary className="route-icon" title="Acciones de ruta" aria-label={`Acciones de ${route.name}`}><MoreHorizontal size={21} /></summary>
              <div className="route-menu-items">
                <button type="button" onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); onStartEdit(route); }}><Pencil size={16} /> Editar ruta</button>
                <button type="button" className="route-menu-danger" onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); void onDeleteRoute(route); }}><Trash2 size={16} /> Eliminar ruta</button>
              </div>
            </details>
          </div>
          <div className="route-metadata"><span><CalendarDays size={15} />{normalizeVisitDay(route.visit_day) ?? 'Sin dia configurado'}</span><span><UserRound size={15} />{defaultSellerName}</span><span><StoreIcon size={15} />{capacity.used} / {capacity.max ?? 'Sin limite'} tiendas{capacity.remaining !== null && <small>{capacity.remaining} disponibles</small>}</span></div>
          {capacity.isFull && (
            <p className="route-capacity-warning">
              Ruta llena. {alternativeRoute ? `Sugerencia: usar ${alternativeRoute.name}.` : 'No hay otra ruta del dia con espacio; deja tiendas pendientes o crea una nueva ruta.'}
            </p>
          )}
        </header>
      )}

      <div className="route-overview">
        <div className="route-stops-panel">
          <div className="route-section-heading"><h4><StoreIcon size={17} /> Tiendas de la ruta</h4>{canManageCalendar && assignedStores.length > 0 ? <button type="button" className="route-button" onClick={() => onSchedule?.(route.id)}><CalendarDays size={16} />Programar visitas</button> : <span>{assignedStores.length} paradas</span>}</div>
          <div className="route-stat-strip">
            <SmallMetric label="Asignadas" value={String(assignedStores.length)} />
            <SmallMetric label="Esta semana" value={String(assignedDueStores.length)} />
            <SmallMetric label="Otra semana" value={String(assignedNotDueStores.length)} />
            <SmallMetric label="Sin GPS" value={String(withoutGps.length)} />
          </div>
          {!assignedStores.length && <p className="route-empty">Sin tiendas asignadas.</p>}
          <RouteStoreList title="Tocan esta semana" stores={assignedDueStores} onRemoveStore={onRemoveStore} onScheduleStore={canManageCalendar ? id => onSchedule?.(route.id, id) : undefined} />
          <RouteStoreList title="No tocan esta semana" stores={assignedNotDueStores} numbered={false} onRemoveStore={onRemoveStore} onScheduleStore={canManageCalendar ? id => onSchedule?.(route.id, id) : undefined} />
        </div>
        <div className="route-map-panel">
          <div className="route-section-heading"><h4><MapPin size={17} /> {dailyPlan.preview?'Propuesta para hoy':dailyPlan.active?'Recorrido de hoy':'Recorrido planeado'}</h4>{(dailyPlan.active||dailyPlan.preview)&&<span>{dailyPlan.date}</span>}</div>
          <div className="route-daily-actions">
            {!dailyPlan.preview && <button type="button" className="route-button" disabled={dailyPlan.disabled||Boolean(dailyPlan.busy)} onClick={()=>void dailyPlan.propose()}><LocateFixed size={15}/>{dailyPlan.busy==='locating'?'Calculando por calles...':'Ordenar desde mi ubicacion'}</button>}
            {(dailyPlan.preview||dailyPlan.busy==='locating') && <><button type="button" className="route-button route-button-primary" disabled={!dailyPlan.preview||Boolean(dailyPlan.busy)} onClick={()=>void dailyPlan.confirm()}><Check size={15}/>{dailyPlan.busy==='saving'?'Confirmando...':'Confirmar orden de hoy'}</button><button type="button" className="route-icon" title="Descartar propuesta" aria-label="Descartar propuesta" disabled={dailyPlan.busy==='saving'} onClick={dailyPlan.cancel}><X size={16}/></button></>}
            {dailyPlan.active&&!dailyPlan.preview&&<button type="button" className="route-icon" title="Restablecer orden fijo para hoy" aria-label="Restablecer orden fijo para hoy" disabled={Boolean(dailyPlan.busy)} onClick={()=>{if(window.confirm('Restablecer el orden fijo para hoy y compartirlo con el vendedor?'))void dailyPlan.confirm(true);}}><RotateCcw size={16}/></button>}
          </div>
          {dailyPlan.message&&<p className="route-daily-message" role="status">{dailyPlan.message}</p>}
          {dailyPlan.preview&&<p className="route-daily-caption">Propuesta por calles sin confirmar · {mapStops.filter(stop=>!stop.position).length} paradas sin GPS</p>}
          <Suspense fallback={<div className="route-map-empty" role="status">Cargando mapa...</div>}><RoutePreviewMap stops={mapStops} origin={dailyPlan.origin} roadMode roadRoute={mapRoad} /></Suspense>
        </div>
      </div>

      <div className="route-add-store">
        <label htmlFor={`route-store-${route.id}`}>Agregar tienda</label>
        <select id={`route-store-${route.id}`} value={selectedStoreId} onChange={(event) => onSelectStore(route.id, event.target.value)} disabled={capacity.isFull}>
          <option value="">{capacity.isFull ? 'Ruta llena' : 'Selecciona una tienda sugerida'}</option>
          {suggestions.map((suggestion) => (
            <option key={suggestion.store.id} value={suggestion.store.id} disabled={capacity.isFull}>
              {suggestion.store.code ?? 'Sin codigo'} - {suggestion.store.name} - {suggestion.dueThisWeek ? 'toca esta semana' : 'fuera de semana'} - {formatDistance(suggestion.distanceMeters)}
            </option>
          ))}
        </select>
        <button type="button" onClick={() => void onAddStore(route.id)} className="route-button" disabled={capacity.isFull || !selectedStoreId}>
          <Plus size={16} /> Agregar
        </button>
      </div>

      {suggestions.length > 0 && (
        <details open={suggestions.length <= 5} className="route-suggestions">
          <summary><span>Sugeridas para este dia <span className="route-count">{suggestions.length}</span></span><ChevronDown size={16} /></summary>
          <div style={{ display: 'grid', gap: '8px', marginTop: '10px' }}>
            {optimizedSuggestions.map(({ recommendation, exchange }) => (
              <OptimizationRow
                key={recommendation.store.id}
                recommendation={recommendation}
                exchange={exchange}
                dueThisWeek={isStoreDueForWeek(recommendation.store)}
                onAddStore={onAddStore}
                onApplyExchange={onApplyExchange}
              />
            ))}
          </div>
        </details>
      )}

    </article>
  );
}

function OptimizationRow({
  recommendation,
  exchange,
  dueThisWeek,
  onAddStore,
  onApplyExchange,
}: {
  recommendation: RouteOptimizationRecommendation;
  exchange: RouteExchangeSuggestion;
  dueThisWeek?: boolean;
  onAddStore: (routeId: string, storeId?: string) => Promise<void>;
  onApplyExchange: (exchange: RouteExchangeSuggestion) => Promise<void>;
}) {
  const targetRoute = recommendation.status === 'recommended_full'
    ? recommendation.alternativeRoute
    : recommendation.recommendedRoute;
  const targetDistance = recommendation.status === 'recommended_full'
    ? recommendation.alternativeDistanceMeters
    : recommendation.recommendedDistanceMeters;
  const canAdd = Boolean(targetRoute) && recommendation.status !== 'pending_no_capacity';
  const routeLabel = recommendation.recommendedRoute
    ? `${recommendation.recommendedRoute.name}${recommendation.recommendedDistanceMeters !== null ? ` (${formatDistance(recommendation.recommendedDistanceMeters)})` : ''}`
    : 'Sin ruta recomendada';
  const statusColor = recommendation.status === 'recommended_available'
    ? '#166534'
    : recommendation.status === 'recommended_full'
      ? '#92400e'
      : '#b45309';

  return (
    <div className="route-optimization-row">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
        <div style={{ minWidth: 0 }}>
          <strong style={{ display: 'block', overflowWrap: 'break-word' }}>{recommendation.store.name}</strong>
          <span style={{ display: 'block', color: '#64748b', fontSize: '12px' }}>
            {recommendation.store.code ?? 'Sin codigo'} · Ruta recomendada: {routeLabel}
          </span>
          <span style={{ display: 'block', color: statusColor, fontSize: '12px', fontWeight: 800 }}>
            {recommendation.explanation}
          </span>
          {dueThisWeek !== undefined && (
            <span style={{ display: 'block', color: dueThisWeek ? '#166534' : '#92400e', fontSize: '12px', fontWeight: 700 }}>
              {dueThisWeek ? 'Toca esta semana' : 'No toca esta semana'}
            </span>
          )}
          {exchange.reasonCode !== 'not_needed' && (
            <span style={{ display: 'block', color: exchange.canApply ? '#1d4ed8' : '#92400e', fontSize: '12px', fontWeight: 800, marginTop: '4px' }}>
              {exchange.explanation}
            </span>
          )}
          {exchange.candidateStore && exchange.targetRoute && (
            <span style={{ display: 'block', color: '#64748b', fontSize: '12px' }}>
              Intercambio: mover {exchange.candidateStore.name} a {exchange.targetRoute.name} ({formatDistance(exchange.candidateDistanceToTargetRoute)}).
            </span>
          )}
        </div>
        <div style={{ display: 'grid', gap: '6px', justifyItems: 'end' }}>
          <span style={{ color: '#64748b', fontSize: '12px' }}>{formatDistance(targetDistance)}</span>
          {canAdd && targetRoute && (
            <button type="button" onClick={() => void onAddStore(targetRoute.id, recommendation.store.id)} className="route-button">
              <Plus size={15} /> Agregar a {targetRoute.name}
            </button>
          )}
          {exchange.canApply && (
            <button type="button" onClick={() => void onApplyExchange(exchange)} className="route-button">
              <ArrowRight size={15} /> Aplicar intercambio
            </button>
          )}
          {!canAdd && <span style={{ color: '#b45309', fontSize: '12px', fontWeight: 800 }}>Pendiente de asignacion</span>}
        </div>
      </div>
    </div>
  );
}

function RouteStoreList({
  title,
  stores,
  numbered = true,
  onRemoveStore,
  onScheduleStore,
}: {
  title: string;
  stores: RouteStore[];
  numbered?: boolean;
  onRemoveStore: (routeStore: RouteStore) => Promise<void>;
  onScheduleStore?: (storeId: string) => void;
}) {
  if (stores.length === 0) return null;

  return (
    <div className="route-store-group">
      <h5>{title}<span>{stores.length}</span></h5>
      <div>
        {stores.map((routeStore, index) => (
          <div
            key={routeStore.id}
            className="route-store-row"
          >
            <span className="route-sequence" aria-hidden={numbered ? undefined : true} style={numbered ? undefined : { visibility: 'hidden' }}>{numbered ? index + 1 : null}</span>
            <div><strong>{routeStore.stores?.name ?? 'Tienda sin nombre'}</strong><span>{routeStore.stores?.code ?? 'Sin codigo'}{routeStore.stores?.visit_frequency ? ` · ${routeStore.stores.visit_frequency}` : ''}</span>{routeStore.visit_cycle_start_date && <span>Calendario desde {routeDateLabel(routeStore.visit_cycle_start_date)}</span>}</div>
            <div className="route-row-actions">
            {onScheduleStore && <button type="button" className="route-icon" title="Programar proxima visita" aria-label={`Programar visita de ${routeStore.stores?.name ?? 'tienda'}`} onClick={() => onScheduleStore(routeStore.store_id)}><CalendarDays size={16} /></button>}
            <button
              type="button"
              onClick={() => void onRemoveStore(routeStore)}
              className="route-icon route-remove"
              title={`Quitar ${routeStore.stores?.name ?? 'tienda'} de la ruta`}
              aria-label="Eliminar tienda de la ruta"
            >
              <X size={16} />
            </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function SmallMetric({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ border: '1px solid #e2e8f0', borderRadius: '10px', padding: '10px', background: '#f8fafc' }}>
      <div style={{ color: '#64748b', fontSize: '12px', fontWeight: 700 }}>{label}</div>
      <div style={{ color: '#0f172a', fontSize: '18px', fontWeight: 800 }}>{value}</div>
    </div>
  );
}

async function validateSellerForRouteOwner(sellerId: string, ownerOperatorId: string | null) {
  if (!sellerId) return { valid: true, message: '' };
  if (!ownerOperatorId) {
    return { valid: false, message: 'La ruta no tiene operador asignado.' };
  }

  const { data, error } = await supabase
    .from('user_operator_memberships')
    .select('id')
    .eq('user_id', sellerId)
    .eq('operator_id', ownerOperatorId)
    .eq('active', true)
    .limit(1)
    .maybeSingle();

  if (error) {
    return { valid: false, message: error.message };
  }

  if (!data) return { valid: false, message: 'La persona necesita una vinculación activa con el operador de esta ruta. Revisa su configuración en Usuarios.' };

  const hasOperationalRole = await userHasRouteOperationalRole(sellerId);
  return hasOperationalRole
    ? { valid: true, message: '' }
    : { valid: false, message: 'El responsable fijo debe ser Vendedor o Prospector activo.' };
}

async function userHasRouteOperationalRole(userId: string) {
  const { data, error } = await supabase
    .from('user_roles')
    .select('roles(name)')
    .eq('user_id', userId)
    .is('deleted_at', null);

  if (error) return false;

  return (data ?? []).some((row) => {
    const role = Array.isArray(row.roles) ? row.roles[0] : row.roles;
    const name = String(role?.name ?? '');
    return name === 'Vendedor' || name === 'Prospector';
  });
}

function parseOptionalPositiveInteger(value: string) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
}

function getRouteAssignmentErrorMessage(error: unknown) {
  if (error instanceof Error && error.message) return error.message;
  if (error && typeof error === 'object' && 'message' in error) {
    return String((error as { message?: unknown }).message ?? 'Error desconocido');
  }
  return 'Error desconocido';
}

function hasVisitDay(store: Store) {
  return Boolean(normalizeVisitDay(store.visit_day));
}

function hasVisitFrequency(store: Store) {
  return Boolean(String(store.visit_frequency ?? '').trim());
}

function hasStoreGps(store: Store) {
  return (store.store_locations ?? []).some((location) => location.latitude !== null && location.longitude !== null);
}

function isStoreReadyForRouteSuggestion(store: Store) {
  return hasVisitDay(store) && hasVisitFrequency(store);
}
