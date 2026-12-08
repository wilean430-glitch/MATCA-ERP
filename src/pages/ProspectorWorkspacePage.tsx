import { RecoveryBoard } from '@/features/recovery/RecoveryBoard';
import { readRecoverySnapshot } from '@/features/recovery/recoveryApi';
import { withRecoveryVisitDates } from '@/features/recovery/recoveryModel';
import { JourneyRecoveryPanel } from '@/features/recovery/RouteRecoveryPanel';
import { JourneyControlPanel } from '@/features/journeys/JourneyControlPanel';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { effectiveDailyRouteGroups } from '@/features/routes/dailyRouteOrders';
import { readCombinationDay, withCombinedTrialDates } from '@/features/routes/combinations/api';
import { combinationProgressStops } from '@/features/routes/combinations/model';
import { isRouteStoreDueForWeek, type FixedRouteStore } from '@/domain/routes/fixedRoutePlanning';
import { ClipboardList, MapPin, Plus, RefreshCw, Route, ShoppingBag, Wallet } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import { useCompensation } from '@/features/commissions/useCompensation';
import { commissionWeekStart } from '@/features/commissions/compensationApi';
import { CommissionHistory } from '@/features/commissions/CommissionHistory';
import {
  buildProspectistIntelligence,
  getDefaultProspectistRule,
  loadProspectistCommissionPayments,
  loadProspectistCommissionPaymentsShared,
  loadProspectistRules,
  loadProspectistRulesShared,
  saveProspectistCommissionPaymentShared,
  type LocalRecord,
  type ProspectistRule,
} from '@/domain/prospectors/prospectorIntelligence';
import { applyRouteOwnerScope } from '@/domain/routes/routeOwnership';
import { ProspectCreateSchema } from '@/domain/prospects/types';
import { getRequiredStoreOwnerId, getStoreOwnerScope } from '@/domain/stores/storeOwnership';
import { addDaysIso, buildProspectDuplicateMatches } from '@/features/prospector/prospectingFlow';
import { trialDay, trialSchedule, trialPurchaseMetrics, weekdayForDate } from '@/features/prospector/prospectTrial';
import { getCurrentPosition } from '@/lib/gps/location';
import { offlineDb } from '@/lib/offline/db';
import { withLocalReadDeadline as withWorkspaceDeadline } from '@/lib/offline/localReadDeadline';
import { refreshSellerActivityInBackground } from '@/lib/offline/sharedCommercialData';
import { beginSellerJourney, getSellerJourneys } from '@/lib/offline/localJourneyRepository';
import { businessDateKey, canonicalCommercialRows, isInJourneyPeriod, isPreviousBusinessDayActive, latestJourney, type JourneyPeriod } from '@/domain/seller-operation/journeyPeriod';
import { PreviousJourneyNotice } from '@/components/feedback/PreviousJourneyNotice';
import { finishJourneyWithClosure } from '@/domain/routes/finishJourneyWithClosure';
import { processSyncQueue } from '@/lib/offline/syncProcessor';
import {
  cacheRemoteProspects,
  getCachedFollowupsByProspectId,
  getCachedProspectFollowups,
  getCachedProspects,
  saveLocalProspect,
  saveLocalProspectFollowup,
} from '@/lib/offline/localProspectRepository';
import { supabase } from '@/lib/supabase/client';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';

type WorkspaceMode = 'dashboard' | 'new' | 'detail' | 'followups' | 'history';

type Props = {
  mode: WorkspaceMode;
};

type ProspectRow = Record<string, unknown> & {
  id?: string;
  local_id?: string;
  commercial_name?: string;
  responsible?: string | null;
  phone?: string | null;
  address?: string | null;
  reference?: string | null;
  notes?: string | null;
  status?: string;
  store_id?: string | null;
  first_sale_id?: string | null;
  first_sale_at?: string | null;
  first_visit_at?: string | null;
  follow_up_due_at?: string | null;
  second_visit_at?: string | null;
  duplicate_flag?: boolean;
  duplicate_reason?: string | null;
  suggested_route_id?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  visit_day?: string | null;
  trial_started_at?: string | null;
  trial_ends_at?: string | null;
  route_waiting_since?: string | null;
  route_waiting_reason?: string | null;
};

type FollowupRow = Record<string, unknown> & {
  id?: string;
  local_id?: string;
  prospect_id?: string;
  assigned_user_id?: string;
  due_at?: string;
  status?: string;
  observations?: string | null;
  rescheduled_for?: string | null;
};

type ProspectRouteRow = Record<string, unknown> & {
  id: string;
  code?: string | null;
  name?: string | null;
  visit_day?: string | null;
  max_stores?: number | null;
  default_seller_id?: string | null;
  owner_operator_id?: string | null;
  combination_sources?: Array<{ route_id: string; source_date: string }>;
};

type ProspectRouteStoreRow = Record<string, unknown> & {
  id?: string;
  route_id: string;
  store_id: string;
  sequence?: number | null;
  is_active?: boolean | null;
  stores?: Record<string, unknown> | null;
};

type ProspectRouteData = {
  routes: ProspectRouteRow[];
  routeStores: ProspectRouteStoreRow[];
  visits: LocalRecord[];
  warning?: string;
};

type ProspectFormState = {
  commercial_name: string;
  responsible: string;
  phone: string;
  address: string;
  reference: string;
  notes: string;
  visit_day: string;
};

const emptyForm: ProspectFormState = {
  commercial_name: '',
  responsible: '',
  phone: '',
  address: '',
  reference: '',
  notes: '',
  visit_day: 'lunes',
};

const DEFAULT_SECOND_VISIT_DAYS = 14;

