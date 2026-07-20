import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import {
  calculateRouteProgress,
  completeRouteExecutionOffline,
  getActiveSellerRouteExecutionOfflineFirst,
  getPrimaryLocation,
} from '@/domain/routes/routeExecution';
import { RouteStoreStop } from '@/domain/routes/types';
import { isProductInType } from '@/features/products/productTypes';
import {
  applyChangeToInventoryIfNeeded,
  getCachedChangeItems,
  getCachedChanges,
  saveLocalChange,
  saveLocalChangeItem,
} from '@/lib/offline/localChangesRepository';
import { cacheProducts, getCachedProducts } from '@/lib/offline/localInventoryRepository';
import { getCachedRouteStops, getCachedStore, saveCachedRouteProgress } from '@/lib/offline/localRouteRepository';
import {
  applySaleToInventoryIfNeeded,
  getCachedPayments,
  getCachedSaleItems,
  getCachedSales,
  saveLocalPayment,
  saveLocalSale,
  saveLocalSaleItem,
} from '@/lib/offline/localSalesRepository';
import { getCachedOpenVisit, getCachedVisits, saveLocalVisit } from '@/lib/offline/localVisitRepository';
import { supabase } from '@/lib/supabase/client';
import { processSyncQueue, startAutoSync } from '@/lib/offline/syncProcessor';

type GuidedStep = 'sale' | 'change' | 'remission' | 'payment' | 'receipt' | 'finish';

type CompletionState = {
  nextStop: RouteStoreStop | null;
  remainingStores: number;
  routeCompleted: boolean;
};

type JourneySummary = {
  visitedStores: number;
  salesCount: number;
  soldProducts: number;
  changedProducts: number;
  collected: number;
  elapsedMinutes: number;
};

const guidedSteps: Array<{ key: GuidedStep; label: string }> = [
  { key: 'sale', label: 'Registrar venta' },
  { key: 'change', label: 'Registrar cambios' },
  { key: 'remission', label: 'Generar remision' },
  { key: 'payment', label: 'Registrar pago' },
  { key: 'receipt', label: 'Generar recibo' },
  { key: 'finish', label: 'Finalizar visita' },
];

const pageStyle = {
  minHeight: '100vh',
  padding: '18px',
  background: '#eef2f7',
} satisfies React.CSSProperties;

const panelStyle = {
  background: '#fff',
  border: '1px solid #d6dee8',
  borderRadius: '10px',
  padding: '18px',
  marginTop: '14px',
} satisfies React.CSSProperties;

