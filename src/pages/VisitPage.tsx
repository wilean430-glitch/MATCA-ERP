import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Printer } from 'lucide-react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import { getActiveSellerRouteExecutionOfflineFirst, getPrimaryLocation, updateRouteExecutionCurrentStoreOffline } from '@/domain/routes/routeExecution';
import type { RouteStoreStop, RouteVisit } from '@/domain/routes/types';
import type { VisitaTienda } from '@/domain/seller-operation';
import { calculateSellerRouteProgress } from '@/features/seller/operation/sellerRouteProgress';
import {
  buildCashPayment,
  calculateCashChange,
  sellerPaymentMethods,
  validateCashPaymentDraft,
  validatePaymentCanBeRegistered,
  type SellerPaymentMethod,
} from '@/features/seller/payment/sellerPaymentFlow';
import {
  buildAutomaticRemission,
  buildChange,
  buildSale,
  buildSaleDraftItem,
  cancelSaleThroughDomain,
  createEmptyChangeDraft,
  filterSellableProducts,
  getVisualInventory,
  mapInventoryRecords,
  mapPersistedSaleItemsToDraft,
  setSaleDraftQuantity,
  upsertSaleDraftItem,
  validateChangeDraft,
  validateSaleDraft,
  type ChangeDraft,
  type ChangeDraftItem,
  type ChangeReasonOption,
  type RemissionDraft,
  type SaleDraftItem,
} from '@/features/seller/visit/sellerCommercialFlow';
import {
  downloadPdfDocument,
  buildCommercialDocumentFolios,
  buildCommercialDocumentSeed,
  isAndroidDevice,
  mapPaymentReceiptToPrintableData,
  mapRemissionToPrintableData,
  openPdfPreview,
  printHtmlDocument,
  printWithRawBt,
  PrintCenterDialog,
  renderThermal58mmText,
  requirePrintTemplate,
  type HtmlPrintOutput,
  type PdfPrintOutput,
  type PrintablePaymentReceiptData,
  type PrintableRemissionData,
  type PrintCenterActionId,
} from '@/features/printing';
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
  toLocalVisitPayloadWithProspect,
  type StoreCommercialInfo,
} from '@/features/seller/visit/sellerVisitFlow';
import { getCurrentPosition } from '@/lib/gps/location';
import { cacheProducts, getCachedProducts, getLocalInventoryForSeller } from '@/lib/offline/localInventoryRepository';
import { getCachedRouteStops, getCachedStore, saveCachedRouteProgress } from '@/lib/offline/localRouteRepository';
import { getCachedChangeItems, getCachedChanges, saveLocalChange, saveLocalChangeItem } from '@/lib/offline/localChangesRepository';
import { getCachedSaleItems, getCachedSales, saveLocalPayment, saveLocalSale, saveLocalSaleItem } from '@/lib/offline/localSalesRepository';
import { getCachedVisits, saveLocalVisit } from '@/lib/offline/localVisitRepository';
import { processSyncQueue, startAutoSync } from '@/lib/offline/syncProcessor';
import { supabase } from '@/lib/supabase/client';

type ScreenState = 'STORE_INFO' | 'VISIT_ACTIVE' | 'COMMERCIAL_FLOW' | 'VISIT_DONE' | 'VISIT_REQUEUED' | 'VISIT_ALREADY_CLOSED';
type CommercialStep = 'CHANGES' | 'SALE' | 'REMISSION' | 'WAIT_PAYMENT';
type VisitCompletion = {
  title: string;
  message: string;
  nextStop: RouteStoreStop | null;
  remainingStores: number;
  storeName: string;
  result: string;
  productsSold: number;
  productsChanged: number;
  total: number;
  finishedAt: string;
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

const remissionDocumentStyle = {
  display: 'grid',
  gap: '14px',
  marginTop: '14px',
  padding: '16px',
  border: '1px solid #d8e0ea',
  borderRadius: '10px',
  background: '#fbfcfe',
} satisfies CSSProperties;

const remissionHeaderStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
  gap: '10px',
  padding: '14px',
  border: '1px solid #dbe3ee',
  borderRadius: '8px',
  background: '#fff',
} satisfies CSSProperties;

const documentSectionStyle = {
  display: 'grid',
  gap: '10px',
  padding: '14px',
  border: '1px solid #e2e8f0',
  borderRadius: '8px',
  background: '#fff',
} satisfies CSSProperties;

const documentTitleStyle = {
  margin: 0,
  paddingBottom: '8px',
  borderBottom: '1px solid #e2e8f0',
  fontSize: '15px',
  letterSpacing: 0,
} satisfies CSSProperties;

const sectionTotalStyle = {
  display: 'flex',
  justifyContent: 'space-between',
  gap: '12px',
  paddingTop: '10px',
  borderTop: '1px solid #e2e8f0',
} satisfies CSSProperties;

const changeGroupStyle = {
  display: 'grid',
  gap: '10px',
  padding: '12px',
  border: '1px solid #dbe3ee',
  borderRadius: '8px',
  background: '#f8fafc',
} satisfies CSSProperties;

const dualTableGridStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
  gap: '12px',
} satisfies CSSProperties;

const summaryGridStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))',
  gap: '10px',
} satisfies CSSProperties;

const totalDueStyle = {
  display: 'grid',
  gap: '4px',
  padding: '16px',
  borderRadius: '8px',
  background: '#17202a',
  color: '#fff',
  textAlign: 'right',
} satisfies CSSProperties;

const successNoticeStyle = {
  padding: '10px 12px',
  border: '1px solid #86efac',
  borderRadius: '8px',
  background: '#f0fdf4',
  color: '#166534',
  fontWeight: 800,
} satisfies CSSProperties;

const warningNoticeStyle = {
  padding: '10px 12px',
  border: '1px solid #facc15',
  borderRadius: '8px',
  background: '#fefce8',
  color: '#854d0e',
  fontWeight: 800,
} satisfies CSSProperties;

const modalOverlayStyle = {
  position: 'fixed',
  inset: 0,
  zIndex: 60,
  display: 'grid',
  placeItems: 'center',
  padding: '18px',
  background: 'rgba(15, 23, 42, 0.48)',
} satisfies CSSProperties;

const modalCardStyle = {
  width: 'min(520px, 100%)',
  display: 'grid',
  gap: '12px',
  padding: '18px',
  borderRadius: '10px',
  background: '#fff',
  border: '1px solid #d6dee8',
} satisfies CSSProperties;