export function ProspectorWorkspacePage({ mode }: Props) {
  const navigate = useNavigate();
  const { currentMembership, currentOperator, operatorContext, profile, user, roles = [] } = useAuth();
  const includeSharedTeam = roles.includes('Administrador') || roles.includes('Supervisor');
  const includeSharedPlanning = roles.includes('Administrador') || roles.includes('Produccion');
  const compensation = useCompensation(user?.id ?? null, Boolean(user));
  const params = useParams();
  const prospectId = params.id ?? '';

  const [prospects, setProspects] = useState<ProspectRow[]>([]);
  const [followups, setFollowups] = useState<FollowupRow[]>([]);
  const [stores, setStores] = useState<Record<string, unknown>[]>([]);
  const [sales, setSales] = useState<LocalRecord[]>([]);
  const [saleItems, setSaleItems] = useState<LocalRecord[]>([]);
  const [changes, setChanges] = useState<LocalRecord[]>([]);
  const [changeItems, setChangeItems] = useState<LocalRecord[]>([]);
  const [products, setProducts] = useState<LocalRecord[]>([]);
  const [inventory, setInventory] = useState<LocalRecord[]>([]);
  const [commissionPayments, setCommissionPayments] = useState(loadProspectistCommissionPayments);
  const [prospectistRule, setProspectistRule] = useState<ProspectistRule>(() => getDefaultProspectistRule('prospectist'));
  const [assignedRoutes, setAssignedRoutes] = useState<ProspectRouteRow[]>([]);
  const [assignedRouteStores, setAssignedRouteStores] = useState<ProspectRouteStoreRow[]>([]);
  const [routeVisits, setRouteVisits] = useState<LocalRecord[]>([]);
  const [trialVisits, setTrialVisits] = useState<LocalRecord[]>([]);
  const [journeys, setJourneys] = useState<JourneyPeriod[]>([]);
  const selectedJourney = useMemo(() => latestJourney(journeys), [journeys]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const workspaceLoad = useRef(0);
  const workspaceRefresh = useRef<Promise<void> | null>(null);
  const workspaceEdited = useRef(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [form, setForm] = useState<ProspectFormState>(emptyForm);
  const [duplicateMatches, setDuplicateMatches] = useState<Array<{ reason: string; label: string; distanceMeters?: number | null }>>([]);
  const [selectedFollowupId, setSelectedFollowupId] = useState('');
  const [openRouteIds, setOpenRouteIds] = useState<string[]>([]);
  const [commissionsOpen, setCommissionsOpen] = useState(false);
  const [commissionRequestOpen, setCommissionRequestOpen] = useState(false);
  const [followupNotes, setFollowupNotes] = useState('');
  const [lostReason, setLostReason] = useState('');
  const [commissionRequestAmount, setCommissionRequestAmount] = useState('');
  const [commissionRequestNote, setCommissionRequestNote] = useState('');
  const [capturedProspectGps, setCapturedProspectGps] = useState<{ latitude: number; longitude: number; accuracy?: number } | null>(null);
  const [capturingGps, setCapturingGps] = useState(false);
  const [prospectGpsMessage, setProspectGpsMessage] = useState('');
  const ownerScope = useMemo(() => getStoreOwnerScope({ currentMembership, currentOperator, operatorContext }), [currentMembership, currentOperator, operatorContext]);
  const ownerScopeKey = ownerScope.join('|');

  const selectedProspect = useMemo(
    () => prospects.find((prospect) => getProspectId(prospect) === prospectId) ?? null,
    [prospects, prospectId],
  );

  const trialProspects = useMemo(
    () => prospects.filter((prospect) => String(prospect.status ?? '').toUpperCase() === 'EN_PRUEBA'),
    [prospects],
  );
  const todayTrialProspects = useMemo(() => trialProspects.filter(prospect => trialSchedule(prospect, trialVisits).dueToday), [trialProspects, trialVisits]);
  const readyTrialProspects = useMemo(() => trialProspects.filter(prospect => trialSchedule(prospect, trialVisits).ready), [trialProspects, trialVisits]);

  const firstSalePendingProspects = useMemo(
    () => prospects.filter((prospect) => !prospect.first_sale_id
      && ['DETECTADO', 'EN_SEGUIMIENTO', 'REQUIERE_REVISION'].includes(String(prospect.status ?? '').toUpperCase())),
    [prospects],
  );

  const pendingFollowups = useMemo(
    () => followups.filter((followup) => String(followup.status ?? '') === 'PENDIENTE'
      && !trialProspects.some(prospect => getProspectId(prospect) === followup.prospect_id)),
    [followups, trialProspects],
  );

  const overdueFollowups = useMemo(
    () => pendingFollowups.filter((followup) => {
      const dueAt = parseDateMs(followup.due_at);
      return dueAt !== null && dueAt < Date.now();
    }),
    [pendingFollowups],
  );

  const upcomingFollowups = useMemo(
    () => pendingFollowups.filter((followup) => {
      const dueAt = parseDateMs(followup.due_at);
      return dueAt !== null && dueAt >= Date.now();
    }),
    [pendingFollowups],
  );

  const groupedFollowups = useMemo(() => {
    const today = businessDateKey();
    return {
      hoy: pendingFollowups.filter((followup) => String(followup.due_at ?? '').slice(0, 10) === today),
      proximos: upcomingFollowups.filter((followup) => String(followup.due_at ?? '').slice(0, 10) !== today),
      vencidos: overdueFollowups,
      reprogramados: followups.filter((followup) => String(followup.status ?? '') === 'REPROGRAMADO'),
    };
  }, [followups, overdueFollowups, pendingFollowups, upcomingFollowups]);

  const currentDetailFollowups = useMemo(
    () => followups.filter((followup) => String(followup.prospect_id ?? '') === getProspectId(selectedProspect)),
    [followups, selectedProspect],
  );

  const dailySales = useMemo(
    () => sales.filter((sale) =>
      readString(sale, ['seller_id', 'seller_operator_id', 'user_id']) === user?.id
      && isInJourneyPeriod(readFirstDate(sale, ['sold_at', 'created_at', 'updated_at']), selectedJourney),
    ),
    [sales, user?.id, selectedJourney],
  );
  const dailySaleIds = useMemo(() => new Set(dailySales.flatMap(getRecordAliases)), [dailySales]);
  const dailySaleItems = useMemo(
    () => saleItems.filter((item) => dailySaleIds.has(readString(item, ['sale_id', 'saleId']))),
    [dailySaleIds, saleItems],
  );
  const dailyChangeItems = useMemo(() => {
    const visitIds = new Set(routeVisits
      .filter((visit) => isInJourneyPeriod(readFirstDate(visit, ['arrival_at', 'created_at']), selectedJourney))
      .flatMap(getRecordAliases));
    const dailyChangeIds = new Set(changes
      .filter((change) => readString(change, ['seller_id', 'seller_operator_id', 'user_id']) === user?.id
        && (visitIds.has(readString(change, ['visit_id', 'visitId']))
          || isInJourneyPeriod(readFirstDate(change, ['created_at', 'updated_at']), selectedJourney)))
      .flatMap(getRecordAliases));
    return changeItems.filter((item) => dailyChangeIds.has(readString(item, ['change_id', 'changeId'])));
  }, [changeItems, changes, routeVisits, user?.id, selectedJourney]);
  const dailyIntelligence = useMemo(
    () => buildProspectistIntelligence({
      sellerId: user?.id ?? '',
      sellerName: user?.email ?? 'Prospectista',
      rule: prospectistRule,
      sales: dailySales,
      saleItems: dailySaleItems,
      products,
      inventory,
      prospects,
    }),
    [dailySaleItems, dailySales, inventory, products, prospects, prospectistRule, user?.email, user?.id],
  );

  const todaySoldStoreIds = useMemo(
    () => new Set(dailySales
      .map((sale) => readString(sale, ['store_id', 'storeId']))
      .filter(Boolean)),
    [dailySales],
  );

  const weeklyCommissionPayments = useMemo(
    () => commissionPayments
      .filter((payment) => payment.userId === user?.id && isInCurrentCommissionWeek(payment.createdAt))
      .slice(0, 5),
    [commissionPayments, user?.id],
  );

  const pendingCommission = compensation.account?.pending ?? 0;
  const dailyMatcaDue = Math.max(0, dailyIntelligence.salesAmount - dailyIntelligence.commissionAmount);
  const storesById = useMemo(() => new Map(stores.map((store) => [String(store.id ?? store.local_id ?? store.remote_id ?? ''), store])), [stores]);
  const prospectistName = profile?.display_name || profile?.full_name || user?.email || 'Prospectista';
  const prospectistFirstName = prospectistName.split(/[\s@]+/).filter(Boolean)[0] || 'Prospectista';
  const todayRoutes = assignedRoutes.filter(route => trialDay(route.visit_day) === weekdayForDate(businessDateKey()));
  const primaryRoute = selectedJourney?.status === 'active' && selectedJourney.route_id
    ? assignedRoutes.find(route => route.id === selectedJourney.route_id) ?? null
    : todayRoutes.length === 1 ? todayRoutes[0] : null;
  const primaryRouteStores = useMemo(
    () => assignedRouteStores
      .filter((routeStore) => Boolean(primaryRoute) && routeStore.route_id === primaryRoute!.id)
      .filter((routeStore) => routeStore.is_active !== false)
      .filter((routeStore) => routeStore.combination_id || isRouteStoreDueForWeek(routeStore as unknown as FixedRouteStore))
      .sort((left, right) => Number(left.sequence ?? 0) - Number(right.sequence ?? 0)),
    [assignedRouteStores, primaryRoute],
  );
  const visitedRouteStoreIds = useMemo(
    () => new Set([
      ...todaySoldStoreIds,
      ...primaryRouteStores.filter(stop => stop.combination_completed === true).map(stop => stop.store_id),
      ...routeVisits
        .filter((visit) => {
          const status = String(visit.status ?? '').trim().toLowerCase();
          const isClosed = ['cerrada', 'completada', 'closed', 'completed', 'venta_realizada', 'sin_venta', 'tienda_cerrada'].includes(status);
          const belongsToPrimaryRoute = !primaryRoute || readString(visit, ['route_id', 'routeId']) === primaryRoute.id;
          const visitDate = readFirstDate(visit, ['arrival_at', 'created_at']);
          return isClosed && belongsToPrimaryRoute && isInJourneyPeriod(visitDate, selectedJourney);
        })
        .map((visit) => readString(visit, ['store_id', 'storeId']))
        .filter(Boolean),
    ]),
    [primaryRoute, primaryRouteStores, routeVisits, todaySoldStoreIds, selectedJourney],
  );
  const routeCapacity = useMemo(() => {
    const used = primaryRouteStores.length;
    const maxStores = Number(primaryRoute?.max_stores ?? 0);
    const max = Number.isFinite(maxStores) && maxStores > 0 ? maxStores : null;
    return {
      used,
      max,
      remaining: max === null ? null : Math.max(max - used, 0),
      pending: primaryRouteStores.filter((routeStore) => !visitedRouteStoreIds.has(routeStore.store_id)).length,
    };
  }, [primaryRoute?.max_stores, primaryRouteStores, visitedRouteStoreIds]);
  const routeSummaries = useMemo(() => assignedRoutes.map((route) => {
    const stops = assignedRouteStores
      .filter((stop) => stop.route_id === route.id && stop.is_active !== false)
      .filter((stop) => stop.combination_id || isRouteStoreDueForWeek(stop as unknown as FixedRouteStore))
      .sort((left, right) => Number(left.sequence ?? 0) - Number(right.sequence ?? 0));
    const stopIds = new Set(stops.map((stop) => stop.store_id));
    const visitedIds = new Set([
      ...todaySoldStoreIds,
      ...stops.filter(stop => stop.combination_completed === true).map(stop => stop.store_id),
      ...routeVisits.filter((visit) => {
        const status = String(visit.status ?? '').trim().toLowerCase();
        return readString(visit, ['route_id', 'routeId']) === route.id
          && ['cerrada', 'completada', 'closed', 'completed', 'venta_realizada', 'sin_venta', 'tienda_cerrada'].includes(status)
          && isInJourneyPeriod(readFirstDate(visit, ['arrival_at', 'created_at']), selectedJourney);
      }).map((visit) => readString(visit, ['store_id', 'storeId'])),
    ]);
    const max = Number(route.max_stores ?? 0);
    return {
      route,
      stops,
      visited: [...stopIds].filter((id) => visitedIds.has(id)).length,
      pending: [...stopIds].filter((id) => !visitedIds.has(id)).length,
      capacity: Number.isFinite(max) && max > 0 ? max : null,
    };
  }), [assignedRouteStores, assignedRoutes, routeVisits, todaySoldStoreIds, selectedJourney]);
  const dailyChangeSummary = useMemo(() => ({
    received: dailyChangeItems.filter((item) => readString(item, ['direction']).toLowerCase() === 'received')
      .reduce((sum, item) => sum + Math.max(0, readNumber(item, ['quantity', 'qty', 'units'])), 0),
    delivered: dailyChangeItems.filter((item) => readString(item, ['direction']).toLowerCase() === 'delivered')
      .reduce((sum, item) => sum + Math.max(0, readNumber(item, ['quantity', 'qty', 'units'])), 0),
  }), [dailyChangeItems]);
  useEffect(() => {
    void loadWorkspace();
    return () => { workspaceLoad.current += 1; workspaceRefresh.current = null; };
  }, [user?.id, mode, prospectId, ownerScopeKey, includeSharedTeam, includeSharedPlanning]);

  useEffect(() => {
    if (!loading && mode === 'dashboard' && window.location.hash === '#prospector-liquidacion') {
      document.getElementById('prospector-liquidacion')?.scrollIntoView({ block: 'start' });
    }
  }, [loading, mode]);

  useEffect(() => {
    if (mode !== 'dashboard' || saving || loading || commissionRequestOpen) return;
    const refresh = () => { void loadWorkspace(true); };
    window.addEventListener('offline-data-refreshed', refresh);
    return () => window.removeEventListener('offline-data-refreshed', refresh);
  }, [user?.id, mode, saving, loading, commissionRequestOpen, ownerScopeKey, includeSharedTeam, includeSharedPlanning]);

  async function loadWorkspace(silent = false) {
    const loadId = ++workspaceLoad.current;
    if (!user?.id) {
      setLoading(false);
      return;
    }

    if (!silent) { workspaceEdited.current = false; setLoading(true); setMessage(''); setLoadError(''); }

    try {
      const [
        cachedProspects,
        cachedFollowups,
        cachedStores,
        cachedSales,
        cachedSaleItems,
        cachedChanges,
        cachedChangeItems,
        cachedProducts,
        cachedInventory,
        cachedRouteData,
        rulesResult,
        paymentsResult,
        latestJourneys,
        cachedTrialVisits,
      ] = await withWorkspaceDeadline(Promise.all([
        getCachedProspects(),
        getCachedProspectFollowups(),
        offlineDb.stores.toArray(),
        offlineDb.sales.toArray(),
        offlineDb.saleItems.toArray(),
        offlineDb.changes.toArray(),
        offlineDb.changeItems.toArray(),
        offlineDb.products.toArray(),
        offlineDb.inventory.toArray(),
        loadCachedProspectistRouteData(user.id),
        Promise.resolve({ data: loadProspectistRules(), remoteAvailable: true }),
        loadProspectistCommissionPaymentsShared(user.id, true),
        getSellerJourneys(user.id),
        offlineDb.visits.where('seller_id').equals(user.id).toArray(),
      ]));

      const prospectRows = ((cachedProspects ?? []) as ProspectRow[]).filter(row => row.prospectist_user_id === user.id);
      if (workspaceLoad.current !== loadId) return;
      setLoadError('');
      setProspects(prospectRows);
      setFollowups(((cachedFollowups ?? []) as FollowupRow[]).filter(row => row.assigned_user_id === user.id));
      const trialDates = await withCombinedTrialDates(cachedTrialVisits as LocalRecord[], user.id);
      if (workspaceLoad.current !== loadId) return;
      const recoverySnapshot = await readRecoverySnapshot(false).catch(() => null);
      setTrialVisits(withRecoveryVisitDates(trialDates, recoverySnapshot?.requests ?? []));
      setStores((cachedStores ?? []) as Record<string, unknown>[]);
      setSales(canonicalCommercialRows((cachedSales ?? []) as LocalRecord[]));
      setSaleItems(canonicalCommercialRows((cachedSaleItems ?? []) as LocalRecord[]));
      setJourneys(latestJourneys);
      setChanges((cachedChanges ?? []) as LocalRecord[]);
      setChangeItems((cachedChangeItems ?? []) as LocalRecord[]);
      setProducts((cachedProducts ?? []) as LocalRecord[]);
      setInventory((cachedInventory ?? []) as LocalRecord[]);
      setProspectistRule(rulesResult.data[user.id] ?? getDefaultProspectistRule(user.id));
      setCommissionPayments(paymentsResult.data);
      setAssignedRoutes(cachedRouteData.routes);
      setAssignedRouteStores(cachedRouteData.routeStores);
      setRouteVisits(cachedRouteData.visits);

      const notices: string[] = [];
      if (cachedRouteData.warning) notices.push(cachedRouteData.warning);
      if (!rulesResult.remoteAvailable) {
        notices.push('No se pudo consultar tu comision. Pide a administracion que revise tu configuracion.');
      } else if (!rulesResult.data[user.id]) {
        notices.push('Tu comision esta pendiente de configuracion por administracion.');
      }
      if (notices.length > 0) setMessage(notices.join(' '));

      setLoading(false);
      if (!silent && navigator.onLine) void refreshWorkspaceInBackground(user.id);
    } catch (error) {
      if (workspaceLoad.current !== loadId) return;
      setLoadError(error instanceof Error ? error.message : 'No fue posible leer los datos guardados de Prospectista.');
    } finally {
      if (workspaceLoad.current === loadId) setLoading(false);
    }
  }

  async function refreshWorkspaceInBackground(userId: string) {
    if (workspaceRefresh.current) return workspaceRefresh.current;
    const loadId = workspaceLoad.current;
    const identity = getSyncIdentity();
    const task = (async () => {
      try {
        if (workspaceLoad.current !== loadId) return;
        assertSyncIdentity(identity);
        await Promise.all([
          refreshRemoteData(userId), loadProspectistRouteData(userId),
          loadProspectistRulesShared([userId]), loadProspectistCommissionPaymentsShared(userId),
        ]);
        if (workspaceLoad.current !== loadId) return;
        assertSyncIdentity(identity);
        if (workspaceEdited.current) return;
        await loadWorkspace(true);
        const publishedLoad = workspaceLoad.current;
        for (const prospect of await getCachedProspects()) {
          if (workspaceLoad.current !== publishedLoad) return;
          assertSyncIdentity(identity);
          if (readString(prospect, ['prospectist_user_id']) === userId) await ensureProspectSaleLink(prospect);
        }
      } catch (error) {
        console.warn('[ProspectorWorkspace] retained local workspace', error);
      }
    })();
    workspaceRefresh.current = task;
    try { await task; } finally { if (workspaceRefresh.current === task) workspaceRefresh.current = null; }
  }

  async function refreshRemoteData(userId: string) {
    if (!navigator.onLine) return;
    const identity = getSyncIdentity();

    try {
      await refreshSellerActivityInBackground([userId], { includeTeam: includeSharedTeam, includePlanning: includeSharedPlanning });
      assertSyncIdentity(identity);
    } catch {
      // Keep local cache as source when remote fetch is unavailable.
    }
  }

  async function loadProspectistRouteData(userId: string): Promise<ProspectRouteData> {
    const identity = getSyncIdentity();
    const active = latestJourney(await getSellerJourneys(userId));
    const combinationDate = active?.status === 'active' ? businessDateKey(active.started_at) : businessDateKey();
    const combination = await readCombinationDay(userId, combinationDate);
    assertSyncIdentity(identity);
    if (combination && (!ownerScope.length || ownerScope.includes(combination.operator_id))) {
      const visits = (await offlineDb.visits.where('seller_id').equals(userId).toArray()) as LocalRecord[];
      assertSyncIdentity(identity);
      return { routes: [{ id: combination.primary_route_id, code: 'RECORRIDO DEL DÍA', name: combination.name,
        owner_operator_id: combination.operator_id, visit_day: weekdayForDate(combination.work_date), combination_id: combination.id, combination_sources: combination.sources }],
        routeStores: combinationProgressStops(combination) as unknown as ProspectRouteStoreRow[], visits };
    }
    const localData = await loadCachedProspectistRouteData(userId);
    if (!navigator.onLine) return localData;

    try {
      const [defaultRoutesResult, assignmentsResult] = await Promise.all([
        applyRouteOwnerScope(
          supabase
            .from('routes')
            .select('id, code, name, visit_day, max_stores, default_seller_id, owner_operator_id')
            .eq('default_seller_id', userId)
            .is('deleted_at', null),
          ownerScope,
        ).order('name'),
        supabase
          .from('route_assignments')
          .select('id, route_id, user_id, assigned_date, is_active, routes(id, code, name, visit_day, max_stores, default_seller_id, owner_operator_id)')
          .eq('user_id', userId)
          .eq('is_active', true)
          .order('assigned_date', { ascending: false }),
      ]);

      if (defaultRoutesResult.error) throw defaultRoutesResult.error;
      if (assignmentsResult.error) throw assignmentsResult.error;

      const defaultRoutes = ((defaultRoutesResult.data ?? []) as ProspectRouteRow[]);
      const assignmentRows = ((assignmentsResult.data ?? []) as LocalRecord[]);
      const assignmentRoutes = assignmentRows
        .map((assignment) => assignment.routes)
        .filter((route): route is ProspectRouteRow => Boolean(route && typeof route === 'object' && (route as ProspectRouteRow).id));
      const routes = dedupeRoutes([...defaultRoutes, ...assignmentRoutes]);
      const routeIds = routes.map((route) => route.id).filter(Boolean);

      if (routeIds.length === 0) {
        assertSyncIdentity(identity);
        await cacheProspectistRouteData(userId, [], [], []);
        return { routes: [], routeStores: [], visits: [] };
      }

      const today = new Date().toISOString().slice(0, 10);
      const cachedAssignments = [
        ...assignmentRows,
        ...defaultRoutes
          .filter((route) => !assignmentRows.some((assignment) => readString(assignment, ['route_id']) === route.id))
          .map((route) => ({
            id: `fixed-route-${route.id}-${userId}`,
            route_id: route.id,
            user_id: userId,
            assigned_date: today,
            is_active: true,
            routes: route,
          })),
      ];

      const [routeStoresResult, visitsResult] = await Promise.all([
        supabase
          .from('route_stores')
          .select('id, route_id, store_id, sequence, is_active, visit_cycle_start_date, stores(*, store_locations(*))')
          .in('route_id', routeIds)
          .eq('is_active', true)
          .order('sequence'),
        supabase
          .from('visits')
          .select('id, route_id, store_id, seller_id, status, arrival_at, departure_at, updated_at, created_at')
          .in('route_id', routeIds)
          .eq('seller_id', userId)
          .is('deleted_at', null),
      ]);

      if (routeStoresResult.error) throw routeStoresResult.error;
      if (visitsResult.error) throw visitsResult.error;

      const routeStores = ((routeStoresResult.data ?? []) as unknown as LocalRecord[]).map((routeStore) => ({
        ...routeStore,
        id: readString(routeStore, ['id']),
        route_id: readString(routeStore, ['route_id']),
        store_id: readString(routeStore, ['store_id']),
        sequence: readNumber(routeStore, ['sequence']),
        is_active: routeStore.is_active === false ? false : true,
        stores: normalizeNestedStore(routeStore.stores),
        routes: routes.find((route) => route.id === readString(routeStore, ['route_id'])) ?? null,
      }));
      const visits = (visitsResult.data ?? []) as LocalRecord[];
      assertSyncIdentity(identity);
      await cacheProspectistRouteData(userId, routes, routeStores, cachedAssignments);

      return { routes, routeStores: await effectiveDailyRouteGroups(routeStores,userId,true), visits };
    } catch {
      return {
        ...localData,
        warning: 'No se pudo actualizar la ruta. Se muestra la ultima copia guardada.',
      };
    }
  }

  async function loadCachedProspectistRouteData(userId: string): Promise<ProspectRouteData> {
    const identity = getSyncIdentity();
    const active = latestJourney(await getSellerJourneys(userId));
    const combinationDate = active?.status === 'active' ? businessDateKey(active.started_at) : businessDateKey();
    const combination = await readCombinationDay(userId, combinationDate, true);
    assertSyncIdentity(identity);
    if (combination && (!ownerScope.length || ownerScope.includes(combination.operator_id))) {
      const visits = (await offlineDb.visits.where('seller_id').equals(userId).toArray()) as LocalRecord[];
      assertSyncIdentity(identity);
      return { routes: [{ id: combination.primary_route_id, code: 'RECORRIDO DEL DÍA', name: combination.name,
        owner_operator_id: combination.operator_id, visit_day: weekdayForDate(combination.work_date), combination_id: combination.id, combination_sources: combination.sources }],
        routeStores: combinationProgressStops(combination) as unknown as ProspectRouteStoreRow[], visits };
    }
    const [routeStops, routeAssignments, visits] = await Promise.all([
      offlineDb.routeStops.toArray().catch(() => []),
      offlineDb.routeAssignments.where('user_id').equals(userId).toArray().catch(() => []),
      offlineDb.visits.where('seller_id').equals(userId).toArray().catch(() => []),
    ]);

    const assignedRouteIds = new Set(routeAssignments.filter((assignment) => assignment.is_active !== false).map((assignment) => String(assignment.route_id ?? '')).filter(Boolean));
    for (const stop of routeStops as LocalRecord[]) {
      const route = stop.routes;
      if (route && typeof route === 'object' && readString(route as LocalRecord, ['default_seller_id']) === userId) {
        const routeId = readString(stop, ['route_id']);
        if (routeId) assignedRouteIds.add(routeId);
      }
    }
    const routeStores = (routeStops as LocalRecord[])
      .filter((stop) => assignedRouteIds.has(readString(stop, ['route_id'])))
      .map((stop) => stop as ProspectRouteStoreRow);
    const routes = dedupeRoutes([
      ...routeAssignments.map((assignment) => assignment.routes).filter((route): route is ProspectRouteRow => Boolean(route && typeof route === 'object' && (route as ProspectRouteRow).id)),
      ...routeStores.map((stop) => stop.routes).filter((route): route is ProspectRouteRow => Boolean(route && typeof route === 'object' && (route as ProspectRouteRow).id)),
    ]);

    return {
      routes,
      routeStores: await effectiveDailyRouteGroups(routeStores,userId,false),
      visits: visits as LocalRecord[],
    };
  }

  async function cacheProspectistRouteData(userId: string, routes: ProspectRouteRow[], routeStores: ProspectRouteStoreRow[], assignments: LocalRecord[]) {
    const now = new Date().toISOString();
    const previousAssignments = await offlineDb.routeAssignments.where('user_id').equals(userId).toArray();
    const previousRouteIds = new Set(previousAssignments.map((assignment) => String(assignment.route_id ?? '')).filter(Boolean));
    const currentRouteIds = new Set(routes.map((route) => route.id).filter(Boolean));
    const routeIdsToReplace = new Set([...previousRouteIds, ...currentRouteIds]);
    const cachedAssignments = assignments
      .filter((assignment) => assignment.id || assignment.route_id)
      .map((assignment) => ({
        ...assignment,
        local_id: String(assignment.id ?? `route-assignment-${assignment.route_id}-${userId}`),
        remote_id: String(assignment.id ?? ''),
        sync_status: 'synced' as const,
        created_offline_at: String(assignment.created_at ?? now),
        updated_offline_at: now,
      }));
    const cachedStops = routeStores
      .filter((routeStore) => routeStore.id || routeStore.store_id)
      .map((routeStore) => ({
        ...routeStore,
        routes: routes.find((route) => route.id === routeStore.route_id) ?? routeStore.routes ?? null,
        local_id: String(routeStore.id ?? `route-store-${routeStore.route_id}-${routeStore.store_id}`),
        remote_id: String(routeStore.id ?? ''),
        sync_status: 'synced' as const,
        created_offline_at: String(routeStore.created_at ?? now),
        updated_offline_at: now,
      }));

    await offlineDb.transaction('rw', offlineDb.routeAssignments, offlineDb.routeStops, async () => {
      await offlineDb.routeAssignments.where('user_id').equals(userId).delete();
      for (const routeId of routeIdsToReplace) {
        await offlineDb.routeStops.where('route_id').equals(routeId).delete();
      }
      if (cachedAssignments.length > 0) await offlineDb.routeAssignments.bulkPut(cachedAssignments);
      if (cachedStops.length > 0) await offlineDb.routeStops.bulkPut(cachedStops);
    });

    const routeStoresWithStores = routeStores
      .map((routeStore) => routeStore.stores)
      .filter((store): store is Record<string, unknown> => Boolean(store && typeof store === 'object' && store.id));
    if (routeStoresWithStores.length > 0) {
      await cacheStoresLocally(routeStoresWithStores);
    }
  }

  async function cacheStoresLocally(rows: Record<string, unknown>[]) {
    const now = new Date().toISOString();
    await offlineDb.stores.bulkPut(
      rows
        .filter((row) => row.id)
        .map((row) => ({
          ...row,
          local_id: String(row.id),
          remote_id: String(row.id),
          sync_status: 'synced' as const,
          created_offline_at: String(row.created_at ?? now),
          updated_offline_at: now,
        })),
    );
  }

  async function handleSubmitNewProspect(forceSave: boolean) {
    if (!user?.id) return;

    setSaving(true);
    try {
      const parsed = ProspectCreateSchema.parse({
        prospectist_user_id: user.id,
        commercial_name: form.commercial_name,
        responsible: form.responsible || null,
        phone: form.phone || null,
        address: form.address || null,
        reference: form.reference || null,
        notes: form.notes || null,
        visit_day: form.visit_day,
        latitude: capturedProspectGps?.latitude ?? null,
        longitude: capturedProspectGps?.longitude ?? null,
        duplicate_flag: false,
      });

      const duplicateMatchesFound = buildProspectDuplicateMatches({
        prospect: parsed,
        prospects,
        stores,
      });

      if (duplicateMatchesFound.length > 0 && !forceSave) {
        setDuplicateMatches(duplicateMatchesFound);
        setMessage('Posible tienda existente. Revisa y confirma si deseas continuar.');
        return;
      }

      const saved = await saveLocalProspect({
        ...parsed,
        status: duplicateMatchesFound.length > 0 ? 'REQUIERE_REVISION' : 'DETECTADO',
        detected_at: new Date().toISOString(),
        suggested_route_id: assignedRoutes.flatMap(route => route.combination_sources
          ? route.combination_sources.map(source => ({ id: source.route_id, visit_day: weekdayForDate(source.source_date) }))
          : [route]).find(route => trialDay(route.visit_day) === trialDay(form.visit_day))?.id ?? null,
        duplicate_flag: duplicateMatchesFound.length > 0,
        duplicate_reason: duplicateMatchesFound.map((match) => `${match.reason}: ${match.label}`).join(' | ') || null,
      });

      setForm(emptyForm);
      setCapturedProspectGps(null);
      setDuplicateMatches([]);
      setMessage(capturedProspectGps
        ? 'Prospecto guardado con ubicacion GPS.'
        : 'Prospecto guardado sin GPS. Puedes registrar la ubicacion en una nueva visita.');
      setProspects((current) => [saved as ProspectRow, ...current.filter((item) => getProspectId(item) !== getProspectId(saved as ProspectRow))]);
      await handleOpenFirstSale(saved as ProspectRow);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No fue posible guardar el prospecto');
    } finally {
      setSaving(false);
    }
  }

  async function handleCaptureProspectGps() {
    setCapturingGps(true);
    setProspectGpsMessage('Buscando tu ubicacion...');
    try {
      const position = await getCurrentPosition();
      setCapturedProspectGps(position);
      setProspectGpsMessage(position.accuracy ? `Ubicacion lista · precision aproximada ${Math.round(position.accuracy)} m.` : 'Ubicacion GPS capturada.');
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? Number(error.code) : 0;
      setCapturedProspectGps(null);
      setProspectGpsMessage(code === 1
        ? 'Permite el acceso a la ubicacion en tu navegador e intenta de nuevo.'
        : 'No se pudo obtener el GPS. Verifica la señal y vuelve a intentarlo.');
    } finally {
      setCapturingGps(false);
    }
  }

  async function handleRegisterFirstVisit(prospect: ProspectRow) {
    setSaving(true);
    try {
      let gps: { latitude: number; longitude: number } | null = null;
      try {
        gps = await getCurrentPosition();
      } catch {
        gps = null;
      }

      await saveLocalProspect({
        ...prospect,
        first_visit_at: new Date().toISOString(),
        status: ['EN_PRUEBA', 'ESPERA_RUTA', 'CONSOLIDADO'].includes(String(prospect.status ?? ''))
          ? prospect.status
          : String(prospect.status ?? '') === 'REQUIERE_REVISION' ? 'REQUIERE_REVISION' : 'PRIMERA_VISITA',
        latitude: gps?.latitude ?? prospect.latitude ?? null,
        longitude: gps?.longitude ?? prospect.longitude ?? null,
      });
      await loadWorkspace();
    } finally {
      setSaving(false);
    }
  }

  async function handleOpenFirstSale(prospect: ProspectRow) {
    if (!user?.id) return;
    if (prospect.status === 'EN_PRUEBA') { navigate('/ruta'); return; }

    setSaving(true);
    try {
      const storeId = prospect.store_id ? String(prospect.store_id) : await createStoreFromProspect(prospect);
      if (!storeId) {
        setMessage('No fue posible preparar la tienda para venta.');
        return;
      }

      await saveLocalProspect({
        ...prospect,
        store_id: storeId,
        status: prospect.first_sale_id ? prospect.status : 'EN_SEGUIMIENTO',
      });

      navigate(`/visit/${storeId}?returnTo=/prospectos/${getProspectId(prospect)}&prospectId=${getProspectId(prospect)}`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No fue posible abrir la venta');
      navigate(`/prospectos/${getProspectId(prospect)}`);
    } finally {
      setSaving(false);
    }
  }

  async function createStoreFromProspect(prospect: ProspectRow) {
    if (!navigator.onLine) {
      throw new Error('Debes estar en linea para convertir el prospecto en tienda.');
    }

    const owner = getRequiredStoreOwnerId({ currentMembership, currentOperator, operatorContext });
    if (!owner.ownerId) {
      throw new Error(owner.error ?? 'No se encontro un operador activo para asignar la tienda.');
    }

    const fallbackName = String(prospect.commercial_name ?? 'Prospecto');
    const code = `PR-${getProspectId(prospect).slice(0, 8).toUpperCase()}`;
    const { data, error } = await supabase
      .from('stores')
      .insert({
        code,
        name: fallbackName,
        commercial_name: fallbackName,
        legal_name: fallbackName,
        responsible: prospect.responsible ?? null,
        phone: prospect.phone ?? null,
        address: prospect.address ?? null,
        reference: prospect.reference ?? null,
        operative_status: 'activa',
        commercial_status: 'trial',
        priority: 3,
        owner_operator_id: owner.ownerId,
      })
      .select('*')
      .single();

    if (error) throw error;
    if (!data?.id) throw new Error('No fue posible crear la tienda.');

    // GPS is copied atomically by the linked-prospect trigger during normal Sync.

    await offlineDb.stores.put({
      ...data,
      store_locations: prospect.latitude != null && prospect.longitude != null
        && Number.isFinite(Number(prospect.latitude)) && Number.isFinite(Number(prospect.longitude))
        && Math.abs(Number(prospect.latitude)) <= 90 && Math.abs(Number(prospect.longitude)) <= 180
        ? [{latitude:Number(prospect.latitude),longitude:Number(prospect.longitude),is_primary:true}] : [],
      local_id: String(data.id),
      remote_id: String(data.id),
      sync_status: 'synced',
      created_offline_at: new Date().toISOString(),
      updated_offline_at: new Date().toISOString(),
    } as any);

    return String(data.id);
  }

  async function ensureProspectSaleLink(prospect: ProspectRow) {
    if (!prospect.store_id || prospect.status === 'CONSOLIDADO' || (prospect.first_sale_id && prospect.trial_started_at && prospect.trial_ends_at)) return;

    const id = getProspectId(prospect);
    const localSales = (await offlineDb.sales.where('store_id').equals(String(prospect.store_id)).toArray().catch(() => []))
      .filter((sale) => String(sale.seller_id ?? '') === user?.id);
    const payments: Record<string, unknown>[] = await offlineDb.payments.toArray().catch(() => []);

    let remoteSales: Record<string, unknown>[] = [];
    if (navigator.onLine) {
      const { data } = await supabase.from('sales').select('*').eq('store_id', String(prospect.store_id)).eq('seller_id', user!.id).is('deleted_at', null).order('created_at', { ascending: true });
      remoteSales = (data ?? []) as Record<string, unknown>[];
      const visitIds = [...new Set([...remoteSales, ...localSales].map((sale) => String(sale.visit_id ?? '')).filter(Boolean))];
      if (visitIds.length > 0) {
        const { data: remotePayments } = await supabase.from('payments').select('*').in('visit_id', visitIds).is('deleted_at', null);
        payments.push(...(remotePayments ?? []));
      }
    }

    const candidateSale = [...remoteSales, ...localSales]
      .filter((sale) => Number(sale.total ?? 0) > 0 && String(sale.status ?? '').toLowerCase() !== 'cancelada'
        && (String(sale.status ?? '').toLowerCase() === 'cobrada'
          || payments.some((payment) => payment.visit_id === sale.visit_id && sale.visit_id
            && !payment.deleted_at && ['registrado', 'capturado'].includes(String(payment.status ?? '').toLowerCase())
            && Number(payment.amount ?? 0) >= Number(sale.total))))
      .sort((left, right) => String(left.created_at ?? '').localeCompare(String(right.created_at ?? '')))[0] ?? null;

    if (!candidateSale && !prospect.first_sale_id) return;

    const firstSaleId = String(candidateSale?.id ?? candidateSale?.local_id ?? prospect.first_sale_id ?? '');
    const firstSaleAt = String(candidateSale?.sold_at ?? candidateSale?.created_at ?? prospect.first_sale_at ?? new Date().toISOString());

    const schedule = trialSchedule({ ...prospect, first_sale_at: firstSaleAt, trial_started_at: firstSaleAt });
    if (!schedule.firstDue || !schedule.end) throw new Error('Asigna un dia de visita antes de iniciar la prueba.');
    const trialEndsAt = schedule.end + 'T12:00:00-06:00';
    const followupDueAt = schedule.firstDue + 'T12:00:00-06:00';
    if (navigator.onLine && prospect.store_id) {
      const { error: storeError } = await supabase.from('stores').update({ commercial_status: 'trial' }).eq('id', String(prospect.store_id));
      if (storeError) setMessage(`Primera venta registrada, pero no se pudo marcar la tienda como prueba: ${storeError.message}`);
    }
    const trialProspect = await saveLocalProspect({
      ...prospect,
      first_sale_id: firstSaleId,
      first_sale_at: firstSaleAt,
      trial_started_at: firstSaleAt,
      trial_ends_at: trialEndsAt,
      follow_up_due_at: followupDueAt,
      status: 'EN_PRUEBA',
    });
    setProspects((current) => current.map((item) => getProspectId(item) === id ? trialProspect as ProspectRow : item));
    setMessage(`Prueba de cuatro semanas iniciada. Siguiente visita: ${formatDayLabel(prospect.visit_day)} ${formatDate(followupDueAt)}.`);

    const existing = await getCachedFollowupsByProspectId(id);
    if (!existing.some((item) => String(item.status ?? '') === 'PENDIENTE')) {
      await saveLocalProspectFollowup({
        prospect_id: id,
        assigned_user_id: user?.id,
        due_at: followupDueAt,
        status: 'PENDIENTE',
        observations: 'Seguimiento automatico posterior a primera venta.',
      });
    }
  }

  async function handleFollowupAction(followup: FollowupRow, nextStatus: 'REALIZADO' | 'REPROGRAMADO' | 'CANCELADO') {
    setSaving(true);
    try {
      const prospect = prospects.find((item) => getProspectId(item) === String(followup.prospect_id ?? ''));
      if (prospect?.status === 'EN_PRUEBA') {
        setMessage('El seguimiento de prueba se completa cerrando la visita de la tienda en su dia asignado.');
        return;
      }
      await saveLocalProspectFollowup({
        ...followup,
        status: nextStatus,
        observations: followupNotes || followup.observations || null,
        rescheduled_for: nextStatus === 'REPROGRAMADO' ? addDaysIso(String(followup.due_at ?? new Date().toISOString()), DEFAULT_SECOND_VISIT_DAYS) : followup.rescheduled_for ?? null,
      });

      if (nextStatus === 'REALIZADO' && prospect) {
        await saveLocalProspect({
          ...prospect,
          second_visit_at: new Date().toISOString(),
          status: prospect.status === 'EN_PRUEBA' || prospect.status === 'ESPERA_RUTA'
            ? prospect.status
            : prospect.store_id && prospect.status === 'CONSOLIDADO' ? 'CONSOLIDADO' : 'SEGUNDA_VISITA_REALIZADA',
        });
      }

      setFollowupNotes('');
      await loadWorkspace();
    } finally {
      setSaving(false);
    }
  }

  async function handleTrialDecision(prospect: ProspectRow, decision: 'keep' | 'seller') {
    if (saving || !user) return;
    if (!navigator.onLine) { setMessage('Conectate para confirmar la decision. La prueba permanece sin cambios.'); return; }
    const identity = getSyncIdentity();
    setSaving(true);
    try {
      await withWorkspaceDeadline(processSyncQueue());
      assertSyncIdentity(identity);
      const { data, error } = await withWorkspaceDeadline(Promise.resolve(supabase.rpc('decide_prospect_trial', { p_prospect_id: getProspectId(prospect), p_decision: decision })));
      if (error) throw error;
      assertSyncIdentity(identity);
      if (!data || data.id !== getProspectId(prospect) || data.trial_decision !== decision) throw new Error('No se recibio la confirmacion. Actualiza antes de continuar.');
      await cacheRemoteProspects([data]);
      assertSyncIdentity(identity);
      setProspects(current => current.map(row => getProspectId(row) === data.id ? data as ProspectRow : row));
      setMessage(decision === 'keep' ? 'Tienda incorporada a tu ruta del dia asignado.' : 'Tienda enviada a administracion: Asignar a vendedor.');
    } catch (error) {
      setMessage(error && typeof error === 'object' && 'message' in error ? String(error.message) : 'No se pudo confirmar. Actualiza y vuelve a intentarlo.');
    } finally { setSaving(false); }
  }

  async function handleMarkLost(prospect: ProspectRow) {
    setSaving(true);
    try {
      await saveLocalProspect({
        ...prospect,
        status: 'PERDIDO',
        lost_reason: lostReason.trim() || 'No especificado',
      });
      setLostReason('');
      await loadWorkspace();
    } finally {
      setSaving(false);
    }
  }

  async function handleRequestCommissionPayment() {
    if (!user?.id) return;
    if (!compensation.ready) { setMessage('Confirma el saldo de comisiones antes de solicitar el pago.'); return; }

    const amountText = commissionRequestAmount.trim().replace(',', '.');
    const amount = amountText ? Number(amountText) : pendingCommission;
    if (!Number.isFinite(amount) || amount <= 0) {
      setMessage('No hay comision pendiente para solicitar.');
      return;
    }
    if (amount > pendingCommission) {
      setMessage(`Solo puedes solicitar hasta ${formatCurrency(pendingCommission)} de comision pendiente.`);
      return;
    }

    const result = await saveProspectistCommissionPaymentShared({
      userId: user.id,
      requestedAmount: amount,
      paidAmount: 0,
      note: commissionRequestNote.trim() || 'Solicitud de pago de comision desde panel prospectista.',
    });
    const saved = result.data;

    if (!saved) {
      setMessage('No se pudo registrar la solicitud en este dispositivo.');
      return;
    }

    setCommissionPayments((current) => [saved, ...current]);
    setCommissionRequestAmount('');
    setCommissionRequestNote('');
    setCommissionRequestOpen(false);
    setMessage(result.remoteAvailable ? 'Solicitud de comision enviada a administracion.' : result.message ?? 'Solicitud de comision registrada en este dispositivo.');
  }

  const selectedFollowup = followups.find((item) => getFollowupId(item) === selectedFollowupId) ?? null;

  async function handleFinishJourney() {
    if (!user?.id || selectedJourney?.status !== 'active') throw new Error('La jornada cambió. Actualiza Mi día antes de cerrarla.');
    if (saving) throw new Error('Espera a que termine el guardado actual y vuelve a intentar.');
    setSaving(true);
    try {
      await finishJourneyWithClosure(user.id, selectedJourney.id ?? '', selectedJourney.operator_id ?? '');
      void processSyncQueue();
      await loadWorkspace(true);
      return true;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No se pudo terminar la jornada.'); throw error;
    } finally { setSaving(false); }
  }

  async function handleBeginJourney() {
    if (!user?.id || saving) return false;
    setSaving(true);
    try {
      if (!primaryRoute) throw new Error('Sin ruta seleccionada para hoy. Solicita a Administración que revise la asignación.');
      await beginSellerJourney(user.id, primaryRoute.owner_operator_id ?? ownerScope[0] ?? null, primaryRoute.id);
      await processSyncQueue();
      await loadWorkspace();
      return true;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No se pudo comenzar la jornada.'); throw error;
    } finally { setSaving(false); }
  }

  return (
    <div style={pageStyle} onChangeCapture={() => { workspaceEdited.current = true; }}>
      <div style={shellStyle}>
        {!loading && !loadError && mode === 'dashboard' && isPreviousBusinessDayActive(selectedJourney) && selectedJourney ? (
          <PreviousJourneyNotice startedAt={selectedJourney.started_at} disabled={saving} onReview={() => {
            document.getElementById('prospector-liquidacion')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }} />
        ) : null}
        {mode === 'dashboard' ? (
        <header id="prospector-comisiones" className="prospector-workspace-hero" style={heroStyle}>
          <div className="prospector-workspace-intro" style={{ display: 'grid', gap: '10px' }}>
            <p style={kickerStyle}>Tu jornada</p>
            <h1 style={{ margin: 0, fontSize: '32px', lineHeight: 1.05 }}>Hola, {prospectistFirstName}</h1>
            <p style={{ margin: 0, maxWidth: '760px', color: '#4b5563' }}>
              {loading || loadError ? 'Jornada pendiente de lectura.' : selectedJourney ? `Jornada del ${formatDate(selectedJourney.started_at)} · ${selectedJourney.status === 'active' ? 'En curso' : 'Terminada'}` : 'Sin jornada iniciada.'}
            </p>
            {message ? <div style={messageStyle}>{message}</div> : null}
          </div>
          {!loading && !loadError ? <div className="prospector-workspace-stats" style={welcomeStatsStyle}>
            <div style={commissionSummaryStyle}>
              <div style={{ display: 'grid', gap: '4px' }}>
                <span style={metricTitleStyle}>Comisión de la jornada</span>
                <strong style={metricValueStyle}>{formatCurrency(dailyIntelligence.commissionAmount)}</strong>
                <span style={commissionPendingTextStyle}>Comisiones esta semana: {compensation.account ? formatCurrency(compensation.account.weeklyGenerated) : 'Por confirmar'}</span>
                <span style={commissionPendingTextStyle}>Apoyo del lunes: {compensation.account ? formatCurrency(compensation.account.weeklySupport) : 'Por confirmar'}</span>
                <span style={commissionPendingTextStyle}>{compensation.account ? formatCurrency(pendingCommission) : 'Saldo por confirmar'} pendiente de pago</span>
                {compensation.error && <span role="status">{compensation.error}</span>}
              </div>
              <button type="button" style={commissionToggleStyle} aria-expanded={commissionsOpen} aria-controls="prospector-comisiones-detalle" onClick={() => setCommissionsOpen((open) => !open)}>
                {commissionsOpen ? 'Ocultar pagos y solicitud' : 'Ver pagos y solicitar pago'}
              </button>
            </div>
          </div> : null}
          {!loading && !loadError && commissionsOpen ? (
            <div id="prospector-comisiones-detalle" style={commissionDetailsStyle}>
              <div style={commissionDetailsHeadingStyle}>
                <strong>Tu semana</strong>
                <span>Lunes a domingo · Revision de pagos el sabado a las 14:00</span>
              </div>
              <div style={commissionMetricsStyle}>
                <SmallStat label="Generada esta semana" value={compensation.account ? formatCurrency(compensation.account.weeklyGenerated) : 'Por confirmar'} />
                <SmallStat label="Pagada esta semana" value={compensation.account ? formatCurrency(compensation.account.weeklyPaid) : 'Por confirmar'} />
                <SmallStat label="Saldo pendiente" value={compensation.account ? formatCurrency(pendingCommission) : 'Por confirmar'} />
              </div>
              <ItemList
                items={weeklyCommissionPayments.map((payment) => ({
                  key: payment.id,
                  title: Number(payment.paidAmount) > 0 ? `Pago ${formatCurrency(payment.paidAmount)}` : `Solicitud ${formatCurrency(payment.requestedAmount)}`,
                  subtitle: [formatDate(payment.createdAt), payment.note || (Number(payment.paidAmount) > 0 ? 'Pago de comision' : 'Solicitud de pago')].join(' · '),
                  badge: Number(payment.paidAmount) > 0 ? 'Pagado' : 'Pendiente',
                }))}
                emptyText="Aun no hay solicitudes ni pagos esta semana."
              />
              <div style={requestPaymentActionStyle}>
                <div>
                  <strong>¿Quieres recibir tu comisión?</strong>
                  <span>Disponible para solicitar: {formatCurrency(pendingCommission)}</span>
                </div>
                <button type="button" disabled={!compensation.ready || pendingCommission<=0} style={commissionToggleStyle} aria-expanded={commissionRequestOpen} onClick={() => setCommissionRequestOpen((open) => !open)}>
                  {commissionRequestOpen ? 'Cancelar solicitud' : 'Solicitar pago'}
                </button>
              </div>
              {compensation.account && compensation.data && <CommissionHistory account={compensation.account} at={compensation.data.snapshotAt}/>}
              {commissionRequestOpen ? (
                <div style={requestPaymentFormStyle}>
                  {pendingCommission <= 0 ? (
                    <p style={noCommissionBalanceStyle}>Aun no tienes comision disponible para solicitar. Cuando se registre una venta con tu regla, aqui podras pedir todo o una parte.</p>
                  ) : null}
                  <div style={formGridStyle}>
                    <Field label={`Cuanto quieres solicitar · max. ${formatCurrency(pendingCommission)}`} value={commissionRequestAmount} onChange={setCommissionRequestAmount} inputMode="decimal" />
                    <Field label="Nota (opcional)" value={commissionRequestNote} onChange={setCommissionRequestNote} fullWidth />
                  </div>
                  <ActionRow>
                    <ActionButton onClick={() => void handleRequestCommissionPayment()} disabled={saving || pendingCommission <= 0}>Confirmar solicitud</ActionButton>
                  </ActionRow>
                  <p style={helperTextStyle}>La solicitud queda registrada para aclaraciones; administracion conserva el historial completo.</p>
                </div>
              ) : null}
            </div>
          ) : null}
        </header>
        ) : null}

        {loading ? <section style={panelStyle}>Cargando Prospectista...</section> : null}
        {!loading && loadError ? <section role="alert" style={panelStyle}>
          <p style={{ marginTop: 0 }}>{loadError}</p>
          <ActionRow>
            <ActionButton disabled={saving} onClick={() => void loadWorkspace()}><RefreshCw size={18} aria-hidden="true" /> Reintentar</ActionButton>
            <ActionButton onClick={() => navigate('/sync')}>Abrir Sync</ActionButton>
          </ActionRow>
        </section> : null}

        {mode === 'dashboard' && !loading && !loadError ? (
          <div style={{ display: 'grid', gap: '16px' }}>
            <RecoveryBoard compact sellerId={user?.id} onSnapshot={snapshot=>setTrialVisits(current=>withRecoveryVisitDates(current,snapshot.requests))}/>
            <section className="prospector-module-nav" style={moduleNavStyle}>
              <ModuleLink icon={<Route size={19} />} label="Rutas" target="prospector-rutas" />
              <ModuleLink icon={<ClipboardList size={19} />} label="Prospectos" target="prospector-prospectos" />
              <ModuleLink icon={<ShoppingBag size={19} />} label="Ventas de jornada" target="prospector-ventas" />
              <ModuleLink icon={<Wallet size={19} />} label="Liquidación" target="prospector-liquidacion" />
            </section>

            <section id="prospector-rutas" style={gridStyle}>
              <Panel title="Mis rutas asignadas">
                {routeSummaries.length === 0 ? <p style={helperTextStyle}>Cuando administración te asigne rutas, aquí aparecerán sus tiendas, capacidad y avance.</p> : null}
                <div style={{ display: 'grid', gap: '10px' }}>
                  {routeSummaries.map(({ route, stops, visited, pending, capacity }) => {
                    const isOpen = openRouteIds.includes(route.id);
                    const routeStops = stops.map((stop) => {
                      const store = stop.stores ?? storesById.get(stop.store_id);
                      const location = getPrimaryStoreLocation(store);
                      const wasVisited = todaySoldStoreIds.has(stop.store_id)
                        || routeVisits.some((visit) => readString(visit, ['route_id', 'routeId']) === route.id
                          && readString(visit, ['store_id', 'storeId']) === stop.store_id
                          && isSameDay(readFirstDate(visit, ['closed_at', 'updated_at', 'created_at']), new Date()));
                      return {
                        key: `route-${String(stop.id ?? stop.store_id)}`,
                        title: String(store?.name ?? store?.commercial_name ?? 'Tienda de ruta'),
                        address: String(location?.address ?? store?.address ?? 'Sin dirección'),
                        reference: String(location?.reference ?? store?.reference ?? 'Sin referencia'),
                        visited: wasVisited,
                        badge: wasVisited ? 'Visitada en jornada' : 'Pendiente',
                      };
                    });
                    return (
                      <div key={route.id} style={routeSummaryCardStyle}>
                        <button type="button" style={routeDisclosureStyle} aria-expanded={isOpen} onClick={() => setOpenRouteIds((ids) => isOpen ? ids.filter((id) => id !== route.id) : [...ids, route.id])}>
                          <span style={{ display: 'grid', gap: '5px', textAlign: 'left' }}>
                            <strong style={{ fontSize: '17px' }}>{route.name ?? route.code ?? 'Ruta asignada'}</strong>
                            {stops.some((stop) => stop.daily_order_date) && <span style={{ color: '#0f766e', fontSize: '14px' }}>Orden temporal compartido · {String(stops.find((stop) => stop.daily_order_date)?.daily_order_date)}</span>}
                            <span style={{ color: '#64748b', fontSize: '14px' }}>{[route.code, route.visit_day ? `Día ${formatDayLabel(route.visit_day)}` : null].filter(Boolean).join(' · ')}</span>
                            <span style={{ color: '#334155', fontSize: '14px' }}>{stops.length} tiendas · Capacidad {stops.length}/{capacity ?? 'sin límite'} · {visited} visitadas · {pending} pendientes</span>
                          </span>
                          <span style={routeDisclosureActionStyle}>{isOpen ? 'Ocultar tiendas' : `Ver ${stops.length} tiendas`}</span>
                        </button>
                        {isOpen ? <ProspectRouteStopList items={routeStops} /> : null}
                      </div>
                    );
                  })}
                </div>
              </Panel>
            </section>

            <section id="prospector-prospectos" style={gridStyle}>
              {firstSalePendingProspects.length > 0 ? (
                <Panel title={`Primera venta pendiente · ${firstSalePendingProspects.length}`}>
                  <ItemList items={firstSalePendingProspects.map((prospect) => ({
                    key: getProspectId(prospect),
                    title: String(prospect.commercial_name ?? 'Prospecto'),
                    subtitle: [prospect.address, prospect.phone].filter(Boolean).join(' · '),
                    badge: 'Continuar primera venta',
                    onClick: () => { if (!saving) void handleOpenFirstSale(prospect); },
                  }))} emptyText="" />
                </Panel>
              ) : null}
              <Panel title={`Seguimientos de hoy · ${todayTrialProspects.length}`}>
                <ItemList
                  items={todayTrialProspects.map((prospect) => ({
                    key: getProspectId(prospect),
                    title: String(prospect.commercial_name ?? 'Prospecto'),
                    subtitle: [prospect.visit_day ? `Visita ${formatDayLabel(prospect.visit_day)}` : null, prospect.phone, prospect.address].filter(Boolean).join(' · '),
                    badge: formatProspectStatus(prospect.status),
                    onClick: () => navigate(`/prospectos/${getProspectId(prospect)}`),
                  }))}
                  emptyText="No hay seguimientos de prueba para hoy."
                />
                <div style={{ marginTop: '12px' }}>
                  <ActionRow><ActionButton onClick={() => navigate('/prospectos/nuevo')}>Registrar prospecto</ActionButton></ActionRow>
                </div>
              </Panel>
              {readyTrialProspects.length > 0 && <Panel title="Evaluacion de tiendas en prueba">
                {readyTrialProspects.map(prospect => {
                  const metrics = trialPurchaseMetrics(prospect, sales, saleItems, trialVisits);
                  return <section key={getProspectId(prospect)} style={{ borderBottom: '1px solid #e2e8f0', padding: '16px 0' }}>
                    <h3>{String(prospect.commercial_name ?? prospect.name ?? 'Tienda')}</h3>
                    <p>{formatDayLabel(prospect.visit_day)} · Dos seguimientos completados</p>
                    <p>Compra promedio: <strong>{metrics.averageUnits === null ? 'Sin compras confirmadas' : `${metrics.averageUnits} piezas`}</strong></p>
                    <p>Crecimiento observado: <strong>{metrics.growthPercent === null ? 'Datos insuficientes' : `${metrics.growthPercent}%`}</strong></p>
                    <ActionRow>
                      <ActionButton onClick={() => void handleTrialDecision(prospect, 'keep')} disabled={saving}>Mantener en mi ruta</ActionButton>
                      <ActionButton onClick={() => void handleTrialDecision(prospect, 'seller')} disabled={saving}>Pasar a vendedor</ActionButton>
                    </ActionRow>
                  </section>;
                })}
              </Panel>}
            </section>

            <section id="prospector-ventas" style={gridStyle}>
              <Panel title="Ventas de la jornada">
                <div style={summaryGridStyle}>
                  <SmallStat label="Total vendido" value={formatCurrency(dailyIntelligence.salesAmount)} />
                  <SmallStat label="Piezas vendidas" value={dailyIntelligence.piecesSold} />
                  <SmallStat label="Ventas registradas" value={dailyIntelligence.salesCount} />
                </div>
                <ItemList
                  items={dailySales.map((sale) => {
                    const saleIds = new Set(getRecordAliases(sale));
                    const items = dailySaleItems.filter((item) => saleIds.has(readString(item, ['sale_id', 'saleId'])));
                    const store = storesById.get(readString(sale, ['store_id', 'storeId']));
                    return {
                      key: getRecordId(sale),
                      title: String(store?.name ?? store?.commercial_name ?? 'Venta registrada'),
                      subtitle: `${formatDateTime(readFirstDate(sale, ['sold_at', 'created_at', 'updated_at']))} · ${items.reduce((sum, item) => sum + Math.max(0, readNumber(item, ['quantity', 'qty', 'units'])), 0)} piezas`,
                      badge: formatCurrency(readNumber(sale, ['total', 'amount', 'total_amount'])),
                    };
                  })}
                  emptyText="Aún no hay ventas registradas en esta jornada."
                />
              </Panel>
            </section>

            <section id="prospector-liquidacion" style={gridStyle}>
              <Panel title="Resumen y liquidación de la jornada">
                <div style={liquidationAmountStyle}>
                  <span style={metricTitleStyle}>Estimado por entregar a MATCA</span>
                  <strong style={liquidationAmountValueStyle}>{formatCurrency(dailyMatcaDue)}</strong>
                  <span style={{ color: '#64748b', fontSize: '13px' }}>Venta menos comisión de esta jornada. Los pagos de comisión y el apoyo se registran por separado.</span>
                </div>
                <div style={{ ...summaryGridStyle, marginTop: '12px' }}>
                  <SmallStat label="Vendido en jornada" value={formatCurrency(dailyIntelligence.salesAmount)} />
                  <SmallStat label="Comisión de jornada" value={formatCurrency(dailyIntelligence.commissionAmount)} />
                  <SmallStat label="Ruta" value={`${routeCapacity.used} tiendas · ${routeCapacity.pending} pendientes`} />
                  <SmallStat label="Cambios recibidos / entregados" value={`${dailyChangeSummary.received} / ${dailyChangeSummary.delivered} piezas`} />
                </div>
                {user && <JourneyControlPanel sellerId={user.id} operatorId={selectedJourney?.operator_id ?? primaryRoute?.owner_operator_id ?? ownerScope[0]} journey={selectedJourney}
                  pendingStores={routeCapacity.pending} onChanged={()=>void loadWorkspace(true)} onStart={handleBeginJourney} onFinish={handleFinishJourney}
                  renderFinishReview={selectedJourney?.route_id && selectedJourney.operator_id ? controls => <JourneyRecoveryPanel
                    sellerId={user.id} operatorId={String(selectedJourney.operator_id)} routeId={String(selectedJourney.route_id)}
                    sourceDate={businessDateKey(String(selectedJourney.started_at))} finish={controls} /> : undefined}/>}

              </Panel>
            </section>
          </div>
        ) : null}

        {mode === 'new' && !loading && !loadError ? (
          <section style={panelStyle}>
            <p style={kickerStyle}>Nuevo prospecto</p>
            <h2 style={{ marginTop: 0 }}>Alta rapida</h2>

            <div style={formGridStyle}>
              <Field label="Nombre comercial" value={form.commercial_name} onChange={(value) => setForm((current) => ({ ...current, commercial_name: value }))} />
              <Field label="Responsable" value={form.responsible} onChange={(value) => setForm((current) => ({ ...current, responsible: value }))} />
              <Field label="Telefono" value={form.phone} onChange={(value) => setForm((current) => ({ ...current, phone: value }))} />
              <Field label="Direccion" value={form.address} onChange={(value) => setForm((current) => ({ ...current, address: value }))} fullWidth />
              <Field label="Referencia" value={form.reference} onChange={(value) => setForm((current) => ({ ...current, reference: value }))} fullWidth />
              <label style={{ display: 'grid', gap: '7px' }}>
                <span>Día para visitar este prospecto</span>
                <select value={form.visit_day} onChange={(event) => setForm((current) => ({ ...current, visit_day: event.target.value }))} style={inputStyle}>
                  {['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'].map((day) => <option key={day} value={day}>{day[0].toUpperCase() + day.slice(1)}</option>)}
                </select>
              </label>
              <Field label="Observaciones" value={form.notes} onChange={(value) => setForm((current) => ({ ...current, notes: value }))} multiline fullWidth />
            </div>

            <div className="prospector-gps-capture" style={gpsCapturePanelStyle}>
              <div style={gpsCaptureIconStyle}><MapPin size={21} /></div>
              <div style={{ display: 'grid', gap: '4px', minWidth: 0 }}>
                <strong>{capturedProspectGps ? 'Ubicacion capturada' : 'Ubicacion del prospecto'}</strong>
                <span>{prospectGpsMessage || 'Guarda el punto GPS para ubicarlo en el mapa cuando se convierta en tienda.'}</span>
                {capturedProspectGps ? <small>{capturedProspectGps.latitude.toFixed(6)}, {capturedProspectGps.longitude.toFixed(6)}</small> : null}
              </div>
              <button className="prospector-gps-capture-button" type="button" style={gpsCaptureButtonStyle} onClick={() => void handleCaptureProspectGps()} disabled={capturingGps || saving}>
                <MapPin size={17} />
                {capturingGps ? 'Buscando...' : capturedProspectGps ? 'Actualizar GPS' : 'Capturar GPS'}
              </button>
            </div>

            <ActionRow>
              <ActionButton onClick={() => void handleSubmitNewProspect(false)} disabled={saving || !form.commercial_name.trim()}>
                Guardar prospecto
              </ActionButton>
              <ActionButton onClick={() => navigate('/prospectos')}>Volver</ActionButton>
            </ActionRow>

            {duplicateMatches.length > 0 ? (
              <div style={warningStyle}>
                <strong>Posible tienda existente</strong>
                <ul style={{ margin: '10px 0 0', paddingLeft: '20px' }}>
                  {duplicateMatches.map((match) => (
                    <li key={`${match.reason}:${match.label}`}>
                      {match.reason}: {match.label}
                      {match.distanceMeters ? ` · ${Math.round(match.distanceMeters)} m` : ''}
                    </li>
                  ))}
                </ul>
                <ActionRow>
                  <ActionButton onClick={() => setDuplicateMatches([])}>Cancelar</ActionButton>
                  <ActionButton onClick={() => void handleSubmitNewProspect(true)} disabled={saving}>Guardar igualmente</ActionButton>
                </ActionRow>
              </div>
            ) : null}
          </section>
        ) : null}

        {mode === 'detail' && !loading && !loadError && selectedProspect ? (
          <section style={gridStyle}>
            <Panel title={String(selectedProspect.commercial_name ?? 'Prospecto')}>
              <div style={summaryGridStyle}>
                <SmallStat label="Estado" value={String(selectedProspect.status ?? 'DETECTADO')} />
                <SmallStat label="Primera visita" value={selectedProspect.first_visit_at ? formatDate(selectedProspect.first_visit_at) : 'Pendiente'} />
                <SmallStat label="Primera venta" value={selectedProspect.first_sale_at ? formatDate(selectedProspect.first_sale_at) : 'Pendiente'} />
                <SmallStat label="Siguiente seguimiento" value={selectedProspect.status === 'EN_PRUEBA'
                  ? trialSchedule(selectedProspect, trialVisits).nextDue ?? 'Pendiente de evaluacion'
                  : selectedProspect.follow_up_due_at ? formatDate(selectedProspect.follow_up_due_at) : 'Pendiente'} />
                <SmallStat
                  label="Incorporacion a ruta"
                  value={getProspectRouteGrowthLabel(selectedProspect, assignedRoutes, assignedRouteStores)}
                />
              </div>

              <div style={{ marginTop: '14px', display: 'grid', gap: '6px', color: '#374151' }}>
                <div><strong>Responsable:</strong> {String(selectedProspect.responsible ?? 'Sin dato')}</div>
                <div><strong>Telefono:</strong> {String(selectedProspect.phone ?? 'Sin dato')}</div>
                <div><strong>Direccion:</strong> {String(selectedProspect.address ?? 'Sin dato')}</div>
                <div><strong>Referencia:</strong> {String(selectedProspect.reference ?? 'Sin dato')}</div>
                <div><strong>Notas:</strong> {String(selectedProspect.notes ?? 'Sin dato')}</div>
              </div>

              <Field label="Motivo perdido" value={lostReason} onChange={setLostReason} fullWidth />

              <ActionRow>
                {!selectedProspect.first_sale_id && <ActionButton onClick={() => void handleRegisterFirstVisit(selectedProspect)} disabled={saving}>Registrar primera visita</ActionButton>}
                {(!selectedProspect.first_sale_id || trialSchedule(selectedProspect, trialVisits).dueToday) && <ActionButton onClick={() => void handleOpenFirstSale(selectedProspect)} disabled={saving}>{selectedProspect.first_sale_id ? 'Ir a la ruta de hoy' : 'Iniciar primera venta'}</ActionButton>}
                <ActionButton onClick={() => void handleMarkLost(selectedProspect)} disabled={saving}>Marcar perdido</ActionButton>
              </ActionRow>

              {selectedProspect.duplicate_flag ? (
                <div style={warningStyle}>Marcado para revision: {String(selectedProspect.duplicate_reason ?? 'Posible duplicado')}</div>
              ) : null}
            </Panel>

            <Panel title="Seguimientos del prospecto">
              <ItemList
                items={(selectedProspect.status === 'EN_PRUEBA' ? [] : currentDetailFollowups).map((followup) => ({
                  key: getFollowupId(followup),
                  title: formatDate(followup.due_at),
                  subtitle: String(followup.observations ?? 'Sin observaciones'),
                  badge: String(followup.status ?? 'PENDIENTE'),
                  onClick: () => setSelectedFollowupId(getFollowupId(followup)),
                }))}
                emptyText="No hay seguimientos para este prospecto."
              />
            </Panel>
          </section>
        ) : null}

        {mode === 'followups' && !loading && !loadError ? (
          <section style={gridStyle}>
            <Panel title="Hoy">
              <ItemList items={groupedFollowups.hoy.map((followup) => toFollowupCard(followup, prospects, navigate))} emptyText="No hay seguimientos de hoy." />
            </Panel>
            <Panel title="Proximos">
              <ItemList items={groupedFollowups.proximos.map((followup) => toFollowupCard(followup, prospects, navigate))} emptyText="No hay seguimientos proximos." />
            </Panel>
            <Panel title="Vencidos">
              <ItemList items={groupedFollowups.vencidos.map((followup) => toFollowupCard(followup, prospects, navigate))} emptyText="No hay seguimientos vencidos." />
            </Panel>
            <Panel title="Reprogramados">
              <ItemList items={groupedFollowups.reprogramados.map((followup) => toFollowupCard(followup, prospects, navigate))} emptyText="No hay seguimientos reprogramados." />
            </Panel>
          </section>
        ) : null}

        {mode === 'history' && !loading && !loadError ? (
          <section style={panelStyle}>
            <p style={kickerStyle}>Historial</p>
            <ItemList
              items={prospects.map((prospect) => ({
                key: getProspectId(prospect),
                title: String(prospect.commercial_name ?? 'Prospecto'),
                subtitle: [
                  String(prospect.status ?? 'DETECTADO'),
                  prospect.first_visit_at ? `1a visita ${formatDate(prospect.first_visit_at)}` : null,
                  prospect.first_sale_at ? `1a venta ${formatDate(prospect.first_sale_at)}` : null,
                  prospect.follow_up_due_at ? `Siguiente ${formatDate(prospect.follow_up_due_at)}` : null,
                ]
                  .filter(Boolean)
                  .join(' · '),
                badge: String(prospect.status ?? 'DETECTADO'),
                onClick: () => navigate(`/prospectos/${getProspectId(prospect)}`),
              }))}
              emptyText="No hay historial todavia."
            />
          </section>
        ) : null}

        {selectedFollowup ? (
          <section style={panelStyle}>
            <p style={kickerStyle}>Acciones de seguimiento</p>
            <div style={followupActionStyle}>
              <textarea value={followupNotes} onChange={(event) => setFollowupNotes(event.target.value)} placeholder="Observaciones" rows={3} style={textAreaStyle} />
              <ActionRow>
                <ActionButton onClick={() => void handleFollowupAction(selectedFollowup, 'REALIZADO')} disabled={saving}>Marcar realizado</ActionButton>
                <ActionButton onClick={() => void handleFollowupAction(selectedFollowup, 'REPROGRAMADO')} disabled={saving}>Reprogramar</ActionButton>
                <ActionButton onClick={() => void handleFollowupAction(selectedFollowup, 'CANCELADO')} disabled={saving}>Cancelar</ActionButton>
              </ActionRow>
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}

function getProspectId(prospect: ProspectRow | null | undefined) {
  return String(prospect?.id ?? prospect?.local_id ?? '');
}

function getFollowupId(followup: FollowupRow | null | undefined) {
  return String(followup?.id ?? followup?.local_id ?? '');
}

function getPrimaryStoreLocation(store: Record<string, unknown> | null | undefined) {
  const locations = Array.isArray(store?.store_locations) ? store.store_locations : [];
  const primary = locations.find((location) => location && typeof location === 'object' && (location as Record<string, unknown>).is_primary === true);
  const selected = primary ?? locations[0];
  return selected && typeof selected === 'object' ? selected as Record<string, unknown> : null;
}

function getProspectRouteGrowthLabel(
  prospect: ProspectRow,
  routes: ProspectRouteRow[],
  routeStores: ProspectRouteStoreRow[],
) {
  if (prospect.trial_decision === 'seller' && prospect.status !== 'CONSOLIDADO') return 'Asignar a vendedor';
  if (prospect.status === 'EN_PRUEBA') return 'Pendiente de evaluacion del prospectista';
  if (!prospect.store_id) return 'Pendiente de primera venta';

  const assignedStop = routeStores.find((routeStore) => routeStore.store_id === prospect.store_id && routeStore.is_active !== false);
  if (assignedStop) {
    const route = routes.find((item) => item.id === assignedStop.route_id);
    return route?.name ? `Incorporada a ${route.name}` : 'Incorporada a la ruta';
  }

  if (!prospect.first_sale_id) return 'Pendiente de primera venta';

  const suggestedRoute = routes.find((route) => route.id === prospect.suggested_route_id);
  if (!suggestedRoute) return 'Pendiente: sin ruta fija';

  const currentStops = routeStores.filter((routeStore) => routeStore.route_id === suggestedRoute.id && routeStore.is_active !== false).length;
  const maxStores = Number(suggestedRoute.max_stores ?? 0);
  if (maxStores > 0 && currentStops >= maxStores) return 'Pendiente: ruta llena';

  return 'Pendiente de incorporacion';
}

function dedupeRoutes(routes: ProspectRouteRow[]) {
  const result = new Map<string, ProspectRouteRow>();
  for (const route of routes) {
    if (!route?.id) continue;
    result.set(route.id, { ...result.get(route.id), ...route });
  }
  return [...result.values()];
}

function normalizeNestedStore(value: unknown) {
  if (Array.isArray(value)) {
    const first = value[0];
    return first && typeof first === 'object' ? first as Record<string, unknown> : null;
  }
  return value && typeof value === 'object' ? value as Record<string, unknown> : null;
}

function parseDateMs(value: unknown) {
  if (!value) return null;
  const ms = new Date(String(value)).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function toFollowupCard(followup: FollowupRow, prospects: ProspectRow[], navigate: ReturnType<typeof useNavigate>) {
  const prospect = prospects.find((item) => getProspectId(item) === String(followup.prospect_id ?? ''));
  return {
    key: getFollowupId(followup),
    title: String(prospect?.commercial_name ?? 'Prospecto'),
    subtitle: `${formatDate(followup.due_at)} · ${String(followup.observations ?? 'Sin observaciones')}`,
    badge: String(followup.status ?? 'PENDIENTE'),
    onClick: () => navigate(`/prospectos/${String(followup.prospect_id ?? '')}`),
  };
}

function ProductSuggestionTable({ products }: { products: Array<{
  productId: string;
  productName: string;
  unitPrice: number;
  commissionPerPiece: number;
  matcaNetPerPiece: number;
  weekdayAverage: number;
  prospectingExtra: number;
  stock: number;
  suggestedLoad: number;
  productionNeed: number;
}> }) {
  if (products.length === 0) {
    return <p style={helperTextStyle}>Cuando haya ventas, aqui aparecera la sugerencia por producto terminado.</p>;
  }

  return (
    <div style={tableScrollStyle}>
      <table style={tableStyle}>
        <thead>
          <tr>
            <TableHead>Producto</TableHead>
            <TableHead>Precio</TableHead>
            <TableHead>Comision</TableHead>
            <TableHead>Liquida MATCA</TableHead>
            <TableHead>Ruta actual</TableHead>
            <TableHead>Tiendas nuevas</TableHead>
            <TableHead>Stock</TableHead>
            <TableHead>Cargar</TableHead>
            <TableHead>Producir</TableHead>
          </tr>
        </thead>
        <tbody>
          {products.map((product) => (
            <tr key={product.productId}>
              <TableCell strong>{product.productName}</TableCell>
              <TableCell>{formatCurrency(product.unitPrice)}</TableCell>
              <TableCell>{formatCurrency(product.commissionPerPiece)}</TableCell>
              <TableCell tone="green">{formatCurrency(product.matcaNetPerPiece)}</TableCell>
              <TableCell>{product.weekdayAverage}</TableCell>
              <TableCell>{product.prospectingExtra}</TableCell>
              <TableCell>{product.stock}</TableCell>
              <TableCell strong>{product.suggestedLoad}</TableCell>
              <TableCell tone={product.productionNeed > 0 ? 'amber' : 'green'}>{product.productionNeed}</TableCell>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TableHead({ children }: { children: ReactNode }) {
  return <th style={tableHeadStyle}>{children}</th>;
}

function TableCell({ children, strong = false, tone }: { children: ReactNode; strong?: boolean; tone?: 'green' | 'amber' }) {
  return (
    <td
      style={{
        ...tableCellStyle,
        fontWeight: strong ? 900 : 750,
        color: tone === 'green' ? '#047857' : tone === 'amber' ? '#b45309' : '#0f172a',
      }}
    >
      {children}
    </td>
  );
}

function ModuleLink({ icon, label, target }: { icon: ReactNode; label: string; target: string }) {
  return (
    <button
      type="button"
      style={moduleLinkStyle}
      onClick={() => document.getElementById(target)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
    >
      {icon}<span>{label}</span>
    </button>
  );
}

function ActionGrid({ children }: { children: ReactNode }) {
  return <div style={actionGridStyle}>{children}</div>;
}

function ActionTile({ icon, title, text, onClick }: { icon: ReactNode; title: string; text: string; onClick: () => void }) {
  return (
    <button type="button" style={actionTileStyle} onClick={onClick}>
      <span style={actionTileIconStyle}>{icon}</span>
      <span style={{ display: 'grid', gap: '5px', textAlign: 'left' }}>
        <strong>{title}</strong>
        <small style={{ color: '#64748b', fontWeight: 700, lineHeight: 1.35 }}>{text}</small>
      </span>
    </button>
  );
}

function formatDate(value: unknown) {
  if (!value) return 'Sin fecha';
  return new Date(String(value)).toLocaleDateString('es-MX', { dateStyle: 'medium' });
}

function formatDateTime(value: Date | null) {
  if (!value) return 'Hora no disponible';
  return value.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
}

function formatDayLabel(value: unknown) {
  const day = String(value ?? '').trim();
  return day ? day.charAt(0).toLocaleUpperCase('es-MX') + day.slice(1).toLocaleLowerCase('es-MX') : '';
}

function formatShortDate(value: unknown) {
  if (!value) return '';
  return new Date(String(value)).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });
}

function isInCurrentCommissionWeek(value: Date | string | null | undefined) {
  if (!value) return false;
  const date = value instanceof Date ? value : new Date(value);
  const now = new Date();
  if (!Number.isFinite(date.getTime()) || date > now) return false;

  return businessDateKey(date) >= commissionWeekStart(now);
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(value) || 0);
}

function formatProspectStatus(value: unknown) {
  const status = String(value ?? 'DETECTADO');
  const labels: Record<string, string> = {
    DETECTADO: 'Nuevo',
    REQUIERE_REVISION: 'Revisar',
    PRIMERA_VISITA: '1a visita',
    PRIMERA_VENTA: 'Primera venta',
    EN_PRUEBA: 'Prueba · 4 semanas',
    ESPERA_RUTA: 'Espera de ruta',
    EN_SEGUIMIENTO: 'Seguimiento',
    SEGUNDA_VISITA_REALIZADA: '2a visita',
    CONSOLIDADO: 'Consolidado',
    PERDIDO: 'Perdido',
  };
  return labels[status] ?? status;
}

function formatCommissionRule(rule: { commissionMode: 'percent' | 'fixed'; commissionPercent: number; commissionFixedAmount: number }) {
  if (rule.commissionMode === 'fixed') return `${formatCurrency(rule.commissionFixedAmount)} por pieza`;
  return `${Number(rule.commissionPercent || 0)}% por pieza`;
}

function getRecordId(record: LocalRecord) {
  return String(record.id ?? record.local_id ?? record.remote_id ?? '');
}

function getRecordAliases(record: LocalRecord) {
  return [...new Set([record.id, record.local_id, record.remote_id].map((value) => String(value ?? '')).filter(Boolean))];
}

function readString(record: LocalRecord, keys: string[]) {
  for (const key of keys) {
    const value = record[key];
    if (value !== null && value !== undefined && String(value).trim()) return String(value);
  }
  return '';
}

function readNumber(record: LocalRecord, keys: string[]) {
  for (const key of keys) {
    const value = Number(record[key] ?? NaN);
    if (Number.isFinite(value)) return value;
  }
  return 0;
}

function readFirstDate(record: LocalRecord, keys: string[]) {
  for (const key of keys) {
    const value = record[key];
    if (!value) continue;
    const date = new Date(String(value));
    if (Number.isFinite(date.getTime())) return date;
  }
  return null;
}

function isSameDay(left: Date | null, right: Date) {
  if (!left) return false;
  return businessDateKey(left) === businessDateKey(right);
}

function isPastDue(value: unknown) {
  const ms = parseDateMs(value);
  if (ms === null) return false;
  return ms < Date.now() && String(value).slice(0, 10) !== new Date().toISOString().slice(0, 10);
}

function Metric({ title, value }: { title: string; value: number | string }) {
  return (
    <div style={metricCardStyle}>
      <span style={metricTitleStyle}>{title}</span>
      <strong style={metricValueStyle}>{value}</strong>
    </div>
  );
}

function SmallStat({ label, value }: { label: string; value: number | string }) {
  return (
    <div style={smallStatStyle}>
      <span style={{ fontSize: '12px', color: '#6b7280' }}>{label}</span>
      <strong style={{ fontSize: '17px' }}>{value}</strong>
    </div>
  );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section style={panelStyle}>
      <h3 style={{ marginTop: 0 }}>{title}</h3>
      {children}
    </section>
  );
}

function ItemList({
  items,
  emptyText,
}: {
  items: Array<{ key: string; title: string; subtitle?: string; badge?: string; onClick?: () => void }>;
  emptyText: string;
}) {
  if (items.length === 0) {
    return <p style={{ color: '#6b7280', margin: 0 }}>{emptyText}</p>;
  }

  return (
    <div style={{ display: 'grid', gap: '10px' }}>
      {items.map((item) => (
        <button key={item.key} type="button" onClick={item.onClick} style={listItemStyle}>
          <div style={{ display: 'grid', gap: '4px', textAlign: 'left' }}>
            <strong>{item.title}</strong>
            {item.subtitle ? <span style={{ color: '#6b7280', fontSize: '13px' }}>{item.subtitle}</span> : null}
          </div>
          {item.badge ? <span style={badgeStyle}>{item.badge}</span> : null}
        </button>
      ))}
    </div>
  );
}

function ProspectRouteStopList({
  items,
}: {
  items: Array<{
    key: string;
    title: string;
    address: string;
    reference: string;
    visited: boolean;
    badge: string;
  }>;
}) {
  if (items.length === 0) {
    return <p style={{ color: '#6b7280', margin: 0 }}>No hay tiendas asignadas a esta ruta.</p>;
  }

  return (
    <div style={{ display: 'grid', gap: '8px', marginTop: '12px' }}>
      {items.map((item, index) => (
        <article key={item.key} className="prospector-route-stop" style={routeStopStyle}>
          <div style={{ minWidth: 0, display: 'grid', gap: '3px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
              <strong style={{ overflowWrap: 'anywhere' }}>{index + 1}. {item.title}</strong>
              <span style={{ ...badgeStyle, background: item.visited ? '#dcfce7' : '#e0f2fe', color: item.visited ? '#166534' : '#075985' }}>{item.badge}</span>
            </div>
            <span style={routeStopDetailStyle}>{item.address}</span>
            <span style={routeStopDetailStyle}>{item.reference}</span>
          </div>
        </article>
      ))}
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  inputMode = 'text',
  fullWidth = false,
  multiline = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  inputMode?: 'decimal' | 'text';
  fullWidth?: boolean;
  multiline?: boolean;
}) {
  return (
    <label style={{ display: 'grid', gap: '6px', gridColumn: fullWidth ? '1 / -1' : undefined }}>
      <span style={{ fontSize: '13px', color: '#4b5563' }}>{label}</span>
      {multiline ? (
        <textarea value={value} onChange={(event) => onChange(event.target.value)} rows={3} style={inputStyle} />
      ) : (
        <input value={value} inputMode={inputMode} onChange={(event) => onChange(event.target.value)} style={inputStyle} />
      )}
    </label>
  );
}

function ActionRow({ children }: { children: ReactNode }) {
  return <div style={actionRowStyle}>{children}</div>;
}

function ActionButton({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} style={actionButtonStyle}>
      {children}
    </button>
  );
}

const pageStyle = {
  minHeight: '100vh',
  background: 'linear-gradient(180deg, #f7fbff 0%, #eef4fb 100%)',
  padding: '18px',
} satisfies CSSProperties;

const shellStyle = {
  display: 'grid',
  gap: '18px',
  maxWidth: '1240px',
  margin: '0 auto',
} satisfies CSSProperties;

const heroStyle = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1.6fr) minmax(280px, 0.9fr)',
  gap: '16px',
  padding: '22px',
  borderRadius: '18px',
  border: '1px solid #d9e6f5',
  background: 'radial-gradient(circle at top right, rgba(37, 99, 235, 0.10), transparent 45%), #fff',
  boxShadow: '0 18px 50px rgba(15, 23, 42, 0.08)',
} satisfies CSSProperties;

const heroStatsStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  gap: '10px',
  alignSelf: 'start',
} satisfies CSSProperties;

const welcomeStatsStyle = {
  display: 'grid',
  alignSelf: 'stretch',
  minWidth: 0,
} satisfies CSSProperties;

const commissionSummaryStyle = {
  display: 'grid',
  gap: '10px',
  minWidth: 0,
  padding: '18px',
  border: '1px solid #c7ddff',
  borderRadius: '14px',
  background: 'linear-gradient(145deg, #f1f7ff 0%, #ffffff 85%)',
} satisfies CSSProperties;

const commissionPendingTextStyle = {
  color: '#475569',
  fontSize: '14px',
  fontWeight: 700,
} satisfies CSSProperties;

const commissionToggleStyle = {
  justifySelf: 'start',
  minHeight: '42px',
  padding: '9px 13px',
  border: '1px solid #bfdbfe',
  borderRadius: '9px',
  background: '#eff6ff',
  color: '#1d4ed8',
  fontWeight: 800,
  cursor: 'pointer',
} satisfies CSSProperties;

const commissionDetailsStyle = {
  display: 'grid',
  gap: '12px',
  minWidth: 0,
  padding: '14px',
  border: '1px solid #d5e2f2',
  borderRadius: '14px',
  background: '#fff',
  boxShadow: '0 8px 24px rgba(15, 23, 42, 0.045)',
} satisfies CSSProperties;

const commissionDetailsHeadingStyle = {
  display: 'grid',
  gap: '3px',
  color: '#0f172a',
  fontSize: '14px',
} satisfies CSSProperties;

const commissionMetricsStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
  gap: '10px',
} satisfies CSSProperties;

const requestPaymentActionStyle = {
  display: 'flex',
  flexWrap: 'wrap',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: '12px',
  padding: '14px',
  border: '1px solid #dbe7f7',
  borderRadius: '12px',
  background: '#f8fbff',
} satisfies CSSProperties;

const requestPaymentFormStyle = {
  display: 'grid',
  gap: '8px',
  padding: '14px',
  border: '1px solid #dbe7f7',
  borderRadius: '12px',
  background: '#fff',
} satisfies CSSProperties;

const noCommissionBalanceStyle = {
  margin: 0,
  padding: '12px 14px',
  borderRadius: '10px',
  border: '1px solid #bfdbfe',
  background: '#eff6ff',
  color: '#1e40af',
  lineHeight: 1.45,
} satisfies CSSProperties;

const gpsCapturePanelStyle = {
  display: 'grid',
  gridTemplateColumns: 'auto minmax(0, 1fr) auto',
  alignItems: 'center',
  gap: '12px',
  marginTop: '14px',
  padding: '14px',
  border: '1px solid #cbdcf0',
  borderRadius: '12px',
  background: 'linear-gradient(135deg, #f5f9ff 0%, #fff 100%)',
} satisfies CSSProperties;

const gpsCaptureIconStyle = {
  width: '42px',
  height: '42px',
  display: 'grid',
  placeItems: 'center',
  borderRadius: '11px',
  color: '#2563eb',
  background: '#eaf2ff',
} satisfies CSSProperties;

const gpsCaptureButtonStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: '7px',
  minHeight: '42px',
  padding: '9px 12px',
  border: '1px solid #bfdbfe',
  borderRadius: '9px',
  background: '#fff',
  color: '#1d4ed8',
  fontWeight: 800,
  cursor: 'pointer',
} satisfies CSSProperties;

const liquidationAmountStyle = {
  display: 'grid',
  gap: '8px',
  padding: '20px',
  borderRadius: '14px',
  background: 'linear-gradient(145deg, #f1f7ff 0%, #ffffff 85%)',
  border: '1px solid #c7ddff',
} satisfies CSSProperties;

const liquidationAmountValueStyle = {
  fontSize: '36px',
  lineHeight: 1.05,
  color: '#0f172a',
  fontWeight: 900,
} satisfies CSSProperties;

const endDayCalloutStyle = {
  display: 'flex',
  flexWrap: 'wrap',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: '12px',
  marginTop: '12px',
  padding: '14px 16px',
  borderRadius: '12px',
  border: '1px solid #d6dee8',
  background: '#fff',
} satisfies CSSProperties;

const routeDisclosureStyle = {
  display: 'flex',
  width: '100%',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: '12px',
  padding: 0,
  border: 0,
  background: 'transparent',
  color: '#0f172a',
  cursor: 'pointer',
  textAlign: 'left',
} satisfies CSSProperties;

const routeDisclosureActionStyle = {
  flex: '0 0 auto',
  padding: '8px 12px',
  borderRadius: '8px',
  background: '#eaf2ff',
  color: '#1d4ed8',
  fontSize: '13px',
  fontWeight: 800,
} satisfies CSSProperties;

const kickerStyle = {
  margin: 0,
  textTransform: 'uppercase',
  letterSpacing: '0.12em',
  fontSize: '12px',
  color: '#2563eb',
  fontWeight: 800,
} satisfies CSSProperties;

const messageStyle = {
  padding: '10px 12px',
  borderRadius: '10px',
  background: '#eff6ff',
  color: '#1d4ed8',
  border: '1px solid #bfdbfe',
  fontWeight: 700,
} satisfies CSSProperties;

const warningStyle = {
  padding: '12px',
  borderRadius: '12px',
  border: '1px solid #facc15',
  background: '#fffbeb',
  color: '#854d0e',
} satisfies CSSProperties;

const panelStyle = {
  background: '#fff',
  border: '1px solid #d6dee8',
  borderRadius: '16px',
  padding: '18px',
  boxShadow: '0 8px 30px rgba(15, 23, 42, 0.04)',
} satisfies CSSProperties;

const gridStyle = {
  display: 'grid',
  gap: '16px',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))',
} satisfies CSSProperties;

const formGridStyle = {
  display: 'grid',
  gap: '14px',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))',
  marginBottom: '16px',
} satisfies CSSProperties;

const actionRowStyle = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: '10px',
} satisfies CSSProperties;

