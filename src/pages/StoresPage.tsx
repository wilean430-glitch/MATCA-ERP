import '@/features/admin-itinerary/admin-itinerary.css';
import { ListPagination, useListPage } from '@/components/navigation/ListPagination';
import { readRemotePages } from '@/lib/offline/readRemotePages';
import { getSyncIdentity } from '@/lib/offline/syncIdentity';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import { applyRouteOwnerScope } from '@/domain/routes/routeOwnership';
import {
  buildStoreDuplicateReview,
  CommercialMapStore,
  hasStoreDuplicateMatches,
  StoreDuplicateReview,
} from '@/domain/stores/storeDuplicateDetection';
import { applyStoreOwnerScope, getRequiredStoreOwnerId, getStoreOwnerScope } from '@/domain/stores/storeOwnership';
import { supabase } from '@/lib/supabase/client';
import { buildStoreAnalytics, isStorePurchase, type StoreAnalytics, type StoreHistoryLike, type StoreVisitLike, type StoreSoldProductLike } from '@/pages/storeAnalytics';
import { trialDay } from '@/features/prospector/prospectTrial';
import { VisitDatePicker } from '@/features/routes/VisitDatePicker';
import { routeScheduleErrorMessage } from '@/features/routes/routeScheduleError';
import { firstRouteVisit, validateRouteVisit } from '@/features/routes/visitCalendar';
import '@/pages/routes-page.css';

type Store = {
  id: string;
  code: string | null;
  name: string;
  operative_status: string | null;
  priority: number | null;
  commercial_name?: string | null;
  legal_name?: string | null;
  responsible?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
  address?: string | null;
  reference?: string | null;
  visit_day?: string | null;
  visit_frequency?: string | null;
  visit_cycle_start_date?: string | null;
  store_type?: string | null;
  channel?: string | null;
  experience?: string | null;
  observations?: string | null;
  route_id?: string | null;
  owner_operator_id: string;
  created_at?: string | null;
  updated_at?: string | null;
  store_locations?: {
    id: string;
    latitude: number | null;
    longitude: number | null;
    address: string | null;
    reference: string | null;
  }[];
};

type StoreDraft = {
  code: string;
  name: string;
  commercial_name: string;
  legal_name: string;
  responsible: string;
  phone: string;
  whatsapp: string;
  address: string;
  reference: string;
  visit_day: string;
  visit_frequency: string;
  store_type: string;
  channel: string;
  experience: string;
  observations: string;
  route_id: string;
  priority: string;
  operative_status: string;
};

type RouteOption = {
  visit_day: string | null;
  first_visit_date: string | null;
  id: string;
  name: string;
  code: string | null;
};

const emptyDraft: StoreDraft = {
  code: '',
  name: '',
  commercial_name: '',
  legal_name: '',
  responsible: '',
  phone: '',
  whatsapp: '',
  address: '',
  reference: '',
  visit_day: 'Lunes',
  visit_frequency: 'Semanal',
  store_type: 'Minorista',
  channel: 'Directo',
  experience: 'Buena',
  observations: '',
  route_id: '',
  priority: '3',
  operative_status: 'activa',
};

const classificationPalette: Record<string, { label: string; background: string; color: string }> = {
  Excelente: { label: 'Excelente', background: '#dcfce7', color: '#166534' },
  Buena: { label: 'Buena', background: '#dbeafe', color: '#1d4ed8' },
  Regular: { label: 'Regular', background: '#fef3c7', color: '#92400e' },
  Baja: { label: 'Baja', background: '#fee2e2', color: '#991b1b' },
};

