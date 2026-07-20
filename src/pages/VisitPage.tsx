import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import { getActiveSellerRouteExecutionOfflineFirst, getPrimaryLocation, updateRouteExecutionCurrentStoreOffline } from '@/domain/routes/routeExecution';
import type { RouteStoreStop, RouteVisit } from '@/domain/routes/types';
import type { VisitaTienda } from '@/domain/seller-operation';
import { calculateSellerRouteProgress } from '@/features/seller/operation/sellerRouteProgress';
import {
  calculateCommercialInfo,
  closeStoreAttempt,
  createSellerActor,
  finalizeVisitWithOutcome,
  getNextStopAfterVisit,
  mapLocalVisitToDomain,
  startVisitAttempt,
  tenderoAusenteAttempt,
  toLocalVisitPayload,
  type StoreCommercialInfo,
} from '@/features/seller/visit/sellerVisitFlow';
import { getCurrentPosition } from '@/lib/gps/location';
import { cacheProducts, getCachedProducts } from '@/lib/offline/localInventoryRepository';
import { getCachedRouteStops, getCachedStore, saveCachedRouteProgress } from '@/lib/offline/localRouteRepository';
import { getCachedSaleItems, getCachedSales } from '@/lib/offline/localSalesRepository';
import { getCachedVisits, saveLocalVisit } from '@/lib/offline/localVisitRepository';
import { processSyncQueue, startAutoSync } from '@/lib/offline/syncProcessor';
import { supabase } from '@/lib/supabase/client';

type ScreenState = 'STORE_INFO' | 'VISIT_ACTIVE' | 'VISIT_DONE' | 'VISIT_REQUEUED' | 'VISIT_ALREADY_CLOSED';
type VisitCompletion = {
  title: string;
  message: string;
  nextStop: RouteStoreStop | null;
  remainingStores: number;
};

const pageStyle = {
  minHeight: '100vh',
  padding: '18px',
  background: '#eef2f7',
} satisfies CSSProperties;

const panelStyle = {
  background: '#fff',
  border: '1px solid #d6dee8',
  borderRadius: '10px',
  padding: '18px',
  marginTop: '14px',
} satisfies CSSProperties;