const actionButtonStyle = {
  padding: '12px 14px',
  borderRadius: '10px',
  border: '1px solid #2563eb',
  background: '#2563eb',
  color: '#fff',
  fontWeight: 800,
  cursor: 'pointer',
} satisfies CSSProperties;

const listItemStyle = {
  width: '100%',
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: '12px',
  padding: '12px 14px',
  borderRadius: '12px',
  border: '1px solid #d8e3f0',
  background: '#f8fbff',
  cursor: 'pointer',
} satisfies CSSProperties;

const routeStopStyle = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  alignItems: 'center',
  gap: '12px',
  padding: '11px 12px',
  borderRadius: '10px',
  border: '1px solid #d8e3f0',
  background: '#f8fbff',
} satisfies CSSProperties;

const routeStopDetailStyle = {
  color: '#64748b',
  fontSize: '13px',
  lineHeight: 1.3,
  overflowWrap: 'anywhere',
} satisfies CSSProperties;

const badgeStyle = {
  padding: '6px 10px',
  borderRadius: '999px',
  background: '#e0f2fe',
  color: '#075985',
  fontSize: '12px',
  fontWeight: 800,
  whiteSpace: 'nowrap',
} satisfies CSSProperties;

const metricCardStyle = {
  padding: '14px',
  borderRadius: '14px',
  background: 'linear-gradient(180deg, #f8fbff 0%, #eef5ff 100%)',
  border: '1px solid #dbe7f7',
  display: 'grid',
  gap: '6px',
} satisfies CSSProperties;