export function StoresPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const storeFormRef = useRef<HTMLDivElement | null>(null);
  const { currentMembership, currentOperator, operatorContext, roles, user } = useAuth();
  const [stores, setStores] = useState<Store[]>([]);
  const [routes, setRoutes] = useState<RouteOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [classificationFilter, setClassificationFilter] = useState('all');
  const [routeFilter, setRouteFilter] = useState('all');
  const [dayFilter, setDayFilter] = useState('all');
  const [pendingSellerStores, setPendingSellerStores] = useState<Set<string>>(new Set());
  const [pendingOnly, setPendingOnly] = useState(false);
  const [typeFilter, setTypeFilter] = useState('all');
  const [draft, setDraft] = useState<StoreDraft>(emptyDraft);
  const [editingStoreId, setEditingStoreId] = useState<string | null>(null);
  const [isStoreFormOpen, setIsStoreFormOpen] = useState(false);
  const [expandedStoreIds, setExpandedStoreIds] = useState<string[]>([]);
  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [duplicateReview, setDuplicateReview] = useState<StoreDuplicateReview | null>(null);
  const [transferRequestMessage, setTransferRequestMessage] = useState<string | null>(null);
  const [storeAnalytics, setStoreAnalytics] = useState<Record<string, StoreAnalytics>>({});
  const ownerScope = useMemo(() => getStoreOwnerScope({ currentMembership, currentOperator, operatorContext }), [currentMembership, currentOperator, operatorContext]);
  const ownerScopeKey = ownerScope.join('|');
  const canAssignRoute = roles.includes('Administrador') || roles.includes('Supervisor');
  const [visitDate, setVisitDate] = useState('');
  const [calendarChanged, setCalendarChanged] = useState(false);
  const saveLock = useRef(false);
  const storeRead = useRef(0), routeRead = useRef(0);
  const [saving, setSaving] = useState(false);
  const calendarDay = routes.find(route => route.id === draft.route_id)?.visit_day ?? draft.visit_day;
  const canVisitStores = roles.includes('Administrador') || roles.includes('Vendedor');

  const inputStyle = {
    width: '100%',
    padding: '12px 13px',
    borderRadius: '10px',
    border: '1px solid #d9d9d9',
    fontSize: '15px',
    outline: 'none',
  } as const;

  const searchableStores = useMemo(() => new Map(stores.map(store => [store.id, [store.name, store.commercial_name, store.responsible, store.address, store.reference, store.route_id].filter(Boolean).join(' ').toLowerCase()])), [stores]);
  const routeNames = useMemo(() => new Map(routes.map(route => [route.id, route.name])), [routes]);
  const filteredStores = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();

    return stores.filter((store) => {
      const searchable = searchableStores.get(store.id) ?? ''; 
      const matchesText = !term || searchable.includes(term);
      const matchesStatus = statusFilter === 'all' || (statusFilter === 'active' ? (store.operative_status ?? 'activa') === 'activa' : (store.operative_status ?? 'activa') !== 'activa');
      const matchesClassification = classificationFilter === 'all' || storeAnalytics[store.id]?.classification === classificationFilter;
      const matchesRoute = routeFilter === 'all' || store.route_id === routeFilter;
      const matchesDay = dayFilter === 'all' || trialDay(store.visit_day) === trialDay(dayFilter);
      const matchesType = typeFilter === 'all' || (store.store_type ?? '') === typeFilter;

      return matchesText && matchesStatus && matchesClassification && matchesRoute && matchesDay && matchesType && (!pendingOnly || pendingSellerStores.has(store.id));
    });
  }, [classificationFilter, dayFilter, routeFilter, searchTerm, statusFilter, stores, typeFilter, pendingOnly, pendingSellerStores, searchableStores, storeAnalytics]);

  const storePage = useListPage(filteredStores, JSON.stringify([user?.id, ownerScopeKey, classificationFilter, dayFilter, routeFilter, searchTerm, statusFilter, typeFilter, pendingOnly]));

  async function loadRoutes() {
    const request = ++routeRead.current, identity = getSyncIdentity();
    const current = () => routeRead.current === request && getSyncIdentity().generation === identity.generation;
    if (!canAssignRoute) { setRoutes([]); return; }
    try {
      const data = await readRemotePages<RouteOption>((from, to) => applyRouteOwnerScope(
        supabase.from('routes').select('id, name, code, owner_operator_id, visit_day, first_visit_date').is('deleted_at', null).eq('is_active', true), ownerScope,
      ).order('name').order('id').range(from, to));
      if (current()) setRoutes(data);
    } catch (error) { if (current()) setFeedback((error as {message?:string}).message ?? 'No fue posible consultar las rutas.'); }
  }

  async function loadStores() {
    const request = ++storeRead.current, identity = getSyncIdentity();
    const current = () => storeRead.current === request && getSyncIdentity().generation === identity.generation;
    setLoading(true);
    try {
      const normalizedStores = await readRemotePages<Store>((from, to) => applyStoreOwnerScope(
        supabase.from('stores').select('*, store_locations(*)').is('deleted_at', null), ownerScope,
      ).order('name').order('id').range(from, to));
      if (!current()) return;
      const pending = new Set<string>();
      for (let offset = 0; offset < normalizedStores.length; offset += 200) {
        const rows = await readRemotePages<{store_id:string}>((from, to) => supabase.from('prospects').select('store_id')
          .in('store_id', normalizedStores.slice(offset, offset + 200).map(store => store.id))
          .eq('status', 'ESPERA_RUTA').eq('trial_decision', 'seller').is('deleted_at', null).order('id').range(from, to));
        if (!current()) return;
        for (const row of rows) if (row.store_id) pending.add(String(row.store_id));
      }
      // Read-only history for the allowed stores, batched and paginated. RLS is
      // still authoritative; do not mix another operator's sales or visits.
      async function related<T>(table: string, fields: string, parent: string, input: string[], operatorColumn?: string): Promise<T[]> {
        const ids = [...new Set(input)], rows: T[] = [];
        for (let offset = 0; offset < ids.length; offset += 100) {
          if (!current()) return [];
          rows.push(...await readRemotePages<T>((from, to) => {
            let query = supabase.from(table).select(fields).in(parent, ids.slice(offset, offset + 100));
            if (table !== 'products') query = query.is('deleted_at', null);
            if (operatorColumn) query = query.in(operatorColumn, ownerScope);
            return query.order('id').range(from, to).returns<T[]>();
          }));
        }
        return rows;
      }
      type SaleRow = StoreHistoryLike & { id: string; store_id: string };
      type VisitRow = StoreVisitLike & { store_id: string };
      type ItemRow = StoreSoldProductLike & { sale_id: string; product_id: string };
      const storeIds = normalizedStores.map(store => store.id);
      const [sales, visits] = await Promise.all([
        related<SaleRow>('sales', 'id,store_id,total,status,sold_at,created_at,deleted_at,superseded_by', 'store_id', storeIds, 'seller_operator_id'),
        related<VisitRow>('visits', 'id,store_id,status,domain_state,arrival_at,created_at,deleted_at,administrative_closed_at', 'store_id', storeIds, 'operator_id'),
      ]);
      if (!current()) return;
      const purchases = new Map(sales.filter(isStorePurchase).map(sale => [sale.id, sale]));
      const items = await related<ItemRow>('sale_items', 'id,sale_id,product_id,quantity,deleted_at,superseded_by', 'sale_id', [...purchases.keys()]);
      if (!current()) return;
      const products = await related<{id:string;name:string|null}>('products', 'id,name', 'id', items.filter(item => !item.superseded_by).map(item => item.product_id));
      if (!current()) return;
      const names = new Map(products.map(product => [product.id, product.name]));
      const historyByStore = new Map<string, StoreHistoryLike[]>();
      const visitsByStore = new Map<string, StoreVisitLike[]>();
      const productsByStore = new Map<string, StoreSoldProductLike[]>();
      function append<T>(index: Map<string, T[]>, id: string, value: T) {
        const rows = index.get(id); if (rows) rows.push(value); else index.set(id, [value]);
      }
      for (const sale of sales) append(historyByStore, sale.store_id, sale);
      for (const visit of visits) append(visitsByStore, visit.store_id, visit);
      for (const item of items) {
        const sale = purchases.get(item.sale_id);
        if (sale) append(productsByStore, sale.store_id, { ...item, name: names.get(item.product_id) || 'Producto ' + item.product_id.slice(0, 8) });
      }
      const referenceDate = new Date();
      const analytics = Object.fromEntries(normalizedStores.map(store => [store.id, buildStoreAnalytics({
        history: historyByStore.get(store.id) ?? [], visits: visitsByStore.get(store.id) ?? [],
        products: productsByStore.get(store.id) ?? [], referenceDate,
      })]));
      if (current()) {
        setStores(normalizedStores);
        setPendingSellerStores(pending);
        setStoreAnalytics(analytics);
      }
    } catch (error) { if (current()) setFeedback((error as {message?:string}).message ?? 'No fue posible consultar las tiendas.'); }
    finally { if (current()) setLoading(false); }
  }

  useEffect(() => {
    resetForm();
    setStores([]); setRoutes([]); setPendingSellerStores(new Set()); setStoreAnalytics({});
    void Promise.all([loadRoutes(), loadStores()]);
    return () => { storeRead.current++; routeRead.current++; };
  }, [canAssignRoute, ownerScopeKey, user?.id]);

  function resetForm() {
    setVisitDate(''); setCalendarChanged(false);
    setDraft(emptyDraft);
    setEditingStoreId(null);
    setIsStoreFormOpen(false);
    setLatitude(null);
    setLongitude(null);
    setFeedback(null);
    setDuplicateReview(null);
    setTransferRequestMessage(null);
  }

  function openStoreForm() {
    setIsStoreFormOpen(true);
    window.setTimeout(() => storeFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
  }

  function captureLocation() {
    if (!navigator.geolocation) {
      setFeedback('Tu dispositivo no soporta GPS.');
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLatitude(position.coords.latitude);
        setLongitude(position.coords.longitude);
        setFeedback('Ubicación capturada correctamente.');
      },
      () => {
        setFeedback('No fue posible obtener la ubicación.');
      },
      { enableHighAccuracy: true },
    );
  }

  async function createStore(forceOwnDuplicate = false) {
    const calendarDate = visitDate || firstRouteVisit(calendarDay);
    if (canAssignRoute && validateRouteVisit(calendarDate, calendarDay)) { setFeedback(validateRouteVisit(calendarDate, calendarDay)); return; }
    const owner = getRequiredStoreOwnerId({ currentMembership, currentOperator, operatorContext });
    if (!owner.ownerId) {
      setFeedback(owner.error);
      return;
    }

    if (!draft.name.trim()) {
      setFeedback('El nombre comercial es obligatorio.');
      return;
    }

    if (!forceOwnDuplicate) {
      let review: StoreDuplicateReview;
      try {
        review = await reviewStoreDuplicates(owner.ownerId);
      } catch (error) {
        setFeedback(error instanceof Error ? error.message : 'No fue posible validar duplicados.');
        return;
      }

      if (hasStoreDuplicateMatches(review)) {
        setDuplicateReview(review);
        setTransferRequestMessage(null);

        if (review.foreignMatches.length > 0) {
          setFeedback('Existe una tienda parecida que pertenece a otro operador. No se puede crear como tienda propia; solicita una cesion si corresponde.');
          return;
        }

        setFeedback('Posible duplicado propio detectado. Revisa la coincidencia antes de crear la tienda.');
        return;
      }
    }

    const { data, error } = await supabase
      .from('stores')
      .insert({
        code: draft.code || null,
        name: draft.name.trim(),
        operative_status: draft.operative_status,
        priority: Number(draft.priority),
        commercial_name: draft.commercial_name || null,
        legal_name: draft.legal_name || null,
        responsible: draft.responsible || null,
        phone: draft.phone || null,
        whatsapp: draft.whatsapp || null,
        address: draft.address || null,
        reference: draft.reference || null,
        visit_day: canAssignRoute ? calendarDay || null : null,
        visit_frequency: canAssignRoute ? draft.visit_frequency || null : null,
        visit_cycle_start_date: canAssignRoute ? calendarDate : null,
        store_type: draft.store_type || null,
        channel: draft.channel || null,
        experience: draft.experience || null,
        observations: draft.observations || null,
        route_id: null,
        owner_operator_id: owner.ownerId,
      })
      .select()
      .single();

    if (error) {
      setFeedback(error.message);
      return;
    }

    if (canAssignRoute && draft.route_id) {
      // Keep the created identity if scheduling fails, so retry edits the same store.
      setEditingStoreId(data.id); setCalendarChanged(true);
      const { error: scheduleError } = await supabase.rpc('schedule_route_store', {
        p_route_id: draft.route_id, p_store_id: data.id, p_first_date: calendarDate, p_existing: false, p_expected_date: null,
      });
      if (scheduleError) { setFeedback(`Tienda creada; falta confirmar su ruta: ${await routeScheduleErrorMessage(scheduleError, draft.route_id, calendarDate, [{ id: data.id, name: draft.name }])}`); return; }
      const { error: routeError } = await supabase.from('stores').update({ route_id: draft.route_id }).eq('id', data.id);
      if (routeError) { setFeedback(`Visita programada; falta actualizar la ficha: ${routeError.message}`); return; }
    }

    if (latitude && longitude) {
      await supabase.from('store_locations').insert({
        store_id: data.id,
        latitude,
        longitude,
        reference: draft.reference || null,
        is_primary: true,
      });
    }

    resetForm();
    await loadRoutes();
    await loadStores();
    setFeedback('Tienda creada correctamente.');
  }

  async function saveStore(forceOwnDuplicate = false) {
    if (saveLock.current) return;
    saveLock.current = true; setSaving(true);
    try { if (editingStoreId) await updateStore(); else await createStore(forceOwnDuplicate); }
    catch (error) { setFeedback(error instanceof Error ? error.message : 'No se pudo confirmar la tienda. Revisa antes de reintentar.'); }
    finally { saveLock.current = false; setSaving(false); }
  }

  async function reviewStoreDuplicates(ownerId: string) {
    const { data, error } = await supabase.rpc('get_commercial_store_map');
    if (error) {
      throw new Error('No fue posible validar duplicados territoriales. Intenta de nuevo antes de crear la tienda.');
    }

    return buildStoreDuplicateReview({
      currentOwnerId: ownerId,
      draft: {
        code: draft.code,
        name: draft.name,
        commercial_name: draft.commercial_name,
        address: draft.address,
        reference: draft.reference,
        phone: draft.phone,
        latitude,
        longitude,
      },
      ownStores: stores.map((store) => ({
        storeId: store.id,
        code: store.code,
        name: store.commercial_name || store.name,
        address: store.address,
        reference: store.reference,
        phone: store.phone,
        latitude: store.store_locations?.[0]?.latitude ?? null,
        longitude: store.store_locations?.[0]?.longitude ?? null,
        ownerOperatorId: store.owner_operator_id,
        ownerOperatorName: currentOperator?.name ?? 'Operador actual',
        isOwnStore: true,
      })),
      mapStores: (data ?? []) as CommercialMapStore[],
    });
  }

  async function requestStoreTransfer(match: StoreDuplicateReview['foreignMatches'][number]) {
    const requestingOperatorId = currentOperator?.id ?? currentMembership?.operator_id ?? null;
    const requestedBy = user?.id ?? currentMembership?.user_id ?? null;

    if (!requestingOperatorId || !requestedBy) {
      setTransferRequestMessage('No se encontro usuario u operador activo para solicitar la cesion.');
      return;
    }

    const { error } = await supabase.from('store_transfer_requests').insert({
      store_id: match.storeId,
      requesting_operator_id: requestingOperatorId,
      owner_operator_id: match.ownerOperatorId,
      requested_by: requestedBy,
      status: 'PENDING',
      reason: `Posible duplicado detectado al crear tienda: ${draft.name.trim() || draft.commercial_name.trim()}. Coincidencia por ${match.reason}.`,
    });

    if (error) {
      setTransferRequestMessage(error.message);
      return;
    }

    setTransferRequestMessage('Solicitud de cesion registrada. La tienda no fue duplicada ni reasignada.');
  }

  async function updateStore() {
    if (!editingStoreId) return;
    const calendarDate = visitDate || firstRouteVisit(calendarDay);
    if (canAssignRoute && calendarChanged) {
      const validation = validateRouteVisit(calendarDate, calendarDay);
      if (validation) { setFeedback(validation); return; }
      if (draft.route_id) {
        const { data: stop, error: readError } = await supabase.from('route_stores').select('id, visit_cycle_start_date, is_active')
          .eq('route_id', draft.route_id).eq('store_id', editingStoreId).limit(1).maybeSingle();
        if (readError) { setFeedback(readError.message); return; }
        const { error: scheduleError } = await supabase.rpc('schedule_route_store', { p_route_id: draft.route_id,
          p_store_id: editingStoreId, p_first_date: calendarDate, p_existing: Boolean(stop?.is_active), p_expected_date: stop?.visit_cycle_start_date ?? null });
        if (scheduleError) { setFeedback(await routeScheduleErrorMessage(scheduleError, draft.route_id, calendarDate, [{ id: editingStoreId, name: draft.name }])); return; }
      }
    }

    const { error } = await supabase
      .from('stores')
      .update({
        code: draft.code || null,
        name: draft.name.trim(),
        operative_status: draft.operative_status,
        priority: Number(draft.priority),
        commercial_name: draft.commercial_name || null,
        legal_name: draft.legal_name || null,
        responsible: draft.responsible || null,
        phone: draft.phone || null,
        whatsapp: draft.whatsapp || null,
        address: draft.address || null,
        reference: draft.reference || null,
        ...(canAssignRoute && calendarChanged ? { visit_day: calendarDay || null, visit_frequency: draft.visit_frequency || null,
          visit_cycle_start_date: calendarDate, route_id: draft.route_id || null } : {}),
        store_type: draft.store_type || null,
        channel: draft.channel || null,
        experience: draft.experience || null,
        observations: draft.observations || null,
      })
      .eq('id', editingStoreId);

    if (error) {
      setFeedback(error.message);
      return;
    }

    if (latitude && longitude) {
      const { data: existingLocation } = await supabase.from('store_locations').select('id').eq('store_id', editingStoreId).limit(1).maybeSingle();
      if (existingLocation) {
        await supabase.from('store_locations').update({ latitude, longitude, reference: draft.reference || null }).eq('id', existingLocation.id);
      } else {
        await supabase.from('store_locations').insert({ store_id: editingStoreId, latitude, longitude, reference: draft.reference || null, is_primary: true });
      }
    }

    resetForm();
    await loadRoutes();
    await loadStores();
    setFeedback('Tienda actualizada correctamente.');
  }

  async function toggleStatus(store: Store) {
    const nextStatus = (store.operative_status ?? 'activa') === 'activa' ? 'inactiva' : 'activa';
    const { error } = await supabase.from('stores').update({ operative_status: nextStatus }).eq('id', store.id);
    if (error) {
      setFeedback(error.message);
      return;
    }
    await loadStores();
    setFeedback(`Tienda ${nextStatus === 'activa' ? 'reactivada' : 'desactivada'} correctamente.`);
  }

  function startEdit(store: Store) {
    setVisitDate(''); setCalendarChanged(false);
    setEditingStoreId(store.id);
    setIsStoreFormOpen(true);
    setDraft({
      code: store.code ?? '',
      name: store.name,
      commercial_name: store.commercial_name ?? '',
      legal_name: store.legal_name ?? '',
      responsible: store.responsible ?? '',
      phone: store.phone ?? '',
      whatsapp: store.whatsapp ?? '',
      address: store.address ?? '',
      reference: store.reference ?? '',
      visit_day: store.visit_day ?? 'Lunes',
      visit_frequency: store.visit_frequency ?? 'Semanal',
      store_type: store.store_type ?? 'Minorista',
      channel: store.channel ?? 'Directo',
      experience: store.experience ?? 'Buena',
      observations: store.observations ?? '',
      route_id: canAssignRoute ? store.route_id ?? '' : '',
      priority: String(store.priority ?? 3),
      operative_status: store.operative_status ?? 'activa',
    });
    setLatitude(store.store_locations?.[0]?.latitude ?? null);
    setLongitude(store.store_locations?.[0]?.longitude ?? null);
    window.setTimeout(() => storeFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
  }

  useEffect(() => {
    const selectedStoreId = searchParams.get('storeId');
    if (!selectedStoreId || stores.length === 0) return;

    const selectedStore = stores.find((store) => store.id === selectedStoreId);
    if (!selectedStore) return;

    setSearchTerm(selectedStore.name);
    if (searchParams.get('edit') === '1') {
      startEdit(selectedStore);
    }
  }, [searchParams, stores]);

  function handleVisit(store: Store) {
    if (!canVisitStores) {
      setFeedback('Tu rol no permite visitar tiendas desde este modulo.');
      return;
    }

    navigate(`/visit/${store.id}?returnTo=/tiendas`);
  }

  function toggleStoreDetails(storeId: string) {
    setExpandedStoreIds((current) => (
      current.includes(storeId) ? current.filter((id) => id !== storeId) : [...current, storeId]
    ));
  }

  const statusLabel = (store: Store) => ((store.operative_status ?? 'activa') === 'activa' ? 'Activa' : 'Inactiva');
  const statusBadgeStyle = (store: Store) => ((store.operative_status ?? 'activa') === 'activa' ? { background: '#dcfce7', color: '#166534' } : { background: '#fee2e2', color: '#991b1b' });

  return (
    <div className="page" style={{ maxWidth: '1400px' }}>
      <p className="section-kicker">CATÁLOGO</p>
      <h2 style={{ marginBottom: '8px' }}>🏪 Tiendas</h2>
      <p style={{ color: '#64748b', marginBottom: '18px' }}>Administra tiendas con información comercial, operación, ubicación y estado.</p>

      {roles.includes('Administrador') && <section className="admin-trip-entry"><div><strong>Mi recorrido pendiente</strong><p>Consulta tus paradas y visita las tiendas en el orden preparado.</p></div><Link to="/mi-recorrido">Abrir mi recorrido →</Link></section>}

      {feedback && (
        <div role="status" style={{ marginBottom: '16px', borderRadius: '10px', padding: '12px 14px', background: '#eff6ff', color: '#1d4ed8', border: '1px solid #bfdbfe', fontWeight: 700 }}>
          {feedback}
        </div>
      )}

      <div ref={storeFormRef} style={{ background: '#fff', borderRadius: '18px', padding: '22px', boxShadow: '0 2px 12px rgba(0,0,0,0.05)', marginBottom: '18px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
          <div>
            <h3 style={{ margin: 0 }}>Ficha de tienda</h3>
            {editingStoreId && <p style={{ margin: '4px 0 0', color: '#0f172a', fontWeight: 700 }}>Editando: {draft.name || 'tienda seleccionada'}</p>}
            {!editingStoreId && (
              <button type="button" onClick={isStoreFormOpen ? () => setIsStoreFormOpen(false) : openStoreForm} style={{ marginTop: '10px', padding: '11px 14px', borderRadius: '10px', border: 'none', background: '#2563eb', color: '#fff', fontWeight: 700 }}>
                {isStoreFormOpen ? 'Ocultar ficha' : 'Nueva tienda'}
              </button>
            )}
            <p style={{ margin: '4px 0 0', color: '#64748b' }}>{editingStoreId ? 'Edita la información comercial y operativa' : 'Registra una tienda y prepara su operación futura'}</p>
          </div>
          {editingStoreId && (
            <button type="button" onClick={resetForm} style={{ padding: '10px 14px', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#fff' }}>
              Cancelar edición
            </button>
          )}
        </div>

        {isStoreFormOpen && (
          <>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '12px', marginTop: '16px' }}>
          <input placeholder="Código" value={draft.code} onChange={(event) => setDraft((current) => ({ ...current, code: event.target.value }))} style={inputStyle} />
          <input placeholder="Nombre comercial" value={draft.name} onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))} style={inputStyle} />
          <input placeholder="Razón social" value={draft.legal_name} onChange={(event) => setDraft((current) => ({ ...current, legal_name: event.target.value }))} style={inputStyle} />
          <input placeholder="Responsable" value={draft.responsible} onChange={(event) => setDraft((current) => ({ ...current, responsible: event.target.value }))} style={inputStyle} />
          <input placeholder="Teléfono" value={draft.phone} onChange={(event) => setDraft((current) => ({ ...current, phone: event.target.value }))} style={inputStyle} />
          <input placeholder="WhatsApp" value={draft.whatsapp} onChange={(event) => setDraft((current) => ({ ...current, whatsapp: event.target.value }))} style={inputStyle} />
          <input placeholder="Dirección" value={draft.address} onChange={(event) => setDraft((current) => ({ ...current, address: event.target.value }))} style={inputStyle} />
          <input placeholder="Referencias" value={draft.reference} onChange={(event) => setDraft((current) => ({ ...current, reference: event.target.value }))} style={inputStyle} />
          {canAssignRoute && <select aria-label="Dia de visita" value={draft.visit_day} disabled={Boolean(draft.route_id)} onChange={(event) => { setDraft((current) => ({ ...current, visit_day: event.target.value })); setVisitDate(''); setCalendarChanged(true); }} style={inputStyle}>
            {['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'].map((day) => <option key={day} value={day}>{day}</option>)}
          </select>}
          {canAssignRoute && <select aria-label="Frecuencia de visita" value={draft.visit_frequency} onChange={(event) => { setDraft((current) => ({ ...current, visit_frequency: event.target.value })); setCalendarChanged(true); }} style={inputStyle}>
            {['Semanal', 'Quincenal', 'Mensual', 'Ocasional'].map((frequency) => <option key={frequency} value={frequency}>{frequency}</option>)}
          </select>}
          <select value={draft.store_type} onChange={(event) => setDraft((current) => ({ ...current, store_type: event.target.value }))} style={inputStyle}>
            {['Minorista', 'Mayorista', 'Distribuidor', 'Cadenita'].map((type) => <option key={type} value={type}>{type}</option>)}
          </select>
          <select value={draft.channel} onChange={(event) => setDraft((current) => ({ ...current, channel: event.target.value }))} style={inputStyle}>
            {['Directo', 'Canal', 'Tienda propia', 'Coorporativo'].map((channel) => <option key={channel} value={channel}>{channel}</option>)}
          </select>
          <select value={draft.experience} onChange={(event) => setDraft((current) => ({ ...current, experience: event.target.value }))} style={inputStyle}>
            {['Excelente', 'Buena', 'Regular', 'Baja'].map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
          {canAssignRoute && (
            <select aria-label="Ruta asignada" disabled={Boolean(editingStoreId && stores.find(s => s.id === editingStoreId)?.route_id)} value={draft.route_id} onChange={(event) => { setDraft((current) => ({ ...current, route_id: event.target.value })); setVisitDate(firstRouteVisit(routes.find(r => r.id === event.target.value)?.visit_day ?? draft.visit_day, routes.find(r => r.id === event.target.value)?.first_visit_date)); setCalendarChanged(true); }} style={inputStyle}>
              <option value="">Sin ruta asignada</option>
              {routes.map((route) => <option key={route.id} value={route.id}>{route.name}</option>)}
            </select>
          )}
          <select value={draft.priority} onChange={(event) => setDraft((current) => ({ ...current, priority: event.target.value }))} style={inputStyle}>
            {[1, 2, 3, 4, 5].map((priority) => <option key={priority} value={String(priority)}>{`Prioridad ${priority}`}</option>)}
          </select>
          <select value={draft.operative_status} onChange={(event) => setDraft((current) => ({ ...current, operative_status: event.target.value }))} style={inputStyle}>
            <option value="activa">Activa</option>
            <option value="inactiva">Inactiva</option>
          </select>
        </div>

        {canAssignRoute && (!editingStoreId || calendarChanged) && <VisitDatePicker day={calendarDay} value={visitDate || firstRouteVisit(calendarDay)} onChange={date => { setVisitDate(date); setCalendarChanged(true); }} />}
        <textarea placeholder="Observaciones" value={draft.observations} onChange={(event) => setDraft((current) => ({ ...current, observations: event.target.value }))} style={{ ...inputStyle, marginTop: '12px', minHeight: '90px', resize: 'vertical' }} />

        {duplicateReview && (
          <DuplicateReviewPanel
            review={duplicateReview}
            transferRequestMessage={transferRequestMessage}
            onContinue={() => void saveStore(true)}
            onCancel={() => {
              setDuplicateReview(null);
              setTransferRequestMessage(null);
              setFeedback(null);
            }}
            onRequestTransfer={(match) => void requestStoreTransfer(match)}
          />
        )}

        <div style={{ marginTop: '14px', display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
          <button type="button" onClick={captureLocation} style={{ padding: '11px 14px', borderRadius: '10px', border: 'none', background: '#2563eb', color: '#fff', fontWeight: 700 }}>📍 Capturar GPS</button>
          <button type="button" disabled={saving} onClick={() => void saveStore()} style={{ padding: '11px 14px', borderRadius: '10px', border: 'none', background: '#0f766e', color: '#fff', fontWeight: 700 }}>{saving ? 'Guardando...' : editingStoreId ? 'Actualizar tienda' : 'Guardar tienda'}</button>
        </div>

        {latitude && longitude && <p style={{ marginTop: '10px', color: '#0f766e', fontWeight: 700 }}>GPS listo: {latitude.toFixed(6)}, {longitude.toFixed(6)}</p>}
          </>
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: '12px', marginBottom: '16px' }}>
        <Metric label="Tiendas" value={stores.length} />
        <Metric label="Activas" value={stores.filter((store) => (store.operative_status ?? 'activa') === 'activa').length} />
        <Metric label="Inactivas" value={stores.filter((store) => (store.operative_status ?? 'activa') !== 'activa').length} />
      </div>

      <div style={{ background: '#fff', borderRadius: '16px', padding: '16px', boxShadow: '0 2px 12px rgba(0,0,0,0.05)', marginBottom: '16px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
          <input value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)} placeholder="Buscar tienda, responsable, dirección o ruta" style={{ flex: '1 1 260px', ...inputStyle }} />
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as 'all' | 'active' | 'inactive')} style={inputStyle}>
            <option value="all">Todos los estados</option>
            <option value="active">Activas</option>
            <option value="inactive">Inactivas</option>
          </select>
          <select value={classificationFilter} onChange={(event) => setClassificationFilter(event.target.value)} style={inputStyle}>
            <option value="all">Todas las clasificaciones</option>
            <option value="Excelente">Excelente</option>
            <option value="Buena">Buena</option>
            <option value="Regular">Regular</option>
            <option value="Baja">Baja</option>
          </select>
          <select value={routeFilter} onChange={(event) => setRouteFilter(event.target.value)} style={inputStyle}>
            <option value="all">Todas las rutas</option>
            {routes.map((route) => <option key={route.id} value={route.id}>{route.name}</option>)}
          </select>
          <select value={dayFilter} onChange={(event) => setDayFilter(event.target.value)} style={inputStyle}>
            <option value="all">Todos los días</option>
            {['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'].map((day) => <option key={day} value={day}>{day}</option>)}
          </select>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <input type="checkbox" checked={pendingOnly} onChange={event => setPendingOnly(event.target.checked)} />
            Asignar a vendedor ({pendingSellerStores.size})
          </label>
          <select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)} style={inputStyle}>
            <option value="all">Todos los tipos</option>
            {['Minorista', 'Mayorista', 'Distribuidor', 'Cadenita'].map((type) => <option key={type} value={type}>{type}</option>)}
          </select>
        </div>
      </div>

      <div style={{ background: '#fff', borderRadius: '18px', overflow: 'hidden', boxShadow: '0 2px 12px rgba(0,0,0,0.05)' }}>
        {loading ? <p style={{ padding: '20px' }}>Cargando tiendas...</p> : (
          <div style={{ display: 'grid', gap: '12px', padding: '16px' }}>
            {storePage.visible.map((store) => {
              const routeName = routeNames.get(store.route_id ?? '') ?? 'Sin ruta';
              const primaryLocation = store.store_locations?.[0];
              const status = (store.operative_status ?? 'activa') === 'activa' ? 'Activa' : 'Inactiva';
              const analytics = storeAnalytics[store.id];
              if (!analytics) return null;
              const classificationBadge = classificationPalette[analytics.classification] ?? classificationPalette.Buena;
              const isWarning = Boolean(analytics.warning);
              const isExpanded = expandedStoreIds.includes(store.id);
              return (
                <div key={store.id} style={{ border: '1px solid #e2e8f0', borderRadius: '14px', padding: '16px', background: isWarning ? '#fff7ed' : '#f8fafc' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap' }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: '18px' }}>{store.name}</strong>
                        {pendingSellerStores.has(store.id) && <span style={{ background: '#fef3c7', color: '#92400e', padding: '5px 10px', borderRadius: '6px', fontSize: '12px', fontWeight: 800 }}>Asignar a vendedor</span>}
                        <span style={{ ...statusBadgeStyle(store), padding: '5px 10px', borderRadius: '999px', fontSize: '12px', fontWeight: 800 }}>{status}</span>
                        <span style={{ background: classificationBadge.background, color: classificationBadge.color, padding: '5px 10px', borderRadius: '999px', fontSize: '12px', fontWeight: 800 }}>{analytics.classification}</span>
                        {isWarning && <span style={{ background: '#fef3c7', color: '#92400e', padding: '5px 10px', borderRadius: '999px', fontSize: '12px', fontWeight: 800 }}>{analytics.daysWithoutVisit === null ? 'Sin visitas registradas' : 'Sin visita por ' + analytics.daysWithoutVisit + ' días'}</span>}
                      </div>
                      <p style={{ margin: '6px 0 0', color: '#64748b' }}>{store.commercial_name || store.legal_name || 'Sin nombre comercial'}</p>
                    </div>
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                      <button type="button" onClick={() => startEdit(store)} style={{ padding: '8px 12px', borderRadius: '8px', border: 'none', background: '#f59e0b', color: '#fff', fontWeight: 700 }}>Editar</button>
                      <button type="button" onClick={() => toggleStatus(store)} style={{ padding: '8px 12px', borderRadius: '8px', border: 'none', background: '#0f766e', color: '#fff', fontWeight: 700 }}>{status === 'Activa' ? 'Desactivar' : 'Reactivar'}</button>
                      {canVisitStores && <button type="button" onClick={() => handleVisit(store)} style={{ padding: '8px 12px', borderRadius: '8px', border: 'none', background: '#2563eb', color: '#fff', fontWeight: 700 }}>Visitar</button>}
                      <button type="button" onClick={() => toggleStoreDetails(store.id)} style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#fff', color: '#334155', fontWeight: 700 }}>
                        {isExpanded ? 'Ver menos' : 'Ver mas'}
                      </button>
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 135px), 1fr))', gap: '8px', marginTop: '12px' }}>
                    <InfoCard label="Ruta" value={routeName} />
                    <InfoCard label="Frecuencia" value={store.visit_frequency || 'Sin frecuencia'} />
                    <InfoCard label="Dia de visita" value={store.visit_day || 'Sin dia'} />
                    <InfoCard label="GPS" value={primaryLocation?.latitude && primaryLocation?.longitude ? 'Con GPS' : 'Sin GPS'} />
                  </div>

                  {isExpanded && (
                    <>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: '10px', marginTop: '12px' }}>
                    <InfoCard label="Responsable" value={store.responsible || 'Sin responsable'} />
                    <InfoCard label="Teléfono" value={store.phone || 'Sin teléfono'} />
                    <InfoCard label="Tipo" value={store.store_type || 'Sin tipo'} />
                    <InfoCard label="Canal" value={store.channel || 'Sin canal'} />
                    <InfoCard label="Dirección" value={store.address || 'Sin dirección'} />
                    <InfoCard label="Referencia" value={store.reference || 'Sin referencia'} />
                    <InfoCard label="Coordenadas" value={primaryLocation?.latitude && primaryLocation?.longitude ? `${primaryLocation.latitude.toFixed(4)}, ${primaryLocation.longitude.toFixed(4)}` : 'Sin GPS'} />
                  </div>

                  <div style={{ marginTop: '12px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: '10px' }}>
                    <MiniCard title="Total vendido" value={analytics.totalSold > 0 ? `$${analytics.totalSold.toFixed(2)}` : 'Sin ventas'} />
                    <MiniCard title="Visitas" value={analytics.visitCount > 0 ? String(analytics.visitCount) : 'Sin registros'} />
                    <MiniCard title="Promedio por compra" value={analytics.averageTicket > 0 ? `$${analytics.averageTicket.toFixed(2)}` : 'Sin datos'} />
                    <MiniCard title="Última venta" value={analytics.lastSaleDate ? new Date(analytics.lastSaleDate).toLocaleDateString() : 'Sin ventas'} />
                    <MiniCard title="Última visita" value={analytics.lastVisitDate ? new Date(analytics.lastVisitDate).toLocaleDateString() : 'Sin visitas'} />
                    <MiniCard title="Días sin visitar" value={analytics.daysWithoutVisit === null ? 'Sin visita' : String(analytics.daysWithoutVisit)} />
                  </div>

                  <div style={{ marginTop: '12px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: '10px' }}>
                    <MiniCard title="Productos favoritos" value={analytics.favoriteProducts.length > 0 ? analytics.favoriteProducts.join(', ') : 'Sin historial'} />

                  </div>

                  <div style={{ marginTop: '12px', color: '#64748b', fontSize: '14px' }}>
                    <strong>Preparación futura:</strong> prospección, GPS, mapa, fotografía y geocercas listas para integrarse con esta ficha.
                  </div>
                    </>
                  )}
                </div>
              );
            })}
            <ListPagination pagination={storePage} label="Paginación de tiendas" />
          </div>
        )}
      </div>
    </div>
  );
}