export function VisitPage() {
  const { storeId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { profile, user } = useAuth();
  const routeId = searchParams.get('routeId') ?? '';
  const returnTo = searchParams.get('returnTo') ?? '';
  const prospectId = searchParams.get('prospectId') ?? '';
  const prospectSaleFields = prospectId ? { prospect_id: prospectId } : {};

  const [store, setStore] = useState<Record<string, unknown> | null>(null);
  const [products, setProducts] = useState<Record<string, unknown>[]>([]);
  const [sales, setSales] = useState<Record<string, unknown>[]>([]);
  const [saleItems, setSaleItems] = useState<Record<string, unknown>[]>([]);
  const [inventoryRecords, setInventoryRecords] = useState<Record<string, unknown>[]>([]);
  const [routeStops, setRouteStops] = useState<RouteStoreStop[]>([]);
  const [routeVisits, setRouteVisits] = useState<RouteVisit[]>([]);
  const [domainVisit, setDomainVisit] = useState<VisitaTienda | null>(null);
  const [screenState, setScreenState] = useState<ScreenState>('STORE_INFO');
  const [commercialStep, setCommercialStep] = useState<CommercialStep>('CHANGES');
  const [completion, setCompletion] = useState<VisitCompletion | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [noSaleReason, setNoSaleReason] = useState('');
  const [tenderoReason, setTenderoReason] = useState('');
  const [closedStorePhoto, setClosedStorePhoto] = useState<File | null>(null);
  const [selectedProductId, setSelectedProductId] = useState('');
  const [selectedChangeQuantity, setSelectedChangeQuantity] = useState(1);
  const [saleDraftItems, setSaleDraftItems] = useState<SaleDraftItem[]>([]);
  const [saleId, setSaleId] = useState('');
  const [cancellationReason, setCancellationReason] = useState('');
  const [changeDrafts, setChangeDrafts] = useState<ChangeDraft[]>([]);
  const [activeChange, setActiveChange] = useState<ChangeDraft>(() => createEmptyChangeDraft());
  const [changesConfirmed, setChangesConfirmed] = useState(false);
  const [remissionPrinted, setRemissionPrinted] = useState(false);
  const [lastPrintedRemissionHash, setLastPrintedRemissionHash] = useState('');
  const [remissionPrintMessage, setRemissionPrintMessage] = useState<{ kind: 'success' | 'warning'; text: string } | null>(null);
  const [lastRemissionPrintChannel, setLastRemissionPrintChannel] = useState<'browser' | 'rawbt' | null>(null);
  const [printCenterOpen, setPrintCenterOpen] = useState(false);
  const [rawBtPrinting, setRawBtPrinting] = useState(false);
  const [paymentConfirmationOpen, setPaymentConfirmationOpen] = useState(false);
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState<SellerPaymentMethod>('EFECTIVO');
  const [cashReceived, setCashReceived] = useState('');
  const [paymentMessage, setPaymentMessage] = useState('');
  const [paymentRegistered, setPaymentRegistered] = useState(false);
  const cashReceivedInputRef = useRef<HTMLInputElement | null>(null);
  const rawBtPrintingRef = useRef(false);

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
  const sellableProducts = useMemo(() => filterSellableProducts(products), [products]);
  const sellerInventory = useMemo(() => mapInventoryRecords(inventoryRecords), [inventoryRecords]);
  const visualInventory = useMemo(
    () => getVisualInventory({ inventory: sellerInventory, saleItems: saleDraftItems, changes: changeDrafts }),
    [changeDrafts, saleDraftItems, sellerInventory],
  );
  const activeSale = useMemo(() => {
    if (!domainVisit || !user?.id || !storeId || !saleId) return null;
    return buildSale({
      saleId,
      visitId: domainVisit.id,
      sellerId: user.id,
      storeId: String(storeId),
      items: saleDraftItems,
    });
  }, [domainVisit, saleDraftItems, saleId, storeId, user?.id]);
  const remissionDraft = useMemo<RemissionDraft | null>(() => {
    if (!activeSale || saleDraftItems.length === 0) return null;
    return buildAutomaticRemission({
      remissionId: `remission:${activeSale.id}`,
      sale: activeSale,
      changes: changeDrafts.map((change) => buildChange({
        change,
        visitId: activeSale.visitId,
        sellerId: activeSale.sellerId,
        storeId: activeSale.storeId,
      })),
    });
  }, [activeSale, changeDrafts, saleDraftItems.length]);
  const salePieces = saleDraftItems.reduce((sum, item) => sum + item.quantity, 0);
  const saleTotal = saleDraftItems.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
  const sellerName = profile?.display_name || profile?.full_name || user?.email || 'Vendedor';
  const documentFolios = useMemo(
    () => buildCommercialDocumentFolios(buildCommercialDocumentSeed({
      visitId: domainVisit?.id,
      saleId,
      storeId: String(storeId ?? ''),
    })),
    [domainVisit?.id, saleId, storeId],
  );
  const currentRemissionHash = remissionDraft?.remission.contentHash ?? '';
  const remissionOutdated = Boolean(remissionPrinted && lastPrintedRemissionHash && currentRemissionHash && lastPrintedRemissionHash !== currentRemissionHash);
  const rawBtAvailable = useMemo(() => isAndroidDevice(), []);
  const cashReceivedAmount = Number(cashReceived || 0);
  const cashChange = calculateCashChange({ method: selectedPaymentMethod, total: saleTotal, received: cashReceivedAmount });
  const attemptNumber = domainVisit?.state === 'EN_SEGUNDO_INTENTO' || domainVisit?.state === 'REENVIADA_AL_FINAL' ? 2 : 1;

  const loadVisit = useCallback(async () => {
    if (!storeId || !user?.id) {
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const [cachedStore, cachedProducts, cachedSales, cachedSaleItems, cachedInventory, cachedStops, cachedVisits, cachedChanges, cachedChangeItems] = await Promise.all([
        getCachedStore(String(storeId)).catch(() => null),
        getCachedProducts().catch(() => []),
        getCachedSales(String(storeId)).catch(() => []),
        getCachedSaleItems().catch(() => []),
        getLocalInventoryForSeller(user.id).catch(() => []),
        routeId ? getCachedRouteStops(routeId).catch(() => []) : Promise.resolve([]),
        routeId ? getCachedVisits(routeId, user.id).catch(() => []) : Promise.resolve([]),
        getCachedChanges(String(storeId)).catch(() => []),
        getCachedChangeItems().catch(() => []),
      ]);

      setStore(cachedStore ?? null);
      setProducts(cachedProducts);
      setSales(cachedSales);
      setSaleItems(cachedSaleItems);
      setInventoryRecords(cachedInventory);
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
      const currentSale = findCurrentSale(cachedSales, mappedVisit.id);
      if (currentSale) {
        const currentSaleId = String(currentSale.id ?? currentSale.local_id);
        const restoredChangesConfirmed = Boolean(currentSale.seller_flow_changes_confirmed_at);
        const restoredRemissionPrinted = Boolean(currentSale.seller_flow_remission_printed_at);
        const restoredPaymentStarted = Boolean(currentSale.seller_flow_payment_started_at);
        const restoredRemissionHash = String(currentSale.seller_flow_remission_hash ?? '');
        setSaleId(currentSaleId);
        setChangesConfirmed(restoredChangesConfirmed);
        setRemissionPrinted(restoredRemissionPrinted);
        setLastPrintedRemissionHash(restoredRemissionHash);
        setCommercialStep(resolveCommercialStep({
          changesConfirmed: restoredChangesConfirmed,
          remissionPrinted: restoredRemissionPrinted,
          paymentStarted: restoredPaymentStarted,
        }));
        setSaleDraftItems(mapPersistedSaleItemsToDraft({
          saleItems: cachedSaleItems.filter((item) => String(item.sale_id ?? '') === currentSaleId),
          products: cachedProducts,
        }));
      } else {
        setSaleId(createVisitSaleId(mappedVisit.id));
        setSaleDraftItems([]);
        setChangesConfirmed(false);
        setRemissionPrinted(false);
        setLastPrintedRemissionHash('');
        setPaymentRegistered(false);
        setCommercialStep('CHANGES');
      }
      setChangeDrafts(mapPersistedChangesToDrafts(cachedChanges, cachedChangeItems, cachedProducts, mappedVisit.id));
      setScreenState(currentSale && mappedVisit.state !== 'FINALIZADA' ? 'COMMERCIAL_FLOW' : resolveScreenState(mappedVisit, Boolean(currentVisit)));
    } finally {
      setLoading(false);
    }
  }, [routeId, storeId, user?.id]);

  useEffect(() => startAutoSync(), []);

  useEffect(() => {
    void loadVisit();
  }, [loadVisit]);

  useEffect(() => {
    if (commercialStep !== 'WAIT_PAYMENT') return;
    window.setTimeout(() => cashReceivedInputRef.current?.focus(), 80);
  }, [commercialStep]);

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

  function startSaleFlow() {
    if (!domainVisit) return;
    setSaleId((current) => current || createVisitSaleId(domainVisit.id));
    setCommercialStep('CHANGES');
    setScreenState('COMMERCIAL_FLOW');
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

  async function addSelectedProduct() {
    if (!domainVisit || !user?.id || !storeId || !saleId) return;
    if (!changesConfirmed) {
      alert('Primero confirma cambios para habilitar la venta.');
      return;
    }
    if (commercialStep === 'WAIT_PAYMENT') {
      alert('La venta ya entro a cobro y no puede modificarse.');
      return;
    }
    const product = sellableProducts.find((item) => String(item.id ?? item.local_id ?? item.remote_id) === selectedProductId);
    if (!product) {
      alert('Selecciona un producto.');
      return;
    }

    const nextItems = upsertSaleDraftItem(saleDraftItems, buildSaleDraftItem(product, 1));
    await updateSaleDraft(nextItems);
    setSelectedProductId('');
  }

  async function changeSaleQuantity(productId: string, quantity: number) {
    if (commercialStep === 'WAIT_PAYMENT') {
      alert('La venta ya entro a cobro y no puede modificarse.');
      return;
    }
    await updateSaleDraft(setSaleDraftQuantity(saleDraftItems, productId, quantity));
  }

  async function updateSaleDraft(nextItems: SaleDraftItem[]) {
    if (!domainVisit || !user?.id || !storeId || !saleId || saving) return;

    setSaving(true);
    try {
      if (nextItems.length === 0) {
        await cancelCurrentSale();
        return;
      }

      const sale = buildSale({
        saleId,
        visitId: domainVisit.id,
        sellerId: user.id,
        storeId: String(storeId),
        items: nextItems,
      });
      const validation = validateSaleDraft({ sale, inventory: sellerInventory });
      if (!validation.allowed) {
        alert(validation.message);
        return;
      }

      await persistSaleDraft(nextItems);
      setSaleDraftItems(nextItems);
    } finally {
      setSaving(false);
    }
  }

  async function persistSaleDraft(nextItems: SaleDraftItem[]) {
    if (!domainVisit || !user?.id || !storeId || !saleId) return;

    const total = nextItems.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
    const sale = await saveLocalSale({
      id: saleId,
      visit_id: domainVisit.id,
      store_id: storeId,
      seller_id: user.id,
      ...prospectSaleFields,
      subtotal: total,
      discount_total: 0,
      total,
      status: 'capturada',
      updated_at: new Date().toISOString(),
    });
    const nextByProduct = new Map(nextItems.map((item) => [item.productId, item]));
    const previousIds = saleItems
      .filter((item) => String(item.sale_id ?? '') === saleId)
      .map((item) => String(item.product_id ?? ''))
      .filter(Boolean);
    const productIds = [...new Set([...previousIds, ...nextByProduct.keys()])];
    const savedItems: Record<string, unknown>[] = [];

    for (const productId of productIds) {
      const item = nextByProduct.get(productId);
      savedItems.push(await saveLocalSaleItem({
        id: `sale_item:${saleId}:${productId}`,
        sale_id: saleId,
        product_id: productId,
        quantity: item?.quantity ?? 0,
        unit_price: item?.unitPrice ?? 0,
        discount_amount: 0,
        subtotal: item ? item.quantity * item.unitPrice : 0,
      }));
    }

    setSales((current) => mergeById(current, [sale]));
    setSaleItems((current) => mergeById(current.filter((item) => String(item.sale_id ?? '') !== saleId), savedItems));
    void processSyncQueue();
  }

  async function cancelCurrentSale() {
    if (!domainVisit || !activeSale || !user?.id) return;

    const result = cancelSaleThroughDomain({
      sale: activeSale,
      visit: domainVisit,
      reason: cancellationReason,
      userId: user.id,
    });
    if (!result.decision.allowed) {
      const firstError = result.decision.validations.find((validation) => !validation.allowed);
      alert(firstError?.message ?? 'No fue posible cancelar la venta.');
      return;
    }

    await saveLocalSale({
      id: activeSale.id,
      visit_id: activeSale.visitId,
      store_id: activeSale.storeId,
      seller_id: activeSale.sellerId,
      ...prospectSaleFields,
      subtotal: 0,
      discount_total: 0,
      total: 0,
      status: 'cancelada',
      updated_at: new Date().toISOString(),
    });
    await persistVisit(result.visit);
    setSaleDraftItems([]);
    setDomainVisit(result.visit);
    await completeVisit(result.visit, 'VISIT_DONE', 'VISITA COMPLETADA', 'La venta fue cancelada y la visita quedo registrada como sin venta.');
  }

  function updateActiveChangeReason(reason: ChangeReasonOption) {
    if (changesConfirmed) return;
    setActiveChange((current) => ({ ...current, reason }));
  }

  function addChangeProduct(direction: 'received' | 'delivered') {
    if (changesConfirmed) {
      alert('Los cambios ya fueron confirmados y no pueden modificarse.');
      return;
    }
    const product = sellableProducts.find((item) => String(item.id ?? item.local_id ?? item.remote_id) === selectedProductId);
    if (!product) {
      alert('Selecciona un producto.');
      return;
    }

    const quantity = Math.max(1, Math.floor(Number(selectedChangeQuantity) || 1));
    const item = buildSaleDraftItem(product, quantity);
    setActiveChange((current) => ({
      ...current,
      [direction === 'received' ? 'receivedItems' : 'deliveredItems']: upsertChangeItem(
        direction === 'received' ? current.receivedItems : current.deliveredItems,
        { productId: item.productId, productName: item.productName, quantity },
      ),
    }));
    setSelectedProductId('');
    setSelectedChangeQuantity(1);
  }

  function changeActiveChangeQuantity(direction: 'received' | 'delivered', productId: string, quantity: number) {
    if (changesConfirmed) {
      alert('Los cambios ya fueron confirmados y no pueden modificarse.');
      return;
    }
    setActiveChange((current) => ({
      ...current,
      [direction === 'received' ? 'receivedItems' : 'deliveredItems']: setChangeItemQuantity(
        direction === 'received' ? current.receivedItems : current.deliveredItems,
        productId,
        quantity,
      ),
    }));
  }

  async function saveActiveChange() {
    if (!activeSale || !domainVisit || !user?.id || !storeId) return null;
    if (changesConfirmed) {
      alert('Los cambios ya fueron confirmados y no pueden modificarse.');
      return null;
    }

    const change = buildChange({
      change: activeChange,
      visitId: domainVisit.id,
      sellerId: user.id,
      storeId: String(storeId),
    });
    const validation = validateChangeDraft({ change, inventory: getInventoryAfterSale() });
    if (!validation.allowed) {
      alert(validation.message);
      return null;
    }

    const savedChange = await saveLocalChange({
      id: activeChange.id,
      store_id: storeId,
      visit_id: domainVisit.id,
      seller_id: user.id,
      change_type: activeChange.reason,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    const savedItems: Record<string, unknown>[] = [];
    for (const item of activeChange.receivedItems) {
      savedItems.push(await saveLocalChangeItem({
        id: `change_item:${activeChange.id}:received:${item.productId}`,
        change_id: activeChange.id,
        product_id: item.productId,
        quantity: item.quantity,
        direction: 'received',
      }));
    }
    for (const item of activeChange.deliveredItems) {
      savedItems.push(await saveLocalChangeItem({
        id: `change_item:${activeChange.id}:delivered:${item.productId}`,
        change_id: activeChange.id,
        product_id: item.productId,
        quantity: item.quantity,
        direction: 'delivered',
      }));
    }

    setChangeDrafts((current) => [...current.filter((item) => item.id !== activeChange.id), activeChange]);
    setActiveChange(createEmptyChangeDraft());
    setSales((current) => current);
    setSaleItems((current) => current);
    void savedChange;
    void savedItems;
    void processSyncQueue();
    return activeChange;
  }

  async function confirmChanges() {
    if (!domainVisit || !user?.id || !storeId) return;
    let nextChangeDrafts = changeDrafts;

    if (hasChangeDraftContent(activeChange)) {
      const saved = await saveActiveChange();
      if (!saved) return;
      nextChangeDrafts = [...changeDrafts.filter((item) => item.id !== saved.id), saved];
    }

    for (const changeDraft of nextChangeDrafts) {
      if (!activeSale) return;
      const validation = validateChangeDraft({
        change: buildChange({
          change: changeDraft,
          visitId: domainVisit.id,
          sellerId: user.id,
          storeId: String(storeId),
        }),
        inventory: getInventoryAfterSale(),
      });
      if (!validation.allowed) {
        alert(validation.message);
        return;
      }
    }

    setChangesConfirmed(true);
    setCommercialStep('SALE');
  }

  async function continueToRemission() {
    if (!activeSale || !domainVisit || !user?.id || !storeId || !saleId) return;
    if (!changesConfirmed) {
      alert('Primero confirma cambios para continuar a remision.');
      return;
    }
    if (saleDraftItems.length === 0) {
      alert('Agrega al menos un producto vendido para confirmar la venta.');
      return;
    }

    const validation = validateSaleDraft({ sale: activeSale, inventory: sellerInventory });
    if (!validation.allowed) {
      alert(validation.message);
      return;
    }

    await persistSaleDraft(saleDraftItems);
    await saveLocalSale({
      id: saleId,
      ...prospectSaleFields,
      seller_flow_changes_confirmed_at: new Date().toISOString(),
    });
    setChangesConfirmed(true);
    setCommercialStep('REMISSION');
  }

  async function printRemission() {
    if (!remissionDraft || remissionDraft.remission.state !== 'GENERADA' || !saleId) return;
    const printedHash = String(remissionDraft.remission.contentHash ?? '');
    const printableRemission = buildPrintableRemissionData();
    if (!printableRemission) return;

    const thermalTemplate = requirePrintTemplate('thermal-58mm');
    const thermalTicket = thermalTemplate.render(printableRemission) as HtmlPrintOutput;
    const printResult = await printHtmlDocument(thermalTicket);
    if (!printResult.ok) {
      setRemissionPrintMessage({ kind: 'warning', text: printResult.reason ?? 'No fue posible imprimir la remision.' });
      return;
    }

    await persistPrintedRemission(printedHash, 'browser');
  }

  function printRemissionWithRawBt() {
    if (rawBtPrintingRef.current) return;
    if (!remissionDraft || remissionDraft.remission.state !== 'GENERADA' || !saleId) return;
    rawBtPrintingRef.current = true;
    setRawBtPrinting(true);
    try {
      const printedHash = String(remissionDraft.remission.contentHash ?? '');
      const printableRemission = buildPrintableRemissionData();
      if (!printableRemission) return;

      const rawBtTicket = renderThermal58mmText(printableRemission);
      const result = printWithRawBt(rawBtTicket);
      setRemissionPrintMessage({
        kind: result.status === 'dispatched' ? 'success' : 'warning',
        text: result.message,
      });

      if (result.status === 'dispatched') {
        void persistPrintedRemission(printedHash, 'rawbt');
      }
    } finally {
      rawBtPrintingRef.current = false;
      setRawBtPrinting(false);
    }
  }

  function downloadRemissionPdf() {
    const pdfOutput = buildRemissionPdfOutput();
    if (!pdfOutput) return;
    const result = downloadPdfDocument(pdfOutput);
    setRemissionPrintMessage({
      kind: result.status === 'downloaded' ? 'success' : 'warning',
      text: result.message,
    });
  }

  function previewRemissionPdf() {
    const pdfOutput = buildRemissionPdfOutput();
    if (!pdfOutput) return;
    const result = openPdfPreview(pdfOutput);
    setRemissionPrintMessage({
      kind: result.status === 'preview-opened' ? 'success' : 'warning',
      text: result.message,
    });
  }

  function handlePrintCenterAction(actionId: PrintCenterActionId) {
    if (actionId === 'browser-ticket') return printRemission();
    if (actionId === 'rawbt') {
      printRemissionWithRawBt();
      return;
    }
    if (actionId === 'pdf-preview') {
      previewRemissionPdf();
      return;
    }
    downloadRemissionPdf();
  }

  function buildRemissionPdfOutput(): PdfPrintOutput | null {
    const printableRemission = buildPrintableRemissionData();
    if (!printableRemission) {
      setRemissionPrintMessage({ kind: 'warning', text: 'No fue posible preparar los datos de la Remisión.' });
      return null;
    }

    try {
      return requirePrintTemplate('letter-pdf').render(printableRemission);
    } catch {
      setRemissionPrintMessage({ kind: 'warning', text: 'No fue posible generar el PDF de la Remisión.' });
      return null;
    }
  }

  function buildPrintableRemissionData(): PrintableRemissionData | null {
    if (!remissionDraft || !saleId) return null;
    const issuedAt = new Date().toISOString();
    return mapRemissionToPrintableData({
      remissionDraft,
      products,
      folios: documentFolios,
      issuedAt,
      saleId,
      visitId: remissionDraft.remission.visitId,
      customer: {
        id: String(storeId ?? ''),
        name: String(store?.name ?? 'Tienda sin nombre'),
        managerName: getStoreManagerName(store),
        address: currentLocation?.address ?? String(store?.address ?? ''),
      },
      seller: {
        id: user?.id,
        name: sellerName,
      },
      printState: remissionOutdated ? 'outdated' : remissionPrinted ? 'printed' : 'not-printed',
    });
  }

  function buildPrintablePaymentReceiptData(): PrintablePaymentReceiptData | null {
    const printableRemission = buildPrintableRemissionData();
    if (!printableRemission) return null;

    return mapPaymentReceiptToPrintableData({
      folios: documentFolios,
      issuedAt: new Date().toISOString(),
      saleId,
      visitId: printableRemission.visitId,
      customer: printableRemission.customer,
      seller: printableRemission.seller,
      company: printableRemission.company,
      products: printableRemission.products,
      totals: printableRemission.totals,
      payment: {
        method: sellerPaymentMethods.find((method) => method.id === selectedPaymentMethod)?.label ?? 'Efectivo',
        total: saleTotal,
        received: cashReceivedAmount,
        change: cashChange,
      },
    });
  }

  async function persistPrintedRemission(printedHash: string, channel: 'browser' | 'rawbt') {
    if (!saleId) return;
    await saveLocalSale({
      id: saleId,
      ...prospectSaleFields,
      seller_flow_changes_confirmed_at: new Date().toISOString(),
      seller_flow_remission_printed_at: new Date().toISOString(),
      seller_flow_remission_hash: printedHash,
    });
    setRemissionPrinted(true);
    setLastPrintedRemissionHash(printedHash);
    setLastRemissionPrintChannel(channel);
  }

  function requestStartPayment() {
    if (!remissionPrinted || remissionOutdated) {
      alert(remissionOutdated ? 'La remision esta desactualizada. Imprimela nuevamente.' : 'Primero imprime la remision.');
      return;
    }
    setPaymentConfirmationOpen(true);
  }

  async function startPaymentFlow() {
    if (!saleId) return;
    await saveLocalSale({
      id: saleId,
      ...prospectSaleFields,
      seller_flow_payment_started_at: new Date().toISOString(),
    });
    setPaymentConfirmationOpen(false);
    setCommercialStep('WAIT_PAYMENT');
    setPaymentMessage('');
  }

  async function registerCashPayment() {
    if (!activeSale || !domainVisit || !user?.id || !storeId || !saleId || saving) return;

    const draftValidation = validateCashPaymentDraft({
      method: selectedPaymentMethod,
      total: saleTotal,
      received: cashReceivedAmount,
    });
    if (!draftValidation.allowed) {
      setPaymentMessage(draftValidation.message);
      return;
    }

    const paidAt = new Date().toISOString();
    const payment = buildCashPayment({
      paymentId: createVisitPaymentId(domainVisit.id),
      visitId: domainVisit.id,
      sellerId: user.id,
      storeId: String(storeId),
      total: saleTotal,
      paidAt,
    });
    const domainValidation = validatePaymentCanBeRegistered({
      payment,
      sale: activeSale,
      saldoPendiente: saleTotal,
    });
    if (!domainValidation.allowed) {
      setPaymentMessage(domainValidation.message);
      return;
    }

    setSaving(true);
    try {
      await saveLocalPayment({
        id: payment.id,
        visit_id: payment.visitId,
        store_id: payment.storeId,
        seller_id: payment.sellerId,
        amount: payment.amount,
        payment_method_id: null,
        reference: `EFECTIVO recibido=${cashReceivedAmount.toFixed(2)} cambio=${cashChange.toFixed(2)}`,
        status: 'registrado',
        paid_at: paidAt,
        seller_payment_method: payment.method,
        seller_cash_received: cashReceivedAmount,
        seller_cash_change: cashChange,
      });
      await saveLocalSale({
        id: saleId,
        ...prospectSaleFields,
        status: 'cobrada',
        seller_flow_payment_registered_at: paidAt,
      });
      setPaymentRegistered(true);
      setPaymentMessage('Cobro registrado correctamente.');
      void processSyncQueue();
    } finally {
      setSaving(false);
    }
  }

  function printReceipt() {
    if (!paymentRegistered) return;

    const printableReceipt = buildPrintablePaymentReceiptData();
    if (!printableReceipt) {
      setPaymentMessage('No fue posible preparar los datos del Recibo de Cobro.');
      return;
    }

    try {
      const receiptPdf = requirePrintTemplate('letter-pdf').render(printableReceipt);
      const result = downloadPdfDocument(receiptPdf);
      setPaymentMessage(result.message);
    } catch {
      setPaymentMessage('No fue posible generar el PDF del Recibo de Cobro.');
    }
  }

  function selectCommercialStep(step: CommercialStep) {
    if (commercialStep === 'WAIT_PAYMENT' && step !== 'WAIT_PAYMENT') {
      alert('La operacion ya entro a cobro y la venta quedo bloqueada.');
      return;
    }
    if (step === 'SALE' && !changesConfirmed) {
      alert('Primero confirma cambios.');
      return;
    }
    if (step === 'WAIT_PAYMENT' && (!remissionPrinted || remissionOutdated)) {
      alert(remissionOutdated ? 'La remision esta desactualizada. Imprimela nuevamente.' : 'Primero imprime la remision.');
      return;
    }

    setCommercialStep(step);
  }

  function getInventoryAfterSale() {
    const afterSale = getVisualInventory({ inventory: sellerInventory, saleItems: saleDraftItems, changes: [] });
    return sellerInventory.map((item) => ({
      ...item,
      quantity: Number(afterSale.get(item.productId) ?? item.quantity),
    }));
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
    await saveLocalVisit(toLocalVisitPayloadWithProspect(visit, prospectId || null));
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
      storeName: String(store?.name ?? 'Tienda sin nombre'),
      result: formatVisitOutcome(visit.finalOutcome),
      productsSold: salePieces,
      productsChanged: changeDrafts.reduce((sum, change) => (
        sum
        + change.receivedItems.reduce((receivedSum, item) => receivedSum + item.quantity, 0)
        + change.deliveredItems.reduce((deliveredSum, item) => deliveredSum + item.quantity, 0)
      ), 0),
      total: saleTotal,
      finishedAt: visit.finishedAt ?? new Date().toISOString(),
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
      navigate(resolveVisitReturnTarget(returnTo));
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
      {screenState !== 'VISIT_DONE' && screenState !== 'VISIT_REQUEUED' && screenState !== 'VISIT_ALREADY_CLOSED' && (
        <StoreInfoPanel store={store} location={currentLocation} commercialInfo={commercialInfo} />
      )}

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
            <button type="button" onClick={startSaleFlow} disabled={saving} style={primaryButtonStyle}>
              Registrar venta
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

      {screenState === 'COMMERCIAL_FLOW' && (
        <section style={panelStyle}>
          <p className="section-kicker">Flujo comercial</p>
          <StepTabs active={commercialStep} onSelect={selectCommercialStep} />

          {commercialStep === 'SALE' && (
            <div style={{ display: 'grid', gap: '12px', marginTop: '14px' }}>
              <h2>Venta completa</h2>
              <p>Agrega y ajusta todos los productos. La venta permanece editable hasta iniciar cobro.</p>
              <label>
                Producto
                <select value={selectedProductId} onChange={(event) => setSelectedProductId(event.target.value)} style={inputStyle}>
                  <option value="">Selecciona producto</option>
                  {sellableProducts.map((product) => {
                    const productId = String(product.id ?? product.local_id ?? product.remote_id);
                    return (
                      <option key={productId} value={productId}>
                        {String(product.name ?? 'Producto')} - disp. {Number(visualInventory.get(productId) ?? 0)}
                      </option>
                    );
                  })}
                </select>
              </label>
              <button type="button" onClick={() => void addSelectedProduct()} disabled={saving} style={primaryButtonStyle}>
                AGREGAR A LA VENTA
              </button>
              <div style={{ display: 'grid', gap: '8px' }}>
                {saleDraftItems.length === 0 ? (
                  <p>La venta aun no tiene productos agregados.</p>
                ) : null}
                <QuantityItemList
                  items={saleDraftItems.map((item) => ({
                    productId: item.productId,
                    productName: item.productName,
                    quantity: item.quantity,
                    meta: `Disp. ${Number(visualInventory.get(item.productId) ?? 0)} | $${(item.quantity * item.unitPrice).toFixed(2)}`,
                  }))}
                  onQuantityChange={(productId, quantity) => void changeSaleQuantity(productId, quantity)}
                  locked={false}
                />
              </div>
              <Summary label="Total piezas" value={salePieces} />
              <Summary label="Subtotal" value={`$${saleTotal.toFixed(2)}`} />
              <Summary label="Importe total" value={`$${saleTotal.toFixed(2)}`} />
              <label>
                Motivo si se cancela toda la venta
                <input value={cancellationReason} onChange={(event) => setCancellationReason(event.target.value)} style={inputStyle} />
              </label>
              <button type="button" onClick={() => void continueToRemission()} disabled={saving || saleDraftItems.length === 0} style={primaryButtonStyle}>
                CONTINUAR A REMISION
              </button>
            </div>
          )}

          {commercialStep === 'CHANGES' && (
            <div style={{ display: 'grid', gap: '12px', marginTop: '14px' }}>
              <h2>Cambios</h2>
              {changesConfirmed ? (
                <p>Cambios confirmados. La seccion queda bloqueada para continuar con venta.</p>
              ) : (
                <p>Captura primero los productos recibidos y entregados. Al confirmar, ya no podran editarse.</p>
              )}
              <label>
                Motivo
                <select value={activeChange.reason ?? ''} onChange={(event) => updateActiveChangeReason(event.target.value as ChangeReasonOption)} disabled={changesConfirmed} style={inputStyle}>
                  <option value="">Selecciona motivo</option>
                  <option value="CAMBIO_SABOR">Cambio de sabor</option>
                  <option value="PRODUCTO_DANADO">Producto danado</option>
                  <option value="PRODUCTO_VENCIDO">Producto vencido</option>
                </select>
              </label>
              <label>
                Producto
                <select value={selectedProductId} onChange={(event) => setSelectedProductId(event.target.value)} disabled={changesConfirmed} style={inputStyle}>
                  <option value="">Selecciona producto</option>
                  {sellableProducts.map((product) => {
                    const productId = String(product.id ?? product.local_id ?? product.remote_id);
                    return (
                      <option key={productId} value={productId}>
                        {String(product.name ?? 'Producto')} - disp. {Number(visualInventory.get(productId) ?? 0)}
                      </option>
                    );
                  })}
                </select>
              </label>
              <label>
                Cantidad
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={selectedChangeQuantity}
                  onChange={(event) => setSelectedChangeQuantity(Math.max(1, Math.floor(Number(event.target.value) || 1)))}
                  disabled={changesConfirmed}
                  style={inputStyle}
                />
              </label>
              <button type="button" onClick={() => addChangeProduct('received')} disabled={changesConfirmed} style={secondaryButtonStyle}>
                AGREGAR RECIBIDO
              </button>
              <button type="button" onClick={() => addChangeProduct('delivered')} disabled={changesConfirmed} style={secondaryButtonStyle}>
                AGREGAR ENTREGADO
              </button>
              <div style={{ display: 'grid', gap: '8px' }}>
                <strong>Recibidos</strong>
                {activeChange.receivedItems.length === 0 ? <p>Sin productos recibidos.</p> : null}
                <QuantityItemList
                  items={activeChange.receivedItems}
                  onQuantityChange={(productId, quantity) => changeActiveChangeQuantity('received', productId, quantity)}
                  locked={changesConfirmed}
                />
              </div>
              <div style={{ display: 'grid', gap: '8px' }}>
                <strong>Entregados</strong>
                {activeChange.deliveredItems.length === 0 ? <p>Sin productos entregados.</p> : null}
                <QuantityItemList
                  items={activeChange.deliveredItems}
                  onQuantityChange={(productId, quantity) => changeActiveChangeQuantity('delivered', productId, quantity)}
                  locked={changesConfirmed}
                />
              </div>
              <Summary label="Total recibido" value={sumChangeItems(activeChange.receivedItems)} />
              <Summary label="Total entregado" value={sumChangeItems(activeChange.deliveredItems)} />
              <button type="button" onClick={() => void confirmChanges()} disabled={saving || changesConfirmed} style={primaryButtonStyle}>
                CONFIRMAR CAMBIOS
              </button>
              {changesConfirmed ? (
                <button type="button" onClick={() => setCommercialStep('SALE')} style={secondaryButtonStyle}>
                  CONTINUAR A VENTA
                </button>
              ) : null}
              {changeDrafts.map((change) => (
                <Summary
                  key={change.id}
                  label={change.reason ?? 'Cambio'}
                  value={`${sumChangeItems(change.receivedItems)} recibidos / ${sumChangeItems(change.deliveredItems)} entregados`}
                />
              ))}
            </div>
          )}

          {commercialStep === 'REMISSION' && (
            <div style={remissionDocumentStyle}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', alignItems: 'flex-start', flexWrap: 'wrap' }}>
                <div>
                  <strong style={{ fontSize: '22px', letterSpacing: 0 }}>MATCA</strong>
                  <p className="section-kicker">Documento comercial</p>
                  <h2 style={{ margin: 0 }}>REMISION</h2>
                  <p style={{ margin: '6px 0 0', color: '#64748b' }}>
                    {documentFolios.operationFolio} / {documentFolios.remissionFolio}
                  </p>
                </div>
                <div style={{ display: 'grid', gap: '8px', width: '210px' }}>
                  {rawBtAvailable ? (
                    <button type="button" onClick={printRemissionWithRawBt} disabled={!remissionDraft || rawBtPrinting} style={{ ...secondaryButtonStyle, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                      <Printer size={18} />
                      {rawBtPrinting ? 'Abriendo RawBT...' : 'Imprimir remisión'}
                    </button>
                  ) : (
                    <button type="button" onClick={() => setPrintCenterOpen(true)} disabled={!remissionDraft} style={{ ...secondaryButtonStyle, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                      <Printer size={18} />
                      Opciones de impresión
                    </button>
                  )}
                </div>
              </div>

              {!rawBtAvailable ? (
                <PrintCenterDialog
                  open={printCenterOpen}
                  rawBtAvailable={false}
                  canPrint={Boolean(remissionDraft)}
                  statusMessage={remissionPrintMessage}
                  onClose={() => setPrintCenterOpen(false)}
                  onAction={handlePrintCenterAction}
                />
              ) : null}

              {!remissionDraft ? <p>Agrega productos a la venta para generar la remision.</p> : null}
              {remissionPrintMessage ? (
                <div style={remissionPrintMessage.kind === 'success' ? successNoticeStyle : warningNoticeStyle}>{remissionPrintMessage.text}</div>
              ) : null}
              {remissionPrinted && !remissionOutdated && lastRemissionPrintChannel !== 'rawbt' ? <div style={successNoticeStyle}>Remision impresa correctamente.</div> : null}
              {remissionOutdated ? (
                <div style={warningNoticeStyle}>
                  La venta fue modificada despues de la ultima impresion. Es necesario imprimir nuevamente la Remision antes de continuar al Cobro.
                </div>
              ) : null}

              <section style={remissionHeaderStyle}>
                <HeaderField label="Tienda" value={String(store?.name ?? 'Tienda sin nombre')} />
                <HeaderField label="Encargado" value={getStoreManagerName(store)} />
                <HeaderField label="Fecha" value={formatDateTime(new Date().toISOString())} />
                <HeaderField label="Folio maestro" value={documentFolios.operationFolio} />
                <HeaderField label="Folio remision" value={documentFolios.remissionFolio} />
                <HeaderField label="Vendedor" value={sellerName} />
              </section>

              <section style={documentSectionStyle}>
                <h3 style={documentTitleStyle}>DETALLE DE LA VENTA</h3>
                <CommercialTable
                  headers={['Producto', 'Cantidad', 'Precio', 'Importe']}
                  rows={(remissionDraft?.sale.items ?? []).map((item) => [
                    getProductName(item.productId, products),
                    String(item.quantity),
                    formatCurrency(item.unitPrice),
                    formatCurrency(item.subtotal),
                  ])}
                  emptyText="Sin productos vendidos."
                />
                <div style={sectionTotalStyle}>
                  <span>Total ventas</span>
                  <strong>{formatCurrency(remissionDraft?.totals.saleTotal ?? 0)}</strong>
                </div>
              </section>

              <section style={documentSectionStyle}>
                <h3 style={documentTitleStyle}>CAMBIOS</h3>
                {(remissionDraft?.changes.length ?? 0) === 0 ? <p>Sin cambios registrados.</p> : null}
                {groupChangesByReason(remissionDraft?.changes ?? []).map((group) => (
                  <div key={group.reason} style={changeGroupStyle}>
                    <h4 style={{ margin: 0 }}>Motivo: {group.reason}</h4>
                    <div style={dualTableGridStyle}>
                      <div>
                        <strong>RECIBIDOS</strong>
                        <CommercialTable
                          headers={['Producto', 'Cantidad']}
                          rows={group.receivedItems.map((item) => [getProductName(item.productId, products), String(item.quantity)])}
                          emptyText="Sin productos recibidos."
                        />
                      </div>
                      <div>
                        <strong>ENTREGADOS</strong>
                        <CommercialTable
                          headers={['Producto', 'Cantidad']}
                          rows={group.deliveredItems.map((item) => [getProductName(item.productId, products), String(item.quantity)])}
                          emptyText="Sin productos entregados."
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </section>

              <section style={summaryGridStyle}>
                <HeaderField label="Total piezas" value={remissionDraft?.totals.pieces ?? 0} />
                <HeaderField label="Cambios recibidos" value={remissionDraft?.totals.changedReceived ?? 0} />
                <HeaderField label="Cambios entregados" value={remissionDraft?.totals.changedDelivered ?? 0} />
              </section>

              <section style={totalDueStyle}>
                <span>Total de la venta</span>
                <strong style={{ fontSize: '30px', lineHeight: 1 }}>{formatCurrency(remissionDraft?.totals.saleTotal ?? 0)}</strong>
              </section>

              <section style={documentSectionStyle}>
                <p style={{ margin: 0 }}>Recibi de conformidad la mercancia descrita en este documento.</p>
                <div style={{ marginTop: '28px', borderTop: '1px solid #17202a', paddingTop: '8px', textAlign: 'center' }}>
                  Nombre y firma del cliente
                </div>
                <div style={{ minHeight: '56px', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '10px', color: '#64748b' }}>
                  Observaciones
                </div>
              </section>

              <button type="button" onClick={requestStartPayment} disabled={!remissionPrinted || remissionOutdated} style={primaryButtonStyle}>
                CONTINUAR A COBRO
              </button>
            </div>
          )}

          {commercialStep === 'WAIT_PAYMENT' && (
            <div style={{ display: 'grid', gap: '14px', marginTop: '14px' }}>
              <p className="section-kicker">Cobro</p>
              <h2>Pago de contado</h2>
              <section style={remissionHeaderStyle}>
                <HeaderField label="Tienda" value={String(store?.name ?? 'Tienda sin nombre')} />
                <HeaderField label="Encargado" value={getStoreManagerName(store)} />
                <HeaderField label="Vendedor" value={sellerName} />
                <HeaderField label="Fecha" value={formatDateTime(new Date().toISOString())} />
                <HeaderField label="Folio maestro" value={documentFolios.operationFolio} />
                <HeaderField label="Remision relacionada" value={documentFolios.remissionFolio} />
              </section>

              <section style={totalDueStyle}>
                <span>Total a cobrar</span>
                <strong style={{ fontSize: '34px', lineHeight: 1 }}>{formatCurrency(saleTotal)}</strong>
              </section>

              <section style={summaryGridStyle}>
                <HeaderField label="Piezas vendidas" value={salePieces} />
                <HeaderField label="Metodo seleccionado" value="Efectivo" />
              </section>

              <section style={documentSectionStyle}>
                <h3 style={documentTitleStyle}>Forma de pago</h3>
                <div style={{ display: 'grid', gap: '8px' }}>
                  {sellerPaymentMethods.map((method) => (
                    <button
                      key={method.id}
                      type="button"
                      disabled={!method.enabled || paymentRegistered}
                      onClick={() => method.enabled && setSelectedPaymentMethod(method.id)}
                      style={{
                        ...secondaryButtonStyle,
                        textAlign: 'left',
                        background: selectedPaymentMethod === method.id ? '#eff6ff' : '#fff',
                        borderColor: selectedPaymentMethod === method.id ? '#2563eb' : '#cbd5e1',
                        opacity: method.enabled ? 1 : 0.62,
                      }}
                    >
                      {method.enabled ? '[Seleccionable]' : '[Bloqueado]'} {method.label}
                      {method.description ? <span style={{ display: 'block', color: '#64748b', fontSize: '13px', marginTop: '4px' }}>{method.description}</span> : null}
                    </button>
                  ))}
                </div>
              </section>

              <section style={documentSectionStyle}>
                <h3 style={documentTitleStyle}>Efectivo</h3>
                <Summary label="Total" value={formatCurrency(saleTotal)} />
                <label>
                  Monto recibido
                  <input
                    ref={cashReceivedInputRef}
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    value={cashReceived}
                    onChange={(event) => setCashReceived(event.target.value)}
                    disabled={paymentRegistered}
                    style={{ ...inputStyle, fontSize: '24px', fontWeight: 800 }}
                  />
                </label>
                <section style={{ ...totalDueStyle, background: '#0f766e' }}>
                  <span>Cambio</span>
                  <strong style={{ fontSize: '30px', lineHeight: 1 }}>{formatCurrency(cashChange)}</strong>
                </section>
              </section>

              {paymentMessage ? (
                <div style={paymentRegistered ? successNoticeStyle : warningNoticeStyle}>{paymentMessage}</div>
              ) : null}

              <button type="button" onClick={() => void registerCashPayment()} disabled={saving || paymentRegistered} style={primaryButtonStyle}>
                {paymentRegistered ? 'COBRO REGISTRADO' : 'FINALIZAR COBRO'}
              </button>

              {paymentRegistered ? (
                <section style={remissionDocumentStyle}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', alignItems: 'flex-start', flexWrap: 'wrap' }}>
                    <div>
                      <strong style={{ fontSize: '22px', letterSpacing: 0 }}>MATCA</strong>
                      <p className="section-kicker">Documento comercial</p>
                      <h2 style={{ margin: 0 }}>RECIBO DE COBRO</h2>
                      <p style={{ margin: '6px 0 0', color: '#64748b' }}>
                        {documentFolios.operationFolio} / {documentFolios.receiptFolio}
                      </p>
                    </div>
                    <button type="button" onClick={printReceipt} style={{ ...secondaryButtonStyle, width: '190px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                      <Printer size={18} />
                      Imprimir recibo
                    </button>
                  </div>

                  <section style={remissionHeaderStyle}>
                    <HeaderField label="Folio maestro" value={documentFolios.operationFolio} />
                    <HeaderField label="Folio recibo" value={documentFolios.receiptFolio} />
                    <HeaderField label="Remision relacionada" value={documentFolios.remissionFolio} />
                    <HeaderField label="Fecha" value={formatDateTime(new Date().toISOString())} />
                    <HeaderField label="Tienda" value={String(store?.name ?? 'Tienda sin nombre')} />
                    <HeaderField label="Encargado" value={getStoreManagerName(store)} />
                  </section>

                  <section style={documentSectionStyle}>
                    <h3 style={documentTitleStyle}>RESUMEN DE LA VENTA</h3>
                    <CommercialTable
                      headers={['Producto', 'Cantidad', 'Importe']}
                      rows={(remissionDraft?.sale.items ?? []).map((item) => [
                        getProductName(item.productId, products),
                        String(item.quantity),
                        formatCurrency(item.subtotal),
                      ])}
                      emptyText="Sin productos vendidos."
                    />
                  </section>

                  <section style={documentSectionStyle}>
                    <h3 style={documentTitleStyle}>RESUMEN DEL PAGO</h3>
                    <Summary label="Metodo de pago" value="Efectivo" />
                    <Summary label="Monto total de la venta" value={formatCurrency(saleTotal)} />
                    <Summary label="Monto recibido" value={formatCurrency(cashReceivedAmount)} />
                    <Summary label="Cambio entregado" value={formatCurrency(cashChange)} />
                  </section>

                  <section style={{ ...totalDueStyle, background: '#0f5132' }}>
                    <span>TOTAL PAGADO</span>
                    <strong style={{ fontSize: '34px', lineHeight: 1 }}>{formatCurrency(saleTotal)}</strong>
                  </section>

                  <section style={{ ...documentSectionStyle, textAlign: 'center' }}>
                    <strong>Gracias por su compra.</strong>
                    <span style={{ color: '#64748b' }}>Conserve este comprobante para cualquier aclaracion.</span>
                  </section>
                </section>
              ) : null}
            </div>
          )}
        </section>
      )}

      {paymentConfirmationOpen ? (
        <div role="dialog" aria-modal="true" style={modalOverlayStyle}>
          <section style={modalCardStyle}>
            <p className="section-kicker">Confirmacion previa al cobro</p>
            <h2>Esta a punto de iniciar el proceso de cobro.</h2>
            <p>A partir de este momento:</p>
            <ul style={{ paddingLeft: '20px', marginTop: 0 }}>
              <li>La Venta quedara bloqueada.</li>
              <li>Los Cambios permaneceran bloqueados.</li>
              <li>La Remision quedara definitiva.</li>
              <li>Ya no podra modificar la mercancia entregada.</li>
            </ul>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <button type="button" onClick={() => setPaymentConfirmationOpen(false)} style={secondaryButtonStyle}>
                Cancelar
              </button>
              <button type="button" onClick={() => void startPaymentFlow()} style={primaryButtonStyle}>
                Iniciar cobro
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {(screenState === 'VISIT_DONE' || screenState === 'VISIT_REQUEUED' || screenState === 'VISIT_ALREADY_CLOSED') && (
        <section style={panelStyle}>
          <h1>{completion?.title ?? 'VISITA YA FINALIZADA'}</h1>
          <p>{completion?.message ?? 'Esta tienda ya tiene una visita cerrada y no puede abrirse nuevamente.'}</p>
          <Summary label="Tienda" value={completion?.storeName ?? String(store?.name ?? 'Tienda sin nombre')} />
          <Summary label="Resultado" value={completion?.result ?? 'Registrado'} />
          <Summary label="Productos vendidos" value={completion?.productsSold ?? 0} />
          <Summary label="Productos cambiados" value={completion?.productsChanged ?? 0} />
          <Summary label="Importe total" value={`$${(completion?.total ?? 0).toFixed(2)}`} />
          <Summary label="Hora de finalizacion" value={completion?.finishedAt ? new Date(completion.finishedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '--:--'} />
          {completion?.nextStop ? (
            <>
              <button type="button" onClick={goToNextStop} style={{ ...primaryButtonStyle, marginTop: '16px' }}>
                IR A LA SIGUIENTE TIENDA
              </button>
            </>
          ) : (
            <button type="button" onClick={() => navigate(resolveVisitReturnTarget(returnTo))} style={primaryButtonStyle}>
              {returnTo === '/tiendas' ? 'VOLVER A TIENDAS' : 'VOLVER A OPERACION'}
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

function HeaderField({ label, value }: { label: string; value: string | number }) {
  return (
    <div style={{ display: 'grid', gap: '3px' }}>
      <span style={{ color: '#64748b', fontSize: '12px', fontWeight: 700, textTransform: 'uppercase' }}>{label}</span>
      <strong style={{ overflowWrap: 'anywhere' }}>{value}</strong>
    </div>
  );
}

function CommercialTable({
  headers,
  rows,
  emptyText,
}: {
  headers: string[];
  rows: string[][];
  emptyText: string;
}) {
  if (rows.length === 0) return <p style={{ margin: 0, color: '#64748b' }}>{emptyText}</p>;

  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: headers.length > 2 ? '420px' : '280px' }}>
        <thead>
          <tr>
            {headers.map((header) => (
              <th key={header} style={{ textAlign: header === 'Producto' ? 'left' : 'right', padding: '8px', borderBottom: '1px solid #cbd5e1', color: '#475569', fontSize: '12px' }}>
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={`${row.join(':')}:${rowIndex}`}>
              {row.map((cell, cellIndex) => (
                <td key={`${cell}:${cellIndex}`} style={{ textAlign: cellIndex === 0 ? 'left' : 'right', padding: '9px 8px', borderBottom: '1px solid #edf2f7' }}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function StepTabs({ active, onSelect }: { active: CommercialStep; onSelect: (step: CommercialStep) => void }) {
  const steps: Array<{ key: CommercialStep; label: string }> = [
    { key: 'CHANGES', label: 'Cambios' },
    { key: 'SALE', label: 'Venta' },
    { key: 'REMISSION', label: 'Remision' },
    { key: 'WAIT_PAYMENT', label: 'Cobro' },
  ];

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px' }}>
      {steps.map((step) => (
        <button
          key={step.key}
          type="button"
          onClick={() => onSelect(step.key)}
          style={{
            ...secondaryButtonStyle,
            background: active === step.key ? '#2563eb' : '#fff',
            color: active === step.key ? '#fff' : '#17202a',
            padding: '10px',
          }}
        >
          {step.label}
        </button>
      ))}
    </div>
  );
}

function QuantityItemList({
  items,
  onQuantityChange,
  locked = false,
}: {
  items: Array<{ productId: string; productName: string; quantity: number; meta?: string }>;
  onQuantityChange: (productId: string, quantity: number) => void;
  locked?: boolean;
}) {
  return (
    <div style={{ display: 'grid', gap: '8px' }}>
      {items.map((item) => (
        <div
          key={item.productId}
          style={{
            border: '1px solid #e2e8f0',
            borderRadius: '8px',
            padding: '8px',
            display: 'grid',
            gap: '8px',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', alignItems: 'flex-start' }}>
            <div>
              <strong>{item.productName}</strong>
              {item.meta ? <p style={{ margin: '2px 0 0', color: '#64748b', fontSize: '13px' }}>{item.meta}</p> : null}
            </div>
            <button
              type="button"
              onClick={() => onQuantityChange(item.productId, 0)}
              disabled={locked}
              style={{ ...secondaryButtonStyle, width: '88px', padding: '10px' }}
            >
              Eliminar
            </button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '48px 1fr 48px', gap: '8px', alignItems: 'center' }}>
            <button type="button" onClick={() => onQuantityChange(item.productId, item.quantity - 1)} disabled={locked} style={{ ...secondaryButtonStyle, padding: '10px' }}>-</button>
            <strong style={{ textAlign: 'center', fontSize: '20px' }}>{item.quantity}</strong>
            <button type="button" onClick={() => onQuantityChange(item.productId, item.quantity + 1)} disabled={locked} style={{ ...secondaryButtonStyle, padding: '10px' }}>+</button>
          </div>
        </div>
      ))}
    </div>
  );
}

function findCurrentVisit(visits: RouteVisit[], storeId: string) {
  const storeVisits = visits.filter((visit) => visit.store_id === storeId);
  return [...storeVisits].sort((left, right) => String(right.updated_at ?? right.created_at).localeCompare(String(left.updated_at ?? left.created_at)))[0] ?? null;
}

function findCurrentSale(sales: Record<string, unknown>[], visitId: string) {
  return sales
    .filter((sale) => String(sale.visit_id ?? '') === visitId && String(sale.status ?? '') !== 'cancelada')
    .sort((left, right) => String(right.updated_at ?? right.created_at).localeCompare(String(left.updated_at ?? left.created_at)))[0] ?? null;
}

function mapPersistedChangesToDrafts(
  changes: Record<string, unknown>[],
  changeItems: Record<string, unknown>[],
  products: Record<string, unknown>[],
  visitId: string,
): ChangeDraft[] {
  return changes
    .filter((change) => String(change.visit_id ?? '') === visitId)
    .map((change) => {
      const changeId = String(change.id ?? change.local_id);
      return {
        id: changeId,
        reason: normalizeChangeReason(change.change_type),
        receivedItems: mapChangeItems(changeItems, products, changeId, 'received'),
        deliveredItems: mapChangeItems(changeItems, products, changeId, 'delivered'),
      };
    });
}

function mapChangeItems(
  changeItems: Record<string, unknown>[],
  products: Record<string, unknown>[],
  changeId: string,
  direction: 'received' | 'delivered',
) {
  return changeItems
    .filter((item) => String(item.change_id ?? '') === changeId && String(item.direction ?? '') === direction)
    .map((item) => {
      const productId = String(item.product_id ?? '');
      return {
        productId,
        productName: getProductName(productId, products),
        quantity: Number(item.quantity ?? 0),
      };
    })
    .filter((item) => item.productId && item.quantity > 0);
}

function normalizeChangeReason(value: unknown): ChangeReasonOption | null {
  if (value === 'CAMBIO_SABOR' || value === 'PRODUCTO_DANADO' || value === 'PRODUCTO_VENCIDO') return value;
  return null;
}

function hasChangeDraftContent(change: ChangeDraft) {
  return Boolean(change.reason) || change.receivedItems.length > 0 || change.deliveredItems.length > 0;
}

function sumChangeItems(items: ChangeDraft['receivedItems']) {
  return items.reduce((sum, item) => sum + item.quantity, 0);
}

function formatChangeReason(reason: ChangeReasonOption | null) {
  if (reason === 'CAMBIO_SABOR') return 'Cambio de sabor';
  if (reason === 'PRODUCTO_DANADO') return 'Producto danado';
  if (reason === 'PRODUCTO_VENCIDO') return 'Producto vencido';
  return String(reason ?? 'Cambio');
}

function groupChangesByReason(changes: RemissionDraft['changes']) {
  const groups = new Map<string, {
    reason: string;
    receivedItems: Array<{ productId: string; quantity: number }>;
    deliveredItems: Array<{ productId: string; quantity: number }>;
  }>();

  for (const change of changes) {
    const reason = formatChangeReason(change.reason);
    const current = groups.get(reason) ?? { reason, receivedItems: [], deliveredItems: [] };
    current.receivedItems = mergeQuantitiesByProduct([...current.receivedItems, ...change.receivedItems]);
    current.deliveredItems = mergeQuantitiesByProduct([...current.deliveredItems, ...change.deliveredItems]);
    groups.set(reason, current);
  }

  return [...groups.values()];
}

function mergeQuantitiesByProduct(items: Array<{ productId: string; quantity: number }>) {
  const totals = new Map<string, number>();
  for (const item of items) {
    totals.set(item.productId, Number(totals.get(item.productId) ?? 0) + item.quantity);
  }
  return [...totals.entries()].map(([productId, quantity]) => ({ productId, quantity }));
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN',
  }).format(value);
}

function formatDateTime(value: string) {
  return new Date(value).toLocaleString('es-MX', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function getStoreManagerName(store: Record<string, unknown> | null) {
  if (!store) return 'Sin encargado registrado';
  return String(
    store.manager_name
      ?? store.responsible_name
      ?? store.contact_name
      ?? store.owner_name
      ?? store.encargado
      ?? store.responsable
      ?? 'Sin encargado registrado',
  );
}

function formatVisitOutcome(outcome: VisitaTienda['finalOutcome']) {
  if (outcome === 'VENTA_REALIZADA') return 'Venta realizada';
  if (outcome === 'SIN_VENTA') return 'Sin venta';
  if (outcome === 'TIENDA_CERRADA') return 'Tienda cerrada';
  if (outcome === 'NO_ESTABA_TENDERO') return 'No estaba el tendero';
  return 'Registrado';
}

function upsertChangeItem(items: ChangeDraft['receivedItems'], nextItem: ChangeDraft['receivedItems'][number]) {
  const existing = items.find((item) => item.productId === nextItem.productId);
  if (!existing) return [nextItem, ...items];

  return [
    { ...existing, quantity: existing.quantity + nextItem.quantity },
    ...items.filter((item) => item.productId !== nextItem.productId),
  ];
}

function setChangeItemQuantity(items: ChangeDraftItem[], productId: string, quantity: number) {
  if (quantity <= 0) return items.filter((item) => item.productId !== productId);
  return items.map((item) => (item.productId === productId ? { ...item, quantity } : item));
}

function getProductName(productId: string, products: Record<string, unknown>[]) {
  const product = products.find((item) => String(item.id ?? item.local_id ?? item.remote_id) === productId);
  return String(product?.name ?? productId);
}

function mergeById<T extends Record<string, unknown>>(current: T[], incoming: T[]) {
  const merged = new Map<string, T>();
  for (const item of [...current, ...incoming]) {
    merged.set(String(item.id ?? item.local_id), item);
  }
  return [...merged.values()];
}

function createVisitSaleId(visitId: string) {
  return `sale:${visitId}`;
}

function createVisitPaymentId(visitId: string) {
  return `payment:${visitId}:cash`;
}

function resolveScreenState(visit: VisitaTienda, exists: boolean): ScreenState {
  if (visit.state === 'FINALIZADA') return 'VISIT_ALREADY_CLOSED';
  if (visit.state === 'EN_PRIMER_INTENTO' || visit.state === 'EN_SEGUNDO_INTENTO') return 'VISIT_ACTIVE';
  if (visit.state === 'REENVIADA_AL_FINAL') return 'STORE_INFO';
  return exists ? 'STORE_INFO' : 'STORE_INFO';
}

function resolveCommercialStep(input: {
  changesConfirmed: boolean;
  remissionPrinted: boolean;
  paymentStarted: boolean;
}): CommercialStep {
  void input.remissionPrinted;
  if (input.paymentStarted) return 'WAIT_PAYMENT';
  if (input.changesConfirmed) return 'SALE';
  return 'CHANGES';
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

function resolveVisitReturnTarget(returnTo: string) {
  return returnTo === '/tiendas' ? '/tiendas' : '/operacion';
}