const metricTitleStyle = {
  color: '#64748b',
  fontSize: '12px',
  textTransform: 'uppercase',
  letterSpacing: '0.08em',
  fontWeight: 800,
} satisfies CSSProperties;

const metricValueStyle = {
  fontSize: '28px',
  color: '#0f172a',
} satisfies CSSProperties;

const smallStatStyle = {
  padding: '12px',
  borderRadius: '12px',
  background: '#fff',
  border: '1px solid #dbe7f7',
  display: 'grid',
  gap: '4px',
} satisfies CSSProperties;

const moduleNavStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
  gap: '10px',
  padding: '10px',
  borderRadius: '16px',
  border: '1px solid #d6dee8',
  background: '#fff',
} satisfies CSSProperties;

const moduleLinkStyle = {
  minHeight: '46px',
  padding: '10px 12px',
  borderRadius: '10px',
  border: '1px solid #dbe7f7',
  background: '#f8fafc',
  color: '#1d4ed8',
  fontWeight: 900,
  cursor: 'pointer',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: '8px',
} satisfies CSSProperties;

const routeSummaryCardStyle = {
  padding: '14px',
  borderRadius: '12px',
  border: '1px solid #dbe7f7',
  background: '#f8fafc',
} satisfies CSSProperties;

const infoCardStyle = {
  display: 'grid',
  gridTemplateColumns: 'auto minmax(0, 1fr)',
  gap: '12px',
  alignItems: 'start',
  minHeight: '120px',
  padding: '16px',
  borderRadius: '14px',
  border: '1px solid #d6dee8',
  background: '#fff',
  boxShadow: '0 8px 26px rgba(15, 23, 42, 0.04)',
} satisfies CSSProperties;