function DuplicateReviewPanel({
  review,
  transferRequestMessage,
  onContinue,
  onCancel,
  onRequestTransfer,
}: {
  review: StoreDuplicateReview;
  transferRequestMessage: string | null;
  onContinue: () => void;
  onCancel: () => void;
  onRequestTransfer: (match: StoreDuplicateReview['foreignMatches'][number]) => void;
}) {
  const hasForeignMatches = review.foreignMatches.length > 0;

  return (
    <section style={{ marginTop: '14px', border: '1px solid #f59e0b', borderRadius: '14px', background: '#fffbeb', padding: '14px' }}>
      <h4 style={{ margin: '0 0 8px', color: '#92400e' }}>Revision de posible duplicado</h4>
      <p style={{ margin: '0 0 12px', color: '#92400e' }}>
        {hasForeignMatches
          ? 'Se encontro una tienda parecida de otro operador. La creacion directa queda bloqueada para evitar duplicidad territorial.'
          : 'Se encontro una tienda parecida dentro de tu mismo operador. Revisa antes de continuar.'}
      </p>

      {review.foreignMatches.length > 0 && (
        <DuplicateMatchList
          title="Tiendas de otro operador"
          matches={review.foreignMatches}
          actionLabel="Solicitar cesion"
          onAction={onRequestTransfer}
        />
      )}

      {review.ownMatches.length > 0 && (
        <DuplicateMatchList
          title="Tiendas propias parecidas"
          matches={review.ownMatches}
        />
      )}

      {transferRequestMessage && <p style={{ margin: '10px 0 0', fontWeight: 800, color: '#1d4ed8' }}>{transferRequestMessage}</p>}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginTop: '12px' }}>
        {!hasForeignMatches && (
          <button type="button" onClick={onContinue} style={{ padding: '10px 13px', borderRadius: '10px', border: 'none', background: '#0f766e', color: '#fff', fontWeight: 800 }}>
            Crear de todos modos
          </button>
        )}
        <button type="button" onClick={onCancel} style={{ padding: '10px 13px', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#fff', fontWeight: 800 }}>
          Cancelar
        </button>
      </div>
    </section>
  );
}