const primaryButtonStyle = {
  width: '100%',
  padding: '16px',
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

const inputStyle = {
  width: '100%',
  padding: '12px',
  border: '1px solid #cbd5e1',
  borderRadius: '8px',
  marginTop: '6px',
} satisfies React.CSSProperties;

function mergeById<T extends { id?: unknown; local_id?: unknown }>(remote: T[], local: T[]) {
  const merged = new Map<string, T>();
  for (const item of [...remote, ...local]) {
    merged.set(String(item.id ?? item.local_id), item);
  }
  return [...merged.values()];
}

export function VisitPage() {
  const { storeId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const routeId = searchParams.get('routeId');

  const [products, setProducts] = useState<any[]>([]);
  const [store, setStore] = useState<Record<string, any> | null>(null);
  const [visitId, setVisitId] = useState('');
  const [step, setStep] = useState<GuidedStep>('sale');
  const [remissionGenerated, setRemissionGenerated] = useState(false);
  const [receiptGenerated, setReceiptGenerated] = useState(false);
  const [completion, setCompletion] = useState<CompletionState | null>(null);
  const [journeySummary, setJourneySummary] = useState<JourneySummary | null>(null);
  const [loading, setLoading] = useState(true);

  const [selectedProductId, setSelectedProductId] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [saleItems, setSaleItems] = useState<any[]>([]);
  const [sales, setSales] = useState<any[]>([]);
  const [saleItemsData, setSaleItemsData] = useState<any[]>([]);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentReference, setPaymentReference] = useState('');
  const [payments, setPayments] = useState<any[]>([]);

  const [changeType, setChangeType] = useState('');
  const [movementProductId, setMovementProductId] = useState('');
  const [movementQuantity, setMovementQuantity] = useState(1);
  const [returnedItems, setReturnedItems] = useState<any[]>([]);
  const [deliveredItems, setDeliveredItems] = useState<any[]>([]);
  const [changes, setChanges] = useState<any[]>([]);
  const [changeItems, setChangeItems] = useState<any[]>([]);

  const flowKey = user?.id && storeId ? `matca-guided-visit:${routeId ?? 'sin-ruta'}:${storeId}:${user.id}` : '';
  const saleProducts = products.filter((product) => isProductInType(product, 'PRODUCTO_TERMINADO'));
  const currentLocation = getPrimaryLocation(
    store
      ? ({
          store_id: String(store.id ?? storeId),
          stores: store as RouteStoreStop['stores'],
        } as RouteStoreStop)
      : null,
  );

  const currentVisitSales = sales.filter((sale) => sale.visit_id === visitId);
  const currentVisitSaleIds = currentVisitSales.map((sale) => sale.id);
  const currentVisitSaleItems = saleItemsData.filter((item) => currentVisitSaleIds.includes(item.sale_id));
  const currentVisitChanges = changes.filter((change) => change.visit_id === visitId);
  const currentVisitChangeIds = currentVisitChanges.map((change) => change.id);
  const currentVisitChangeItems = changeItems.filter((item) => currentVisitChangeIds.includes(item.change_id));
  const currentVisitPayments = payments.filter((payment) => payment.visit_id === visitId);
  const currentVisitTotal = currentVisitSales.reduce((sum, sale) => sum + Number(sale.total || 0), 0);
  const currentVisitCollected = currentVisitPayments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
  const currentVisitBalance = Math.max(currentVisitTotal - currentVisitCollected, 0);
  const saleDraftTotal = saleItems.reduce((sum, item) => sum + Number(item.subtotal || 0), 0);
  const hasSale = currentVisitSales.length > 0 && currentVisitSaleItems.length > 0 && currentVisitTotal > 0;
  const hasChangeStepDone = currentVisitChanges.length > 0 || localStorage.getItem(`${flowKey}:no-change`) === '1';
  const deliveredItemsTotal = deliveredItems.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  const returnedItemsTotal = returnedItems.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  const canSaveChange = Boolean(changeType) && deliveredItemsTotal > 0 && returnedItemsTotal > 0 && deliveredItemsTotal === returnedItemsTotal;
  const canSavePayment = hasSale && Number(paymentAmount) > 0 && Number(paymentAmount) <= currentVisitBalance;

  const activeStepIndex = guidedSteps.findIndex((item) => item.key === step);

  useEffect(() => startAutoSync(), []);

  useEffect(() => {
    if (!storeId || !user?.id) return;

    setLoading(true);
    void bootVisit();
  }, [storeId, user?.id]);

  useEffect(() => {
    if (!flowKey) return;

    const savedStep = localStorage.getItem(`${flowKey}:step`) as GuidedStep | null;
    if (savedStep && guidedSteps.some((item) => item.key === savedStep)) setStep(savedStep);
    setRemissionGenerated(localStorage.getItem(`${flowKey}:remission`) === '1');
    setReceiptGenerated(localStorage.getItem(`${flowKey}:receipt`) === '1');
  }, [flowKey]);

  function advanceStep(nextStep: GuidedStep) {
    setStep(nextStep);
    if (flowKey) localStorage.setItem(`${flowKey}:step`, nextStep);
  }

  async function bootVisit() {
    try {
      await Promise.all([loadProducts(), loadStore()]);

      if (routeId && user?.id) {
        const routeVisits = await getCachedVisits(routeId, user.id);
        const closedVisit = routeVisits.find(
          (visit) => visit.store_id === storeId && (visit.status === 'cerrada' || visit.status === 'completada'),
        );

        if (closedVisit) {
          setVisitId(String(closedVisit.id ?? closedVisit.local_id));
          await refreshCommercialData();
          await showCompletion();
          return;
        }
      }

      await createVisit();
      await refreshCommercialData();
    } finally {
      setLoading(false);
    }
  }

  async function createVisit() {
    const currentUserId = user?.id;
    if (!currentUserId || !storeId) return;

    const cachedOpenVisit = await getCachedOpenVisit(String(storeId), currentUserId);
    if (cachedOpenVisit) {
      setVisitId(String(cachedOpenVisit.id ?? cachedOpenVisit.local_id));
      return;
    }

    const localVisit = await saveLocalVisit({
      store_id: storeId,
      seller_id: currentUserId,
      route_id: routeId || null,
      arrival_at: new Date().toISOString(),
      status: 'en_curso',
    });

    setVisitId(String(localVisit.id));
    void processSyncQueue();
  }

  async function refreshCommercialData() {
    if (!storeId) return;
    await Promise.all([loadSales(), loadPayments(), loadSaleItems(), loadChanges(), loadChangeItems()]);
  }

  async function loadProducts() {
    const cached = await getCachedProducts();
    if (cached.length > 0) setProducts(cached);
    if (!navigator.onLine) return;

    const { data, error } = await supabase.from('products').select('*').order('name');
    if (error || !data) return;
    await cacheProducts(data);
    setProducts(data);
  }

  async function loadStore() {
    if (!storeId) return;

    const cached = await getCachedStore(String(storeId));
    if (cached) setStore(cached);
    if (!navigator.onLine) return;

    const { data } = await supabase.from('stores').select('id,code,name').eq('id', storeId).single();
    if (data) setStore((current) => ({ ...(current ?? {}), ...data }));
  }

  async function loadSales() {
    if (!storeId) return;
    const cached = await getCachedSales(storeId);
    setSales(cached);
    if (!navigator.onLine) return;

    const { data } = await supabase.from('sales').select('*').eq('store_id', storeId);
    if (data) setSales(mergeById(data, cached));
  }

  async function loadPayments() {
    if (!storeId) return;
    const cached = await getCachedPayments(storeId);
    setPayments(cached);
    if (!navigator.onLine) return;

    const { data } = await supabase.from('payments').select('*').eq('store_id', storeId).order('created_at', { ascending: false });
    if (data) setPayments(mergeById(data, cached));
  }

  async function loadSaleItems() {
    const cached = await getCachedSaleItems();
    setSaleItemsData(cached);
    if (!navigator.onLine) return;

    const { data } = await supabase.from('sale_items').select('*');
    if (data) setSaleItemsData(mergeById(data, cached));
  }

  async function loadChanges() {
    if (!storeId) return;
    const cached = await getCachedChanges(storeId);
    setChanges(cached);
    if (!navigator.onLine) return;

    const { data } = await supabase.from('change_headers').select('*').eq('store_id', storeId).order('created_at', { ascending: false });
    if (data) setChanges(mergeById(data, cached));
  }

  async function loadChangeItems() {
    const cached = await getCachedChangeItems();
    setChangeItems(cached);
    if (!navigator.onLine) return;

    const { data } = await supabase.from('change_items').select('*');
    if (data) setChangeItems(mergeById(data, cached));
  }

  function addSaleItem() {
    const product = saleProducts.find((item) => item.id === selectedProductId);
    if (!product) {
      alert('Selecciona un producto.');
      return;
    }

    if (quantity <= 0) {
      alert('La cantidad debe ser mayor que cero.');
      return;
    }

    const unitPrice = Number(product.sale_price ?? product.price ?? 0);
    const existingItem = saleItems.find((item) => item.product_id === product.id);
    if (existingItem) {
      setSaleItems(
        saleItems.map((item) =>
          item.product_id === product.id
            ? { ...item, quantity: item.quantity + quantity, subtotal: (item.quantity + quantity) * item.unit_price }
            : item,
        ),
      );
    } else {
      setSaleItems([
        ...saleItems,
        {
          product_id: product.id,
          product_name: product.name,
          quantity,
          unit_price: unitPrice,
          subtotal: quantity * unitPrice,
        },
      ]);
    }

    setSelectedProductId('');
    setQuantity(1);
  }

  async function saveSale() {
    if (!visitId || !storeId || !user?.id) {
      alert('No hay visita activa.');
      return;
    }

    if (saleItems.length === 0 || saleDraftTotal <= 0) {
      alert('Debes agregar al menos un producto antes de guardar la venta.');
      return;
    }

    const localSale = await saveLocalSale({
      visit_id: visitId,
      store_id: storeId,
      seller_id: user.id,
      subtotal: saleDraftTotal,
      discount_total: 0,
      total: saleDraftTotal,
    });
    const saleId = String(localSale.id);
    const localItems: any[] = [];

    for (const item of saleItems) {
      localItems.push(
        await saveLocalSaleItem({
          sale_id: saleId,
          product_id: item.product_id,
          quantity: item.quantity,
          unit_price: item.unit_price,
          discount_amount: 0,
          subtotal: item.subtotal,
        }),
      );
    }

    const saleWithInventory = await applySaleToInventoryIfNeeded(saleId, user.email ?? user.id);
    setSales((current) => mergeById(current, [saleWithInventory.sale]));
    setSaleItemsData((current) => mergeById(current, localItems));
    setSaleItems([]);
    void processSyncQueue();
    advanceStep('change');
  }

  function addChangeItem(direction: 'received' | 'delivered') {
    const product = products.find((item) => item.id === movementProductId);
    if (!product) {
      alert('Selecciona un producto.');
      return;
    }

    if (movementQuantity <= 0) {
      alert('La cantidad debe ser mayor que cero.');
      return;
    }

    const setter = direction === 'received' ? setReturnedItems : setDeliveredItems;
    const currentItems = direction === 'received' ? returnedItems : deliveredItems;
    const existingItem = currentItems.find((item) => item.product_id === product.id);
    const nextItems = existingItem
      ? currentItems.map((item) =>
          item.product_id === product.id ? { ...item, quantity: item.quantity + movementQuantity } : item,
        )
      : [...currentItems, { product_id: product.id, product_name: product.name, quantity: movementQuantity }];

    setter(nextItems);
    setMovementProductId('');
    setMovementQuantity(1);
  }

  async function saveChange() {
    if (!visitId || !storeId || !user?.id) {
      alert('No hay visita activa.');
      return;
    }

    if (!canSaveChange) {
      alert('Debes capturar cantidades recibidas y entregadas iguales.');
      return;
    }

    const localChange = await saveLocalChange({
      store_id: storeId,
      visit_id: visitId,
      seller_id: user.id,
      change_type: changeType,
      created_at: new Date().toISOString(),
    });
    const changeId = String(localChange.id);
    const localItems: any[] = [];

    for (const item of returnedItems) {
      localItems.push(await saveLocalChangeItem({ change_id: changeId, product_id: item.product_id, quantity: item.quantity, direction: 'received' }));
    }
    for (const item of deliveredItems) {
      localItems.push(await saveLocalChangeItem({ change_id: changeId, product_id: item.product_id, quantity: item.quantity, direction: 'delivered' }));
    }

    const changeWithInventory = await applyChangeToInventoryIfNeeded(changeId, user.email ?? user.id);
    setChanges((current) => mergeById(current, [changeWithInventory.change]));
    setChangeItems((current) => mergeById(current, localItems));
    setReturnedItems([]);
    setDeliveredItems([]);
    setChangeType('');
    void processSyncQueue();
    advanceStep('remission');
  }

  function skipChange() {
    if (flowKey) localStorage.setItem(`${flowKey}:no-change`, '1');
    advanceStep('remission');
  }

  function generateRemission() {
    if (!hasSale) {
      alert('Debes registrar la venta antes de generar la remision.');
      return;
    }

    setRemissionGenerated(true);
    if (flowKey) localStorage.setItem(`${flowKey}:remission`, '1');
    advanceStep('payment');
  }

  async function savePayment() {
    if (!visitId || !storeId || !user?.id) {
      alert('No hay visita activa.');
      return;
    }

    if (!canSavePayment) {
      alert('El pago debe ser mayor que cero y no exceder el saldo de la visita.');
      return;
    }

    const localPayment = await saveLocalPayment({
      store_id: storeId,
      seller_id: user.id,
      visit_id: visitId,
      amount: Number(paymentAmount),
      reference: paymentReference,
      status: 'capturado',
      paid_at: new Date().toISOString(),
    });

    setPayments((current) => mergeById(current, [localPayment]));
    setPaymentAmount('');
    setPaymentReference('');
    void processSyncQueue();
    advanceStep('receipt');
  }

  function generateReceipt() {
    if (currentVisitBalance > 0) {
      alert('Registra el pago antes de generar el recibo.');
      return;
    }

    setReceiptGenerated(true);
    if (flowKey) localStorage.setItem(`${flowKey}:receipt`, '1');
    advanceStep('finish');
  }

  async function finalizeVisit() {
    if (!visitId || !storeId || !user?.id) {
      alert('No hay visita activa.');
      return;
    }

    if (step !== 'finish' || !hasSale || !hasChangeStepDone || !remissionGenerated || !receiptGenerated) {
      alert('Completa los pasos obligatorios antes de finalizar la visita.');
      return;
    }

    await saveLocalVisit({
      id: visitId,
      store_id: storeId,
      seller_id: user.id,
      route_id: routeId || null,
      status: 'cerrada',
      departure_at: new Date().toISOString(),
    });

    await showCompletion();
    void processSyncQueue();
  }

  async function showCompletion() {
    if (!routeId || !user?.id) {
      setCompletion({ nextStop: null, remainingStores: 0, routeCompleted: true });
      return;
    }

    const [routeStops, routeVisits] = await Promise.all([getCachedRouteStops(routeId), getCachedVisits(routeId, user.id)]);
    const progress = calculateRouteProgress(routeStops as unknown as RouteStoreStop[], routeVisits as never);
    await saveCachedRouteProgress(routeId, user.id, progress.nextStop?.store_id ?? null);
    setCompletion({
      nextStop: progress.nextStop,
      remainingStores: progress.pendingStores,
      routeCompleted: !progress.nextStop,
    });
  }

  async function finishJourney() {
    if (!routeId || !user?.id) return;

    const activeExecution = await getActiveSellerRouteExecutionOfflineFirst(user.id).catch(() => null);
    if (activeExecution?.status === 'active') {
      await completeRouteExecutionOffline(activeExecution.id);
    }

    const routeStops = (await getCachedRouteStops(routeId)) as unknown as RouteStoreStop[];
    setJourneySummary(await buildJourneySummary(routeStops));
    void processSyncQueue();
  }

  async function buildJourneySummary(routeStops: RouteStoreStop[]): Promise<JourneySummary> {
    const storeIds = routeStops.map((stop) => stop.store_id);
    const [routeVisits, storeSales, storePayments, storeChanges, allSaleItems, allChangeItems] = await Promise.all([
      user?.id && routeId ? getCachedVisits(routeId, user.id) : Promise.resolve([]),
      Promise.all(storeIds.map((id) => getCachedSales(id))),
      Promise.all(storeIds.map((id) => getCachedPayments(id))),
      Promise.all(storeIds.map((id) => getCachedChanges(id))),
      getCachedSaleItems(),
      getCachedChangeItems(),
    ]);
    const flatSales = storeSales.flat();
    const flatPayments = storePayments.flat();
    const flatChanges = storeChanges.flat();
    const saleIds = new Set(flatSales.map((sale) => sale.id));
    const changeIds = new Set(flatChanges.map((change) => change.id));
    const firstArrival = routeVisits
      .map((visit) => (visit.arrival_at ? new Date(String(visit.arrival_at)).getTime() : 0))
      .filter(Boolean)
      .sort((left, right) => left - right)[0];

    return {
      visitedStores: routeVisits.filter((visit) => visit.status === 'cerrada' || visit.status === 'completada').length,
      salesCount: flatSales.length,
      soldProducts: allSaleItems.filter((item) => saleIds.has(item.sale_id)).reduce((sum, item) => sum + Number(item.quantity || 0), 0),
      changedProducts: allChangeItems
        .filter((item) => changeIds.has(item.change_id) && item.direction === 'received')
        .reduce((sum, item) => sum + Number(item.quantity || 0), 0),
      collected: flatPayments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0),
      elapsedMinutes: firstArrival ? Math.max(Math.round((Date.now() - firstArrival) / 60000), 0) : 0,
    };
  }

  function goToNextStore() {
    if (!completion?.nextStop || !routeId) return;
    navigate(`/visit/${completion.nextStop.store_id}?routeId=${routeId}&activation=MANUAL&guided=1`);
  }

  const storeName = String(store?.name ?? 'Tienda sin nombre');

  if (loading) {
    return (
      <div style={pageStyle}>
        <p>Cargando visita...</p>
      </div>
    );
  }

  if (journeySummary) {
    return (
      <div style={pageStyle}>
        <section style={panelStyle}>
          <p className="section-kicker">Resumen de jornada</p>
          <h1>Jornada finalizada</h1>
          <Summary label="Tiendas visitadas" value={journeySummary.visitedStores} />
          <Summary label="Ventas realizadas" value={journeySummary.salesCount} />
          <Summary label="Productos vendidos" value={journeySummary.soldProducts} />
          <Summary label="Productos cambiados" value={journeySummary.changedProducts} />
          <Summary label="Cobranza" value={`$${journeySummary.collected.toFixed(2)}`} />
          <Summary label="Tiempo de jornada" value={`${journeySummary.elapsedMinutes} min`} />
          <button type="button" style={{ ...primaryButtonStyle, marginTop: '16px' }} onClick={() => navigate('/liquidacion')}>
            IR A LIQUIDACION
          </button>
        </section>
      </div>
    );
  }

  if (completion) {
    const nextLocation = getPrimaryLocation(completion.nextStop);

    return (
      <div style={pageStyle}>
        <section style={panelStyle}>
          <h1>{completion.routeCompleted ? 'RUTA COMPLETADA' : 'VISITA COMPLETADA'}</h1>
          {completion.routeCompleted ? (
            <>
              <p>Has terminado todas las visitas programadas.</p>
              <button type="button" onClick={() => void finishJourney()} style={primaryButtonStyle}>
                FINALIZAR JORNADA
              </button>
            </>
          ) : (
            <>
              <p>La visita fue registrada correctamente.</p>
              <Summary label="Proxima tienda" value={completion.nextStop?.stores?.name ?? 'Tienda sin nombre'} />
              <Summary label="Direccion" value={nextLocation?.address ?? 'Sin direccion registrada'} />
              <Summary label="Distancia" value="No disponible" />
              <Summary label="Tiendas restantes" value={completion.remainingStores} />
              <button type="button" onClick={goToNextStore} style={{ ...primaryButtonStyle, marginTop: '16px' }}>
                IR A LA SIGUIENTE TIENDA
              </button>
            </>
          )}
        </section>
      </div>
    );
  }

  return (
    <div style={pageStyle}>
      <section style={panelStyle}>
        <p className="section-kicker">Visita en curso</p>
        <h1>{storeName}</h1>
        <Summary label="Direccion" value={currentLocation?.address ?? 'Sin direccion registrada'} />
        <Summary label="Responsable" value={String(store?.responsible ?? store?.manager ?? 'No registrado')} />
        <Summary label="Horario" value={String(store?.schedule ?? store?.business_hours ?? 'No registrado')} />
        <Summary label="Observaciones" value={currentLocation?.reference ?? String(store?.notes ?? 'Sin observaciones')} />
        <Summary label="Distancia" value="No disponible" />
        <Summary label="Estado" value="En curso" />
      </section>

      <section style={panelStyle}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: '6px' }}>
          {guidedSteps.map((item, index) => (
            <div
              key={item.key}
              title={item.label}
              style={{
                height: '8px',
                borderRadius: '999px',
                background: index <= activeStepIndex ? '#2563eb' : '#dbe4ef',
              }}
            />
          ))}
        </div>
        <h2>{guidedSteps[activeStepIndex]?.label}</h2>
        {renderCurrentStep()}
      </section>
    </div>
  );

  function renderCurrentStep() {
    if (step === 'sale') {
      return (
        <div style={{ display: 'grid', gap: '12px' }}>
          <label>
            Producto
            <select value={selectedProductId} onChange={(event) => setSelectedProductId(event.target.value)} style={inputStyle}>
              <option value="">Selecciona un producto</option>
              {saleProducts.map((product) => (
                <option key={product.id} value={product.id}>
                  {product.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Cantidad
            <input type="number" min="1" value={quantity} onChange={(event) => setQuantity(Number(event.target.value))} style={inputStyle} />
          </label>
          <button type="button" onClick={addSaleItem} style={secondaryButtonStyle}>
            AGREGAR PRODUCTO
          </button>
          {saleItems.map((item) => (
            <Summary key={item.product_id} label={item.product_name} value={`${item.quantity} - $${Number(item.subtotal).toFixed(2)}`} />
          ))}
          <Summary label="Total" value={`$${saleDraftTotal.toFixed(2)}`} />
          <button type="button" onClick={() => void saveSale()} disabled={saleItems.length === 0} style={primaryButtonStyle}>
            GUARDAR VENTA
          </button>
        </div>
      );
    }

    if (step === 'change') {
      return (
        <div style={{ display: 'grid', gap: '12px' }}>
          <label>
            Tipo de cambio
            <select value={changeType} onChange={(event) => setChangeType(event.target.value)} style={inputStyle}>
              <option value="">Selecciona una opcion</option>
              <option value="vencido">Producto vencido</option>
              <option value="danado">Producto danado</option>
              <option value="rotacion">Baja rotacion</option>
            </select>
          </label>
          <label>
            Producto
            <select value={movementProductId} onChange={(event) => setMovementProductId(event.target.value)} style={inputStyle}>
              <option value="">Selecciona un producto</option>
              {products.map((product) => (
                <option key={product.id} value={product.id}>
                  {product.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Cantidad
            <input
              type="number"
              min="1"
              value={movementQuantity}
              onChange={(event) => setMovementQuantity(Number(event.target.value))}
              style={inputStyle}
            />
          </label>
          <button type="button" onClick={() => addChangeItem('received')} style={secondaryButtonStyle}>
            AGREGAR RETIRADO
          </button>
          <button type="button" onClick={() => addChangeItem('delivered')} style={secondaryButtonStyle}>
            AGREGAR ENTREGADO
          </button>
          <Summary label="Retirado" value={returnedItemsTotal} />
          <Summary label="Entregado" value={deliveredItemsTotal} />
          <button type="button" onClick={() => void saveChange()} disabled={!canSaveChange} style={primaryButtonStyle}>
            GUARDAR CAMBIO
          </button>
          <button type="button" onClick={skipChange} style={secondaryButtonStyle}>
            NO HUBO CAMBIOS
          </button>
        </div>
      );
    }

    if (step === 'remission') {
      return (
        <div>
          <Summary label="Venta" value={`$${currentVisitTotal.toFixed(2)}`} />
          <Summary label="Productos vendidos" value={currentVisitSaleItems.reduce((sum, item) => sum + Number(item.quantity || 0), 0)} />
          <Summary label="Productos cambiados" value={currentVisitChangeItems.reduce((sum, item) => sum + Number(item.quantity || 0), 0)} />
          <button type="button" onClick={generateRemission} style={{ ...primaryButtonStyle, marginTop: '16px' }}>
            GENERAR REMISION
          </button>
        </div>
      );
    }

    if (step === 'payment') {
      return (
        <div style={{ display: 'grid', gap: '12px' }}>
          <Summary label="Saldo de la visita" value={`$${currentVisitBalance.toFixed(2)}`} />
          {currentVisitBalance > 0 ? (
            <>
              <label>
                Monto recibido
                <input type="number" value={paymentAmount} onChange={(event) => setPaymentAmount(event.target.value)} style={inputStyle} />
              </label>
              <label>
                Referencia
                <input value={paymentReference} onChange={(event) => setPaymentReference(event.target.value)} style={inputStyle} />
              </label>
              <button type="button" onClick={() => setPaymentAmount(currentVisitBalance.toString())} style={secondaryButtonStyle}>
                LIQUIDAR CUENTA
              </button>
              <button type="button" onClick={() => void savePayment()} disabled={!canSavePayment} style={primaryButtonStyle}>
                GUARDAR PAGO
              </button>
            </>
          ) : (
            <button type="button" onClick={() => advanceStep('receipt')} style={primaryButtonStyle}>
              CONTINUAR
            </button>
          )}
        </div>
      );
    }

    if (step === 'receipt') {
      return (
        <div>
          <Summary label="Cobrado" value={`$${currentVisitCollected.toFixed(2)}`} />
          <button type="button" onClick={generateReceipt} style={primaryButtonStyle}>
            GENERAR RECIBO
          </button>
        </div>
      );
    }

    return (
      <div>
        <Summary label="Venta" value={`$${currentVisitTotal.toFixed(2)}`} />
        <Summary label="Cobrado" value={`$${currentVisitCollected.toFixed(2)}`} />
        <Summary label="Saldo" value={`$${currentVisitBalance.toFixed(2)}`} />
        <button type="button" onClick={() => void finalizeVisit()} style={primaryButtonStyle}>
          FINALIZAR VISITA
        </button>
      </div>
    );
  }
}

function Summary({ label, value }: { label: string; value: string | number }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', padding: '8px 0', borderBottom: '1px solid #edf2f7' }}>
      <span style={{ color: '#64748b' }}>{label}</span>
      <strong style={{ textAlign: 'right' }}>{value}</strong>
    </div>
  );
}