const infoIconStyle = {
  width: '44px',
  height: '44px',
  display: 'grid',
  placeItems: 'center',
  borderRadius: '12px',
  background: '#eff6ff',
  color: '#2563eb',
} satisfies CSSProperties;

const infoTitleStyle = {
  display: 'block',
  color: '#64748b',
  fontSize: '12px',
  textTransform: 'uppercase',
  letterSpacing: '0.04em',
  fontWeight: 900,
} satisfies CSSProperties;

const infoValueStyle = {
  display: 'block',
  marginTop: '5px',
  fontSize: '24px',
  lineHeight: 1.1,
  color: '#0f172a',
} satisfies CSSProperties;

const helperTextStyle = {
  margin: '6px 0 0',
  color: '#64748b',
  lineHeight: 1.35,
} satisfies CSSProperties;

const actionGridStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))',
  gap: '10px',
} satisfies CSSProperties;

const actionTileStyle = {
  display: 'grid',
  gridTemplateColumns: 'auto minmax(0, 1fr)',
  gap: '10px',
  alignItems: 'center',
  minHeight: '86px',
  padding: '14px',
  borderRadius: '12px',
  border: '1px solid #dbe7f7',
  background: '#f8fbff',
  color: '#0f172a',
  cursor: 'pointer',
} satisfies CSSProperties;