function DuplicateMatchList({
  title,
  matches,
  actionLabel,
  onAction,
}: {
  title: string;
  matches: StoreDuplicateReview['ownMatches'];
  actionLabel?: string;
  onAction?: (match: StoreDuplicateReview['foreignMatches'][number]) => void;
}) {
  return (
    <div style={{ display: 'grid', gap: '8px', marginTop: '10px' }}>
      <strong>{title}</strong>
      {matches.map((match) => (
        <div key={`${match.storeId}:${match.reason}`} style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', alignItems: 'center', border: '1px solid #fde68a', borderRadius: '10px', background: '#fff', padding: '10px' }}>
          <div>
            <strong>{match.label}</strong>
            <p style={{ margin: '4px 0 0', color: '#64748b' }}>
              {match.ownerOperatorName} - {match.detail}
              {match.distanceMeters !== null && match.distanceMeters !== undefined ? ` Distancia: ${match.distanceMeters} m.` : ''}
            </p>
          </div>
          {actionLabel && onAction && !match.isOwnStore && (
            <button type="button" onClick={() => onAction(match)} style={{ padding: '8px 10px', borderRadius: '10px', border: 'none', background: '#2563eb', color: '#fff', fontWeight: 800 }}>
              {actionLabel}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return <div style={{ background: '#fff', borderRadius: '12px', padding: '14px', boxShadow: '0 2px 10px rgba(0,0,0,0.05)' }}><p style={{ margin: 0, color: '#64748b', fontSize: '13px' }}>{label}</p><strong style={{ fontSize: '22px' }}>{value}</strong></div>;
}

function InfoCard({ label, value }: { label: string; value: string }) {
  return <div style={{ background: '#fff', borderRadius: '12px', padding: '10px 12px', border: '1px solid #e2e8f0' }}><p style={{ margin: 0, color: '#64748b', fontSize: '12px' }}>{label}</p><strong style={{ fontSize: '14px' }}>{value}</strong></div>;
}

function MiniCard({ title, value }: { title: string; value: string }) {
  return <div style={{ background: '#fff', borderRadius: '12px', padding: '10px 12px', border: '1px solid #e2e8f0' }}><p style={{ margin: 0, color: '#64748b', fontSize: '12px' }}>{title}</p><strong style={{ fontSize: '15px' }}>{value}</strong></div>;
}