const primaryButtonStyle = {
  width: '100%',
  padding: '16px',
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

const inputStyle = {
  width: '100%',
  padding: '12px',
  border: '1px solid #cbd5e1',
  borderRadius: '8px',
  marginTop: '6px',
} satisfies CSSProperties;

export function VisitPage() {
  const { storeId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const routeId = searchParams.get('routeId') ?? '';

  const [store, setStore] = useState<Record<string, unknown> | null>(null);
  const [products, setProducts] = useState<Record<string, unknown>[]>([]);
  const [sales, setSales] = useState<Record<string, unknown>[]>([]);
  const [saleItems, setSaleItems] = useState<Record<string, unknown>[]>([]);
  const [routeStops, setRouteStops] = useState<RouteStoreStop[]>([]);
  const [routeVisits, setRouteVisits] = useState<RouteVisit[]>([]);
  const [domainVisit, setDomainVisit] = useState<VisitaTienda | null>(null);
  const [screenState, setScreenState] = useState<ScreenState>('STORE_INFO');
  const [completion, setCompletion] = useState<VisitCompletion | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [noSaleReason, setNoSaleReason] = useState('');
  const [tenderoReason, setTenderoReason] = useState('');
  const [closedStorePhoto, setClosedStorePhoto] = useState<File | null>(null);

  const currentLocation = getPrimaryLocation(
    store
      ? ({
          store_id: String(store.id ?? storeId),
          stores: store as RouteStoreStop['stores'],
        } as RouteStoreStop)
      : null,
  );
  const commercialInfo = useMemo<StoreCommercialInfo>(
    () => calculateCommercialInfo({ store, sales, saleItems, products }),
    [products, saleItems, sales, store],
  );
  const attemptNumber = domainVisit?.state === 'EN_SEGUNDO_INTENTO' || domainVisit?.state === 'REENVIADA_AL_FINAL' ? 2 : 1;

  const loadVisit = useCallback(async () => {
    if (!storeId || !user?.id) {
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const [cachedStore, cachedProducts, cachedSales, cachedSaleItems, cachedStops, cachedVisits] = await Promise.all([
        getCachedStore(String(storeId)).catch(() => null),
        getCachedProducts().catch(() => []),
        getCachedSales(String(storeId)).catch(() => []),
        getCachedSaleItems().catch(() => []),
        routeId ? getCachedRouteStops(routeId).catch(() => []) : Promise.resolve([]),
        routeId ? getCachedVisits(routeId, user.id).catch(() => []) : Promise.resolve([]),
      ]);

      setStore(cachedStore ?? null);
      setProducts(cachedProducts);
      setSales(cachedSales);
      setSaleItems(cachedSaleItems);
      setRouteStops(cachedStops as unknown as RouteStoreStop[]);
      setRouteVisits(cachedVisits as unknown as RouteVisit[]);

      if (navigator.onLine) {
        await refreshRemoteStoreData(String(storeId));
      }

      const currentVisit = findCurrentVisit(cachedVisits as unknown as RouteVisit[], String(storeId));
      const mappedVisit = mapLocalVisitToDomain({
        visit: currentVisit as unknown as Record<string, unknown> | null,
        sellerId: user.id,
        routeId,
        storeId: String(storeId),
      });

      setDomainVisit(mappedVisit);
      setScreenState(resolveScreenState(mappedVisit, Boolean(currentVisit)));
    } finally {
      setLoading(false);
    }
  }, [routeId, storeId, user?.id]);

  useEffect(() => startAutoSync(), []);

  useEffect(() => {
    void loadVisit();
  }, [loadVisit]);

  async function refreshRemoteStoreData(currentStoreId: string) {
    const [{ data: storeData }, { data: productsData }, { data: salesData }, { data: saleItemsData }] = await Promise.all([
      supabase.from('stores').select('*, store_locations(*)').eq('id', currentStoreId).maybeSingle(),
      supabase.from('products').select('*').order('name'),
      supabase.from('sales').select('*').eq('store_id', currentStoreId),
      supabase.from('sale_items').select('*'),
    ]);

    if (storeData) setStore(storeData as Record<string, unknown>);
    if (productsData) {
      await cacheProducts(productsData as Record<string, unknown>[]);
      setProducts(productsData as Record<string, unknown>[]);
    }
    if (salesData) setSales(salesData as Record<string, unknown>[]);
    if (saleItemsData) setSaleItems(saleItemsData as Record<string, unknown>[]);
  }

  async function beginVisit() {
    if (!domainVisit || !user?.id || !storeId) return;

    await executeVisitMutation(async (actor) => {
      const result = startVisitAttempt(domainVisit, actor);
      if (!result.validation.allowed) return { visit: domainVisit, message: result.validation.message, completed: false };

      await persistVisit(result.visit);
      await updateActiveExecutionStore();
      setDomainVisit(result.visit);
      setScreenState('VISIT_ACTIVE');
      return { visit: result.visit, completed: false };
    });
  }

  async function finishAsNoSale() {
    if (!domainVisit) return;

    await executeVisitMutation(async (actor) => {
      const result = finalizeVisitWithOutcome({
        visit: domainVisit,
        actor,
        outcome: 'SIN_VENTA',
        reason: noSaleReason,
      });
      if (!result.validation.allowed) return { visit: domainVisit, message: result.validation.message, completed: false };

      await persistVisit(result.visit);
      await completeVisit(result.visit, 'VISIT_DONE', 'VISITA COMPLETADA', 'La visita fue registrada como sin venta.');
      return { visit: result.visit, completed: true };
    });
  }

  async function finishAsSaleReady() {
    if (!domainVisit) return;

    await executeVisitMutation(async (actor) => {
      const result = finalizeVisitWithOutcome({
        visit: domainVisit,
        actor,
        outcome: 'VENTA_REALIZADA',
      });
      if (!result.validation.allowed) return { visit: domainVisit, message: result.validation.message, completed: false };

      await persistVisit(result.visit);
      await completeVisit(result.visit, 'VISIT_DONE', 'VISITA COMPLETADA', 'La visita quedo lista para conectar el flujo de venta del siguiente milestone.');
      return { visit: result.visit, completed: true };
    });
  }

  async function registerClosedStore() {
    if (!domainVisit) return;
    if (!closedStorePhoto) {
      alert('La tienda cerrada requiere fotografia.');
      return;
    }

    await executeVisitMutation(async (actor) => {
      const result = closeStoreAttempt(domainVisit, actor, createPhotoId(closedStorePhoto));
      if (!result.validation.allowed) return { visit: domainVisit, message: result.validation.message, completed: false };

      await persistVisit(result.visit);
      if (result.visit.state === 'REENVIADA_AL_FINAL') {
        await completeVisit(result.visit, 'VISIT_REQUEUED', 'TIENDA REENVIADA', 'La tienda fue enviada al final de la ruta para un segundo intento.');
      } else {
        await completeVisit(result.visit, 'VISIT_DONE', 'VISITA COMPLETADA', 'La tienda cerrada quedo registrada definitivamente.');
      }
      return { visit: result.visit, completed: true };
    });
  }

  async function registerTenderoAusente() {
    if (!domainVisit) return;

    await executeVisitMutation(async (actor) => {
      const result = tenderoAusenteAttempt(domainVisit, actor, tenderoReason);
      if (!result.validation.allowed) return { visit: domainVisit, message: result.validation.message, completed: false };

      await persistVisit(result.visit);
      if (result.visit.state === 'REENVIADA_AL_FINAL') {
        await completeVisit(result.visit, 'VISIT_REQUEUED', 'TIENDA REENVIADA', 'La tienda fue enviada al final de la ruta para un segundo intento.');
      } else {
        await completeVisit(result.visit, 'VISIT_DONE', 'VISITA COMPLETADA', 'La ausencia del tendero quedo registrada definitivamente.');
      }
      return { visit: result.visit, completed: true };
    });
  }

  async function executeVisitMutation(
    operation: (actor: ReturnType<typeof createSellerActor>) => Promise<{ visit: VisitaTienda; message?: string; completed: boolean }>,
  ) {
    if (!user?.id || saving) return;

    setSaving(true);
    try {
      const location = await getCurrentPosition().catch(() => null);
      const actor = createSellerActor({
        userId: user.id,
        location,
      });
      const result = await operation(actor);
      if (result.message) alert(result.message);
    } finally {
      setSaving(false);
    }
  }

  async function persistVisit(visit: VisitaTienda) {
    await saveLocalVisit(toLocalVisitPayload(visit));
    void processSyncQueue();
  }

  async function completeVisit(visit: VisitaTienda, state: ScreenState, title: string, message: string) {
    const nextStop = getNextStopAfterVisit(routeStops, routeVisits, visit);
    const projectedVisits = mergeProjectedVisit(routeVisits, visit);
    const progress = calculateSellerRouteProgress(routeStops, projectedVisits);

    if (routeId && user?.id) {
      await saveCachedRouteProgress(routeId, user.id, nextStop?.store_id ?? null);
    }

    setRouteVisits(projectedVisits);
    setDomainVisit(visit);
    setScreenState(state);
    setCompletion({
      title,
      message,
      nextStop,
      remainingStores: progress.pendingStores,
    });
  }

  async function updateActiveExecutionStore() {
    if (!user?.id || !storeId) return;
    const execution = await getActiveSellerRouteExecutionOfflineFirst(user.id).catch(() => null);
    if (execution?.status === 'active' && execution.current_store_id !== storeId) {
      await updateRouteExecutionCurrentStoreOffline(execution.id, String(storeId));
    }
  }

  function goToNextStop() {
    if (!completion?.nextStop || !routeId) {
      navigate('/operacion');
      return;
    }

    navigate(`/visit/${completion.nextStop.store_id}?routeId=${routeId}&activation=MANUAL&guided=1`);
  }

  if (loading) {
    return (
      <div style={pageStyle}>
        <p>Cargando visita...</p>
      </div>
    );
  }

  return (
    <div style={pageStyle}>
      <StoreInfoPanel store={store} location={currentLocation} commercialInfo={commercialInfo} />

      {screenState === 'STORE_INFO' && (
        <section style={panelStyle}>
          <p className="section-kicker">Intento {attemptNumber}</p>
          <h2>Listo para iniciar visita</h2>
          <button type="button" onClick={() => void beginVisit()} disabled={saving} style={primaryButtonStyle}>
            {saving ? 'Iniciando...' : 'Iniciar visita'}
          </button>
        </section>
      )}

      {screenState === 'VISIT_ACTIVE' && (
        <section style={panelStyle}>
          <p className="section-kicker">Intento {attemptNumber}</p>
          <h2>Resultado de la visita</h2>
          <div style={{ display: 'grid', gap: '12px' }}>
            <button type="button" onClick={() => void finishAsSaleReady()} disabled={saving} style={primaryButtonStyle}>
              Venta realizada
            </button>
            <label>
              Motivo de sin venta
              <input value={noSaleReason} onChange={(event) => setNoSaleReason(event.target.value)} style={inputStyle} />
            </label>
            <button type="button" onClick={() => void finishAsNoSale()} disabled={saving} style={secondaryButtonStyle}>
              Sin venta
            </button>
            <label>
              Fotografia de tienda cerrada
              <input type="file" accept="image/*" capture="environment" onChange={(event) => setClosedStorePhoto(event.target.files?.[0] ?? null)} style={inputStyle} />
            </label>
            <button type="button" onClick={() => void registerClosedStore()} disabled={saving} style={secondaryButtonStyle}>
              Tienda cerrada
            </button>
            <label>
              Motivo de tendero ausente
              <input value={tenderoReason} onChange={(event) => setTenderoReason(event.target.value)} style={inputStyle} />
            </label>
            <button type="button" onClick={() => void registerTenderoAusente()} disabled={saving} style={secondaryButtonStyle}>
              No estaba el tendero
            </button>
          </div>
        </section>
      )}

      {(screenState === 'VISIT_DONE' || screenState === 'VISIT_REQUEUED' || screenState === 'VISIT_ALREADY_CLOSED') && (
        <section style={panelStyle}>
          <h1>{completion?.title ?? 'VISITA YA FINALIZADA'}</h1>
          <p>{completion?.message ?? 'Esta tienda ya tiene una visita cerrada y no puede abrirse nuevamente.'}</p>
          {completion?.nextStop ? (
            <>
              <Summary label="Proxima tienda" value={completion.nextStop.stores?.name ?? 'Tienda sin nombre'} />
              <Summary label="Direccion" value={getPrimaryLocation(completion.nextStop)?.address ?? 'Sin direccion registrada'} />
              <Summary label="Tiendas restantes" value={completion.remainingStores} />
              <button type="button" onClick={goToNextStop} style={{ ...primaryButtonStyle, marginTop: '16px' }}>
                IR A LA SIGUIENTE TIENDA
              </button>
            </>
          ) : (
            <button type="button" onClick={() => navigate('/operacion')} style={primaryButtonStyle}>
              VOLVER A OPERACION
            </button>
          )}
        </section>
      )}
    </div>
  );
}

function StoreInfoPanel({
  store,
  location,
  commercialInfo,
}: {
  store: Record<string, unknown> | null;
  location: ReturnType<typeof getPrimaryLocation>;
  commercialInfo: StoreCommercialInfo;
}) {
  return (
    <section style={panelStyle}>
      <p className="section-kicker">Informacion de tienda</p>
      <h1>{String(store?.name ?? 'Tienda sin nombre')}</h1>
      <Summary label="Direccion" value={location?.address ?? String(store?.address ?? 'Sin direccion registrada')} />
      <Summary label="Promedio de compra" value={`$${commercialInfo.averagePurchase.toFixed(2)}`} />
      <Summary label="Ultima compra" value={commercialInfo.lastPurchaseAt ? new Date(commercialInfo.lastPurchaseAt).toLocaleDateString() : 'Sin historial'} />
      <Summary label="Productos habituales" value={commercialInfo.habitualProducts.length > 0 ? commercialInfo.habitualProducts.join(', ') : 'Sin historial'} />
      <Summary label="Observaciones permanentes" value={commercialInfo.permanentNotes ?? 'Sin observaciones'} />
    </section>
  );
}

function Summary({ label, value }: { label: string; value: string | number }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', padding: '8px 0', borderBottom: '1px solid #edf2f7' }}>
      <span style={{ color: '#64748b' }}>{label}</span>
      <strong style={{ textAlign: 'right' }}>{value}</strong>
    </div>
  );
}

function findCurrentVisit(visits: RouteVisit[], storeId: string) {
  const storeVisits = visits.filter((visit) => visit.store_id === storeId);
  return [...storeVisits].sort((left, right) => String(right.updated_at ?? right.created_at).localeCompare(String(left.updated_at ?? left.created_at)))[0] ?? null;
}

function resolveScreenState(visit: VisitaTienda, exists: boolean): ScreenState {
  if (visit.state === 'FINALIZADA') return 'VISIT_ALREADY_CLOSED';
  if (visit.state === 'EN_PRIMER_INTENTO' || visit.state === 'EN_SEGUNDO_INTENTO') return 'VISIT_ACTIVE';
  if (visit.state === 'REENVIADA_AL_FINAL') return 'STORE_INFO';
  return exists ? 'STORE_INFO' : 'STORE_INFO';
}

function mergeProjectedVisit(visits: RouteVisit[], visit: VisitaTienda): RouteVisit[] {
  const projected: RouteVisit = {
    id: visit.id,
    store_id: visit.storeId,
    route_id: visit.routeId,
    seller_id: visit.sellerId,
    status: visit.state === 'FINALIZADA' ? 'cerrada' : visit.state === 'REENVIADA_AL_FINAL' ? 'reenviada_al_final' : 'en_curso',
    arrival_at: visit.startedAt ?? null,
    departure_at: visit.finishedAt ?? null,
    created_at: visit.startedAt ?? new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  const index = visits.findIndex((entry) => entry.id === visit.id || entry.store_id === visit.storeId);
  if (index < 0) return [...visits, projected];

  const nextVisits = [...visits];
  nextVisits[index] = projected;
  return nextVisits;
}

function createPhotoId(file: File) {
  return `photo:${file.name}:${file.lastModified}:${file.size}`;
}