const actionTileIconStyle = {
  width: '42px',
  height: '42px',
  display: 'grid',
  placeItems: 'center',
  borderRadius: '12px',
  background: '#eff6ff',
  color: '#2563eb',
} satisfies CSSProperties;

const tableScrollStyle = {
  marginTop: '14px',
  overflowX: 'auto',
  border: '1px solid #dbe7f7',
  borderRadius: '12px',
} satisfies CSSProperties;

const tableStyle = {
  width: '100%',
  minWidth: '920px',
  borderCollapse: 'collapse',
  background: '#fff',
} satisfies CSSProperties;

const tableHeadStyle = {
  padding: '12px 14px',
  textAlign: 'left',
  color: '#475569',
  fontSize: '12px',
  textTransform: 'uppercase',
  letterSpacing: 0,
  borderBottom: '1px solid #e2e8f0',
  borderRight: '1px solid #edf2f7',
  background: '#f8fafc',
  whiteSpace: 'nowrap',
} satisfies CSSProperties;

const tableCellStyle = {
  padding: '13px 14px',
  borderBottom: '1px solid #edf2f7',
  borderRight: '1px solid #f1f5f9',
  whiteSpace: 'nowrap',
} satisfies CSSProperties;

const summaryGridStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 140px), 1fr))',
  gap: '10px',
} satisfies CSSProperties;

const followupActionStyle = {
  display: 'grid',
  gap: '12px',
} satisfies CSSProperties;

const inputStyle = {
  width: '100%',
  padding: '12px',
  borderRadius: '10px',
  border: '1px solid #cbd5e1',
  fontFamily: 'inherit',
} satisfies CSSProperties;

const textAreaStyle = {
  width: '100%',
  padding: '12px',
  borderRadius: '10px',
  border: '1px solid #cbd5e1',
  fontFamily: 'inherit',
} satisfies CSSProperties;
