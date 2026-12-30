import { businessDateKey } from '@/domain/seller-operation/journeyPeriod';
import { RecoveryProposal } from '@/features/recovery/RecoveryBoard';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { AlertTriangle, ArrowRight, Ban, Banknote, Camera, CheckCircle2, Clock3, CreditCard, Minus, MapPin, PackageCheck, Plus, Printer, ReceiptText, Route, ShoppingCart, Store, Trash2, UserX, Wallet } from 'lucide-react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import { getOperatorProducts } from '@/domain/operators/operatorsApi';
import { filterProductsForOperator, getCurrentOperationOperatorId, getProductOperatorFields, storeBelongsToOperator } from '@/domain/operators/operationScope';
import { getActiveSellerRouteExecutionOfflineFirst, getPrimaryLocation, updateRouteExecutionCurrentStoreOffline } from '@/domain/routes/routeExecution';
import type { RouteStoreStop, RouteVisit } from '@/domain/routes/types';
import type { VisitaTienda } from '@/domain/seller-operation';
import { calculateSellerRouteProgress } from '@/features/seller/operation/sellerRouteProgress';
import { loadCachedProspectorDayPlan } from '@/features/prospector/loadProspectorDayStops';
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
import { offlineDb } from '@/lib/offline/db';
import { cacheProducts, getCachedProducts, getLocalInventoryForSeller } from '@/lib/offline/localInventoryRepository';
import { getCachedRouteStops, getCachedStore, saveCachedRouteProgress } from '@/lib/offline/localRouteRepository';
import { getCachedChangeItems, getCachedChanges, saveLocalChangeWithItems } from '@/lib/offline/localChangesRepository';
import { CHANGES_ONLY_REASON, isChangesOnlyReason, completeLocalChangesOnlyVisit } from '@/lib/offline/localChangesOnlyVisit';
import { buildChangesOnlyReceipt } from '@/features/seller/visit/changesOnlyReceipt';
import { cancelLocalSaleAndVisit, completeLocalPaidVisit, getCachedPayments, getCachedSaleItems, getCachedSales, saveLocalPaymentAndSale, saveLocalSale, saveLocalSaleWithItems } from '@/lib/offline/localSalesRepository';
import { getCachedStoreVisitsForSeller, getCachedVisits, saveLocalVisit } from '@/lib/offline/localVisitRepository';
import { getSellerJourneys } from '@/lib/offline/localJourneyRepository';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { latestJourney } from '@/domain/seller-operation/journeyPeriod';
import { visitsInCurrentJourney, visitsForDirectStoreEntry } from '@/features/seller/visit/currentJourneyVisit';
import { prepareVisitStart, type VisitPreparation } from '@/lib/offline/visitPreparation';
import { assertResumeEvidence, resolvePendingVisit, selectVisitEntry, scopedVisits, visitAliases, visitIsFinished } from '@/features/seller/visit/visitLifecycle';
import { RepeatVisitDialog } from '@/features/visits/RepeatVisitDialog';
import { assertDirectWarehouseAvailability } from '@/lib/offline/directWarehouseAvailability';
import { processSyncQueue, startAutoSync } from '@/lib/offline/syncProcessor';
import { supabase } from '@/lib/supabase/client';

type ScreenState = 'STORE_INFO' | 'VISIT_ACTIVE' | 'COMMERCIAL_FLOW' | 'VISIT_DONE' | 'VISIT_REQUEUED' | 'VISIT_ALREADY_CLOSED';
type CommercialStep = 'CHANGES' | 'SALE' | 'REMISSION' | 'WAIT_PAYMENT';
type ReceiptPrintChannel = 'browser' | 'rawbt' | 'pdf-preview' | 'pdf-download';
type VisitFlowSnapshot = {
  version: 1;
  sellerId: string;
  storeId: string;
  routeId: string;
  visitId: string;
  saleId: string;
  commercialStep: CommercialStep;
  saleDraftItems: SaleDraftItem[];
  changesConfirmed: boolean;
  remissionPrinted: boolean;
  remissionHash: string;
  paymentStarted: boolean;
  paymentRegistered: boolean;
  receiptPrinted?: boolean;
  receiptPrintChannel?: ReceiptPrintChannel | null;
  cashReceived: string;
  paymentMessage: string;
  cancelledPurchaseReason?: string;
  changesRemissionHash?: string;
  updatedAt: string;
};
type VisitCompletion = {
  title: string;
  message: string;
  nextStop: RouteStoreStop | null;
  nextStopLocation: ReturnType<typeof getPrimaryLocation>;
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
  minWidth: 0,
  width: '100%',
  padding: '18px',
  background: '#eef2f7',
} satisfies CSSProperties;

const panelStyle = {
  minWidth: 0,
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

const storeInfoCardStyle = {
  ...panelStyle,
  overflow: 'hidden',
  padding: 0,
} satisfies CSSProperties;

const storeInfoHeroStyle = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) auto',
  gap: '14px',
  alignItems: 'center',
  padding: '20px 22px',
  background: 'linear-gradient(135deg, #ffffff, #eff6ff)',
  borderBottom: '1px solid #e2e8f0',
} satisfies CSSProperties;

const storeIconStyle = {
  width: '58px',
  height: '58px',
  borderRadius: '18px',
  display: 'grid',
  placeItems: 'center',
  color: '#fff',
  background: 'linear-gradient(135deg, #2563eb, #0f766e)',
  boxShadow: '0 16px 34px rgba(37, 99, 235, 0.24)',
} satisfies CSSProperties;

const storeInfoGridStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))',
  gap: '10px',
  padding: '16px 22px 20px',
} satisfies CSSProperties;

const visitOutcomeCardStyle = {
  ...panelStyle,
  display: 'grid',
  gap: '16px',
} satisfies CSSProperties;

const visitOutcomeHeaderStyle = {
  display: 'flex',
  justifyContent: 'space-between',
  gap: '14px',
  alignItems: 'flex-start',
  flexWrap: 'wrap',
} satisfies CSSProperties;

const outcomeOptionGridStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 230px), 1fr))',
  gap: '12px',
} satisfies CSSProperties;

const outcomeOptionStyle = {
  display: 'grid',
  gap: '10px',
  alignContent: 'start',
  padding: '16px',
  border: '1px solid #dbe3ee',
  borderRadius: '14px',
  background: '#fff',
} satisfies CSSProperties;

const outcomeIconStyle = {
  width: '44px',
  height: '44px',
  borderRadius: '14px',
  display: 'grid',
  placeItems: 'center',
  color: '#fff',
} satisfies CSSProperties;

const commercialFlowCardStyle = {
  ...panelStyle,
  display: 'grid',
  gap: '18px',
} satisfies CSSProperties;

const stepTabsStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 150px), 1fr))',
  gap: '10px',
} satisfies CSSProperties;

const changeCapturePanelStyle = {
  display: 'grid',
  gap: '16px',
  marginTop: '4px',
} satisfies CSSProperties;

const changeCaptureHeroStyle = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) auto',
  gap: '14px',
  alignItems: 'center',
  padding: '16px',
  borderRadius: '16px',
  background: 'linear-gradient(135deg, #eff6ff, #f0fdfa)',
  border: '1px solid #bfdbfe',
} satisfies CSSProperties;

const changeFormGridStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))',
  gap: '12px',
  alignItems: 'end',
} satisfies CSSProperties;

const changeActionGridStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))',
  gap: '12px',
} satisfies CSSProperties;

const changeListCardStyle = {
  display: 'grid',
  gap: '10px',
  padding: '14px',
  border: '1px solid #e2e8f0',
  borderRadius: '14px',
  background: '#f8fafc',
} satisfies CSSProperties;

const saleCapturePanelStyle = {
  display: 'grid',
  gap: '16px',
  marginTop: '4px',
} satisfies CSSProperties;

const saleHeroStyle = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) auto',
  gap: '14px',
  alignItems: 'center',
  padding: '16px',
  borderRadius: '16px',
  background: 'linear-gradient(135deg, #eff6ff, #eef2ff)',
  border: '1px solid #bfdbfe',
} satisfies CSSProperties;

const saleProductPickerStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))',
  gap: '12px',
  alignItems: 'end',
} satisfies CSSProperties;

const saleSummaryBarStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 150px), 1fr))',
  gap: '10px',
  padding: '14px',
  borderRadius: '16px',
  background: '#0f172a',
  color: '#fff',
} satisfies CSSProperties;

const saleItemsPanelStyle = {
  display: 'grid',
  gap: '10px',
  padding: '14px',
  border: '1px solid #e2e8f0',
  borderRadius: '16px',
  background: '#f8fafc',
} satisfies CSSProperties;

const paymentPanelStyle = {
  display: 'grid',
  gap: '16px',
  marginTop: '4px',
} satisfies CSSProperties;

const paymentHeroStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))',
  gap: '14px',
  alignItems: 'stretch',
  padding: '16px',
  borderRadius: '16px',
  background: 'linear-gradient(135deg, #f8fafc, #ecfdf5)',
  border: '1px solid #bbf7d0',
} satisfies CSSProperties;

const paymentTotalCardStyle = {
  display: 'grid',
  gap: '8px',
  alignContent: 'center',
  padding: '16px',
  borderRadius: '16px',
  background: '#0f172a',
  color: '#fff',
  textAlign: 'right',
} satisfies CSSProperties;

const paymentMethodsGridStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 190px), 1fr))',
  gap: '10px',
} satisfies CSSProperties;

const cashBoxStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))',
  gap: '12px',
  alignItems: 'stretch',
} satisfies CSSProperties;

const remissionDocumentStyle = {
  display: 'grid',
  gap: '16px',
  marginTop: '4px',
  padding: '16px',
  border: '1px solid #d8e0ea',
  borderRadius: '16px',
  background: '#fbfcfe',
} satisfies CSSProperties;

const remissionHeroStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))',
  gap: '14px',
  alignItems: 'stretch',
  padding: '16px',
  borderRadius: '16px',
  background: 'linear-gradient(135deg, #f8fafc, #eef2ff)',
  border: '1px solid #dbeafe',
} satisfies CSSProperties;

const remissionFolioCardStyle = {
  display: 'grid',
  gap: '8px',
  padding: '14px',
  borderRadius: '14px',
  background: '#0f172a',
  color: '#fff',
} satisfies CSSProperties;

const remissionHeaderStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 150px), 1fr))',
  gap: '10px',
  padding: '14px',
  border: '1px solid #dbe3ee',
  borderRadius: '14px',
  background: '#fff',
} satisfies CSSProperties;

const documentSectionStyle = {
  display: 'grid',
  gap: '10px',
  padding: '14px',
  border: '1px solid #e2e8f0',
  borderRadius: '14px',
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
  fontWeight: 800,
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
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 210px), 1fr))',
  gap: '12px',
} satisfies CSSProperties;

const summaryGridStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 145px), 1fr))',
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

const closeVisitModalCardStyle = {
  ...modalCardStyle,
  width: 'min(560px, 100%)',
  gap: '16px',
  padding: '22px',
  border: '1px solid #bbf7d0',
  boxShadow: '0 24px 70px rgba(15, 23, 42, 0.24)',
} satisfies CSSProperties;

const closeVisitIconStyle = {
  width: '56px',
  height: '56px',
  display: 'grid',
  placeItems: 'center',
  borderRadius: '18px',
  background: '#dcfce7',
  color: '#15803d',
} satisfies CSSProperties;

const paymentStartIconStyle = {
  ...closeVisitIconStyle,
  background: '#fef3c7',
  color: '#d97706',
} satisfies CSSProperties;

const modalWarningListStyle = {
  display: 'grid',
  gap: '10px',
  margin: 0,
  padding: 0,
  listStyle: 'none',
} satisfies CSSProperties;

const closeVisitSummaryStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 150px), 1fr))',
  gap: '10px',
  padding: '12px',
  borderRadius: '10px',
  background: '#f8fafc',
  border: '1px solid #e2e8f0',
} satisfies CSSProperties;

const visitCompleteCardStyle = {
  ...panelStyle,
  overflow: 'hidden',
  padding: 0,
  border: '1px solid #bbf7d0',
  boxShadow: '0 18px 50px rgba(15, 23, 42, 0.08)',
} satisfies CSSProperties;

const visitCompleteHeroStyle = {
  display: 'grid',
  gap: '14px',
  padding: '22px',
  background: 'linear-gradient(135deg, #ecfdf5 0%, #eff6ff 100%)',
  borderBottom: '1px solid #dbeafe',
} satisfies CSSProperties;

const visitCompleteIconStyle = {
  width: '62px',
  height: '62px',
  display: 'grid',
  placeItems: 'center',
  borderRadius: '20px',
  background: '#16a34a',
  color: '#fff',
  boxShadow: '0 14px 30px rgba(22, 163, 74, 0.24)',
} satisfies CSSProperties;

const visitCompleteStatsStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 160px), 1fr))',
  gap: '12px',
  padding: '18px 22px',
} satisfies CSSProperties;

const visitCompleteStatStyle = {
  display: 'grid',
  gap: '8px',
  minHeight: '98px',
  padding: '14px',
  borderRadius: '10px',
  background: '#fff',
  border: '1px solid #e2e8f0',
} satisfies CSSProperties;

const nextStopCardStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))',
  gap: '14px',
  alignItems: 'start',
  margin: '0 22px 22px',
  padding: '16px',
  borderRadius: '12px',
  background: '#17202a',
  color: '#fff',
} satisfies CSSProperties;

const nextStopMiniMapStyle = {
  position: 'relative',
  minHeight: '150px',
  overflow: 'hidden',
  borderRadius: '14px',
  border: '1px solid rgba(255,255,255,0.16)',
  background:
    'linear-gradient(90deg, rgba(255,255,255,0.08) 1px, transparent 1px), linear-gradient(0deg, rgba(255,255,255,0.08) 1px, transparent 1px), linear-gradient(135deg, #0f172a, #164e63)',
  backgroundSize: '30px 30px, 30px 30px, auto',
} satisfies CSSProperties;

export function VisitPage() {
  const { storeId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const resumeVisitId = searchParams.get('resumeVisit') ?? '';
  const resuming = searchParams.has('resumeVisit') || searchParams.has('resumeJourney');
  const resumeJourneyId = searchParams.get('resumeJourney') ?? '';
  const repeatVisitId = searchParams.get('repeatVisit') ?? '';
  const viewVisitId = searchParams.get('viewVisit') ?? '';
  const navigate = useNavigate();
  const { profile, user, currentOperator, currentMembership, operatorContext, primaryRole } = useAuth();
  const routeId = searchParams.get('routeId') ?? '';
  const returnTo = resuming && primaryRole==='Prospector' ? '/prospectos' : searchParams.get('returnTo') ?? '';
  const prospectId = searchParams.get('prospectId') ?? '';
  const denueBusinessId = searchParams.get('denueBusinessId') ?? '';
  const prospectSaleFields = prospectId ? { prospect_id: prospectId } : {};

  const [store, setStore] = useState<Record<string, unknown> | null>(null);
  const [olderDirectVisit, setOlderDirectVisit] = useState(false);
  const [olderDirectVisitId, setOlderDirectVisitId] = useState('');
  const [repeatOfVisitId, setRepeatOfVisitId] = useState<string | null>(null);
  const [administrativeClosed, setAdministrativeClosed] = useState(false);
  const [viewingPreviousWithActive, setViewingPreviousWithActive] = useState(false);
  const [newVisitDialogOpen, setNewVisitDialogOpen] = useState(false);
  const visitLoadGeneration = useRef(0);
  const [products, setProducts] = useState<Record<string, unknown>[]>([]);
  const [operatorProducts, setOperatorProducts] = useState<Record<string, unknown>[]>([]);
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
  const collecting = useRef(false);
  const visitMutationLock = useRef(false);
  const [visitStartNotice, setVisitStartNotice] = useState('');
  const [noSaleReason, setNoSaleReason] = useState('');
  const [tenderoReason, setTenderoReason] = useState('');
  const [closedStorePhoto, setClosedStorePhoto] = useState<File | null>(null);
  const [selectedProductId, setSelectedProductId] = useState('');
  const [selectedChangeQuantity, setSelectedChangeQuantity] = useState(1);
  const [saleDraftItems, setSaleDraftItems] = useState<SaleDraftItem[]>([]);
  const [saleId, setSaleId] = useState('');
  const [cancellationReason, setCancellationReason] = useState('');
  const [cancellationOpen, setCancellationOpen] = useState(false);
  const [cancelledPurchaseReason, setCancelledPurchaseReason] = useState('');
  const [changesRemissionHash, setChangesRemissionHash] = useState('');
  const [changeDrafts, setChangeDrafts] = useState<ChangeDraft[]>([]);
  const [activeChange, setActiveChange] = useState<ChangeDraft>(() => createEmptyChangeDraft());
  const [changesConfirmed, setChangesConfirmed] = useState(false);
  const [remissionPrinted, setRemissionPrinted] = useState(false);
  const [lastPrintedRemissionHash, setLastPrintedRemissionHash] = useState('');
  const [remissionPrintMessage, setRemissionPrintMessage] = useState<{ kind: 'success' | 'warning'; text: string } | null>(null);
  const [lastRemissionPrintChannel, setLastRemissionPrintChannel] = useState<'browser' | 'rawbt' | null>(null);
  const [printCenterOpen, setPrintCenterOpen] = useState(false);
  const [receiptPrintCenterOpen, setReceiptPrintCenterOpen] = useState(false);
  const [rawBtPrinting, setRawBtPrinting] = useState(false);
  const [paymentConfirmationOpen, setPaymentConfirmationOpen] = useState(false);
  const [visitCloseConfirmationOpen, setVisitCloseConfirmationOpen] = useState(false);
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState<SellerPaymentMethod>('EFECTIVO');
  const [cashReceived, setCashReceived] = useState('');
  const [paymentMessage, setPaymentMessage] = useState('');
  const [paymentRegistered, setPaymentRegistered] = useState(false);
  const [receiptPrinted, setReceiptPrinted] = useState(false);
  const [lastReceiptPrintChannel, setLastReceiptPrintChannel] = useState<ReceiptPrintChannel | null>(null);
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
  const operationOperatorId = useMemo(
    () => getCurrentOperationOperatorId({ currentOperator, currentMembership, operatorContext }),
    [currentMembership, currentOperator, operatorContext],
  );
  const storeOwnershipAllowed = useMemo(() => storeBelongsToOperator(store, operationOperatorId), [operationOperatorId, store]);
  const visibleProducts = useMemo(
    () => filterProductsForOperator({
      products,
      operatorId: operationOperatorId,
      operatorProducts,
      ability: 'can_sell',
    }),
    [operationOperatorId, operatorProducts, products],
  );
  const sellableProducts = useMemo(() => filterSellableProducts(visibleProducts), [visibleProducts]);
  const sellerInventory = useMemo(() => mapInventoryRecords(inventoryRecords), [inventoryRecords]);
  const usesSellerRouteInventory = Boolean(routeId) || primaryRole === 'Vendedor' || primaryRole === 'Prospector' || primaryRole === 'Socio';
  const effectiveInventory = useMemo(
    () => (usesSellerRouteInventory ? sellerInventory : mapProductsToVisitInventory(sellableProducts, user?.id ?? 'direct-sale')),
    [sellableProducts, sellerInventory, user?.id, usesSellerRouteInventory],
  );
  const visualInventory = useMemo(
    () => getVisualInventory({ inventory: effectiveInventory, saleItems: saleDraftItems, changes: changeDrafts }),
    [changeDrafts, effectiveInventory, saleDraftItems],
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
  const flowSnapshotKey = useMemo(
    () => buildVisitFlowSnapshotKey({
      sellerId: user?.id ?? '',
      storeId: String(storeId ?? ''),
      routeId,
    }),
    [routeId, storeId, user?.id],
  );
  const currentRemissionHash = remissionDraft?.remission.contentHash ?? '';
  const remissionOutdated = Boolean(remissionPrinted && lastPrintedRemissionHash && currentRemissionHash && lastPrintedRemissionHash !== currentRemissionHash);
  const rawBtAvailable = useMemo(() => isAndroidDevice(), []);
  const cashReceivedAmount = Number(cashReceived || 0);
  const cashChange = calculateCashChange({ method: selectedPaymentMethod, total: saleTotal, received: cashReceivedAmount });
  const attemptNumber = domainVisit?.state === 'EN_SEGUNDO_INTENTO' || domainVisit?.state === 'REENVIADA_AL_FINAL' ? 2 : 1;

  const loadVisit = useCallback(async () => {
    const token=++visitLoadGeneration.current,identity=getSyncIdentity();
    const isCurrent=()=>token===visitLoadGeneration.current && identity.userId===getSyncIdentity().userId && identity.generation===getSyncIdentity().generation;
    if (!storeId || !user?.id) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setVisitStartNotice('');
    try {
      const [cachedStore, cachedProducts, cachedSales, cachedSaleItems, cachedPayments, cachedInventory, rawCachedStops, cachedVisits, cachedChanges, cachedChangeItems, cachedOperatorProducts, journeys, storeVisits] = await Promise.all([
        getCachedStore(String(storeId)).catch(() => null),
        getCachedProducts().catch(() => []),
        getCachedSales(String(storeId)).catch(() => []),
        getCachedSaleItems().catch(() => []),
        getCachedPayments(String(storeId)).catch(() => []),
        getLocalInventoryForSeller(user.id, operationOperatorId).catch(() => []),
        routeId ? getCachedRouteStops(routeId).catch(() => []) : Promise.resolve([]),
        routeId
          ? getCachedVisits(routeId, user.id).catch(() => [])
          : getCachedStoreVisitsForSeller(String(storeId), user.id).catch(() => []),
        getCachedChanges(String(storeId)).catch(() => []),
        getCachedChangeItems().catch(() => []),
        operationOperatorId ? getOperatorProducts(operationOperatorId).catch(() => []) : Promise.resolve([]),
        getSellerJourneys(user.id),
        getCachedStoreVisitsForSeller(String(storeId), user.id),
      ]);
      if(!isCurrent())return;
      const journey = latestJourney(journeys.filter(row => row.status === 'active'
        && (!operationOperatorId || !row.operator_id || row.operator_id === operationOperatorId)));
      const dayPlan = primaryRole === 'Prospector' && routeId ? await loadCachedProspectorDayPlan(user.id, routeId,
        rawCachedStops as unknown as RouteStoreStop[], cachedVisits as unknown as RouteVisit[], journey?.started_at ? new Date(String(journey.started_at)) : new Date())
        : { stops: rawCachedStops as unknown as RouteStoreStop[], visits: cachedVisits as unknown as RouteVisit[] };
      if(!isCurrent())return;
      const cachedStops = dayPlan.stops;
      const currentJourneyVisits = routeId
        ? visitsInCurrentJourney(dayPlan.visits, journey)
        : visitsForDirectStoreEntry(dayPlan.visits.filter(visit => visit.seller_id === user.id
          && (!operationOperatorId || !visit.operator_id || visit.operator_id === operationOperatorId)));

      setStore(cachedStore ?? null);
      setProducts(cachedProducts);
      setOperatorProducts(cachedOperatorProducts as unknown as Record<string, unknown>[]);
      const scopedCachedSales = cachedSales.filter((sale) => {
        const saleOperatorId = String(sale.seller_operator_id ?? '');
        return !saleOperatorId || saleOperatorId === operationOperatorId;
      });
      const scopedSaleIds = new Set(
        scopedCachedSales.flatMap((sale) => getRecordAliases(sale)),
      );
      setSales(scopedCachedSales);
      setSaleItems(cachedSaleItems.filter((item) => scopedSaleIds.has(String(item.sale_id ?? ''))));
      setInventoryRecords(cachedInventory);
      setRouteStops(cachedStops as unknown as RouteStoreStop[]);
      setRouteVisits(currentJourneyVisits);
      const entryRows = [...dayPlan.visits, ...storeVisits] as unknown as Record<string, unknown>[];
      if (resuming && (repeatVisitId || viewVisitId)) throw new Error('Vuelve a Mi día y abre únicamente la visita pendiente.');
      const entry = resuming ? resolvePendingVisit(entryRows, {
        seller:user.id, operator:operationOperatorId ?? '', store:String(storeId), journey,
        visitId:resumeVisitId, route:routeId, journeyId:resumeJourneyId,
      }) : selectVisitEntry(entryRows, {seller: user.id, operator: operationOperatorId ?? '', store: String(storeId),
        journey: routeId ? journey : null, repeatOf: repeatVisitId});
      setOlderDirectVisit(entry.historical.length > 0);
      setOlderDirectVisitId(String(entry.historical[0]?.remote_id ?? entry.historical[0]?.id ?? ''));

      // Resume from this device's snapshot; do not combine a partial remote
      // sales refresh with an older local set of payments.
      const loadedStore = navigator.onLine && !resuming
        ? await refreshRemoteStoreData(
          String(storeId),
          scopedCachedSales,
          cachedSaleItems.filter((item) => scopedSaleIds.has(String(item.sale_id ?? ''))),
          isCurrent,
        ) ?? cachedStore
        : cachedStore;
      if(!isCurrent())return;
      if (resuming && !loadedStore) throw new Error('Falta la tienda en este celular. Revisa Sincronización antes de continuar.');
      if (loadedStore && !storeBelongsToOperator(loadedStore, operationOperatorId)) {
        setScreenState('VISIT_ALREADY_CLOSED');
        setCompletion({
          title: 'TIENDA NO DISPONIBLE',
          message: 'Esta tienda pertenece a otro operador y no puede visitarse desde esta sesion.',
          nextStop: null,
          nextStopLocation: null,
          remainingStores: 0,
          storeName: String(loadedStore.name ?? 'Tienda sin nombre'),
          result: 'Bloqueada por operador',
          productsSold: 0,
          productsChanged: 0,
          total: 0,
          finishedAt: new Date().toISOString(),
        });
        return;
      }

      const viewed = viewVisitId ? scopedVisits(entryRows, user.id, operationOperatorId ?? '', String(storeId))
        .find(v => visitAliases(v).includes(viewVisitId) && visitIsFinished(v)) : null;
      const currentVisit = viewed ?? entry.visit;
      setViewingPreviousWithActive(Boolean(viewed && entry.visit && !visitIsFinished(entry.visit)));
      setRepeatOfVisitId(currentVisit?.repeat_of_visit_id ? String(currentVisit.repeat_of_visit_id) : entry.repeatOf);
      setAdministrativeClosed(Boolean(currentVisit?.administrative_closed_at));
      const mappedVisit = mapLocalVisitToDomain({
        visit: currentVisit as unknown as Record<string, unknown> | null,
        sellerId: user.id,
        routeId: currentVisit ? String(currentVisit.route_id ?? '') : routeId,
        storeId: String(storeId),
      });

      setDomainVisit(mappedVisit);
      const snapshot = await readVisitFlowSnapshot(flowSnapshotKey, mappedVisit.id);
      if(!isCurrent())return;
      const cancelledSale = scopedCachedSales.find(sale=>String(sale.visit_id)===mappedVisit.id && String(sale.status)==='cancelada');
      const cancelAudit = cancelledSale ? await offlineDb.recoverySnapshots.get('sale-cancellation:'+String(cancelledSale.local_id ?? cancelledSale.id)) : null;
      if(!isCurrent())return;
      let recoveredCancelReason = '';
      if (cancelAudit?.userId === user.id) { try { const audit=JSON.parse(cancelAudit.value);if(audit.visitId===mappedVisit.id) recoveredCancelReason=String(audit.reason ?? ''); } catch { /* Keep invalid local audit data out of the form. */ } }
      setCancelledPurchaseReason(snapshot?.cancelledPurchaseReason ?? recoveredCancelReason);
      setChangesRemissionHash(snapshot?.changesRemissionHash ?? '');
      const snapshotSale = snapshot && !scopedCachedSales.some(sale => getRecordAliases(sale).includes(snapshot.saleId)
        && String(sale.status ?? '').toLowerCase() === 'cancelada')
        ? createSaleRecordFromSnapshot(snapshot, mappedVisit.id, operationOperatorId)
        : null;
      const localSalesForVisit = snapshotSale ? mergeById(scopedCachedSales, [snapshotSale]) : scopedCachedSales;
      if (resuming && currentVisit) assertResumeEvidence(currentVisit,localSalesForVisit,cachedPayments);
      const currentSale = findCurrentSale(localSalesForVisit, mappedVisit.id);
      if (resuming && !currentSale && findCurrentPayment(cachedPayments,mappedVisit.id)) {
        throw new Error('Hay un cobro sin su venta disponible. No vuelvas a cobrar. Revisa Sincronización.');
      }
      if (currentSale) {
        const currentSaleId = String(currentSale.id ?? currentSale.local_id);
        const currentSaleAliases = new Set(getRecordAliases(currentSale));
        const currentPayment = findCurrentPayment(cachedPayments, mappedVisit.id);
        const snapshotBelongsToSale = snapshot?.saleId === currentSaleId;
        const restoredChangesConfirmed = Boolean(currentSale.seller_flow_changes_confirmed_at) || Boolean(snapshotBelongsToSale && snapshot.changesConfirmed);
        const restoredRemissionPrinted = Boolean(currentSale.seller_flow_remission_printed_at) || Boolean(snapshotBelongsToSale && snapshot.remissionPrinted);
        const restoredPaymentRegistered = Boolean(currentSale.seller_flow_payment_registered_at) || Boolean(currentPayment) || Boolean(snapshotBelongsToSale && snapshot.paymentRegistered);
        const restoredPaymentStarted = Boolean(currentSale.seller_flow_payment_started_at) || restoredPaymentRegistered || Boolean(snapshotBelongsToSale && snapshot.paymentStarted);
        const restoredReceiptPrinted = Boolean(currentSale.seller_flow_receipt_printed_at) || Boolean(snapshotBelongsToSale && snapshot.receiptPrinted);
        const restoredReceiptPrintChannel = resolveReceiptPrintChannel(currentSale.seller_flow_receipt_print_channel ?? (snapshotBelongsToSale ? snapshot.receiptPrintChannel : null));
        const restoredRemissionHash = String(currentSale.seller_flow_remission_hash ?? (snapshotBelongsToSale ? snapshot.remissionHash : '') ?? '');
        const restoredSaleItems = cachedSaleItems.filter((item) => currentSaleAliases.has(String(item.sale_id ?? '')));
        const restoredDraftItems = restoredSaleItems.length > 0
          ? mapPersistedSaleItemsToDraft({ saleItems: restoredSaleItems, products: cachedProducts })
          : snapshotBelongsToSale
            ? snapshot.saleDraftItems
            : [];
        if (resuming && (!restoredDraftItems.length || Math.round(Number(currentSale.total)*100)!==Math.round(restoredDraftItems.reduce((sum,item)=>sum+item.quantity*item.unitPrice,0)*100) || (restoredPaymentRegistered && !currentPayment)
          || (restoredReceiptPrinted && !restoredPaymentRegistered)
          || (String(currentSale.status)==='cobrada' && !currentPayment))) {
          throw new Error('Falta parte de la venta o del cobro en este celular. No repitas la venta. Revisa Sincronización con Administración.');
        }
        setSaleId(currentSaleId);
        setChangesConfirmed(restoredChangesConfirmed);
        setRemissionPrinted(restoredRemissionPrinted);
        setLastPrintedRemissionHash(restoredRemissionHash);
        setPaymentRegistered(restoredPaymentRegistered);
        setReceiptPrinted(restoredReceiptPrinted);
        setLastReceiptPrintChannel(restoredReceiptPrintChannel);
        setPaymentMessage(
          restoredReceiptPrinted
            ? 'Recibo de cobro impreso correctamente. Ya puedes cerrar la visita.'
            : restoredPaymentRegistered
              ? 'Cobro registrado correctamente. Pendiente imprimir recibo de cobro.'
              : snapshotBelongsToSale
                ? snapshot.paymentMessage
                : '',
        );
        if (currentPayment) {
          setSelectedPaymentMethod(resolvePaymentMethod(currentPayment.seller_payment_method));
          setCashReceived(String(Number(currentPayment.seller_cash_received ?? currentPayment.amount ?? 0)));
        } else if (snapshotBelongsToSale && snapshot.cashReceived) {
          setCashReceived(snapshot.cashReceived);
        }
        setCommercialStep(resolveCommercialStep({
          changesConfirmed: restoredChangesConfirmed,
          remissionPrinted: restoredRemissionPrinted,
          paymentStarted: restoredPaymentStarted,
        }));
        setSaleDraftItems(restoredDraftItems);
      } else {
        setSaleId(createVisitSaleId(mappedVisit.id));
        setSaleDraftItems([]);
        setChangesConfirmed(false);
        setRemissionPrinted(false);
        setLastPrintedRemissionHash('');
        setPaymentRegistered(false);
        setReceiptPrinted(false);
        setLastReceiptPrintChannel(null);
        setPaymentMessage('');
        setCommercialStep('CHANGES');
        setCashReceived('');
        setSelectedPaymentMethod('EFECTIVO');
      }
      setChangeDrafts(mapPersistedChangesToDrafts(cachedChanges, cachedChangeItems, cachedProducts, mappedVisit.id));
      setScreenState(currentSale && mappedVisit.state !== 'FINALIZADA' ? 'COMMERCIAL_FLOW' : resolveScreenState(mappedVisit, Boolean(currentVisit)));
      if (mappedVisit.state === 'FINALIZADA') {
        const nextStop = getNextStopAfterVisit(cachedStops as unknown as RouteStoreStop[], currentJourneyVisits, mappedVisit);
        const progress = calculateSellerRouteProgress(cachedStops as unknown as RouteStoreStop[], currentJourneyVisits);
        const saleAliases = new Set(currentSale ? getRecordAliases(currentSale) : []);
        setCompletion({ title: 'VISITA YA FINALIZADA', message: 'Esta visita de la jornada ya fue cerrada.',
          nextStop, nextStopLocation: getPrimaryLocation(nextStop), remainingStores: progress.pendingStores,
          storeName: String(loadedStore?.name ?? cachedStore?.name ?? 'Tienda sin nombre'),
          result: formatVisitOutcome(mappedVisit.finalOutcome, mappedVisit.noSaleReason),
          productsSold: cachedSaleItems.filter(item => saleAliases.has(String(item.sale_id))).reduce((sum, item) => sum + Number(item.quantity ?? 0), 0),
          productsChanged: mapPersistedChangesToDrafts(cachedChanges, cachedChangeItems, cachedProducts, mappedVisit.id)
            .reduce((sum, change) => sum + change.receivedItems.reduce((n, item) => n + item.quantity, 0)
              + change.deliveredItems.reduce((n, item) => n + item.quantity, 0), 0),
          total: Number(currentSale?.total ?? 0), finishedAt: mappedVisit.finishedAt ?? '',
        });
      } else setCompletion(null);
    } catch (error) {
      if(!isCurrent())return;
      setDomainVisit(null);
      setScreenState('STORE_INFO');
      setVisitStartNotice((error as {message?: string}).message ?? 'No se pudo recuperar la visita. Tus registros se conservan.');
    } finally {
      if(isCurrent())setLoading(false);
    }
  }, [operationOperatorId, routeId, storeId, user?.id, resuming, resumeJourneyId, resumeVisitId, repeatVisitId, viewVisitId]);

  useEffect(() => startAutoSync(), []);

  useEffect(() => {
    void loadVisit();
    return()=>{visitLoadGeneration.current++;};
  }, [loadVisit]);

  useEffect(() => {
    if (commercialStep !== 'WAIT_PAYMENT') return;
    window.setTimeout(() => cashReceivedInputRef.current?.focus(), 80);
  }, [commercialStep]);

  async function refreshRemoteStoreData(
    currentStoreId: string,
    localSalesToPreserve: Record<string, unknown>[] = [],
    localSaleItemsToPreserve: Record<string, unknown>[] = [],
    isCurrent: () => boolean = () => true,
  ) {
    const [{ data: storeData }, { data: productsData }, { data: salesData }] = await Promise.all([
      supabase.from('stores').select('*, store_locations(*)').eq('id', currentStoreId).maybeSingle(),
      supabase.from('products').select('*').order('name'),
      operationOperatorId
        ? supabase.from('sales').select('*').eq('store_id', currentStoreId).eq('seller_operator_id', operationOperatorId)
        : supabase.from('sales').select('*').eq('store_id', currentStoreId).limit(0),
    ]);
    const saleIds = ((salesData ?? []) as Record<string, unknown>[]).map((sale) => sale.id).filter(Boolean).map(String);
    const { data: saleItemsData } = saleIds.length > 0
      ? await supabase.from('sale_items').select('*').in('sale_id', saleIds)
      : { data: [] };
    if(!isCurrent())return null;

    if (storeData) setStore(storeData as Record<string, unknown>);
    if (productsData) {
      await cacheProducts(productsData as Record<string, unknown>[]);
      if(!isCurrent())return null;
      setProducts(productsData as Record<string, unknown>[]);
    }
    if (salesData) {
      setSales(mergeRemoteWithPendingLocal(salesData as Record<string, unknown>[], localSalesToPreserve));
    }
    if (saleItemsData) {
      setSaleItems(mergeRemoteSaleItemsWithPendingLocal(
        saleItemsData as Record<string, unknown>[],
        localSaleItemsToPreserve,
        localSalesToPreserve,
      ));
    }
    return (storeData as Record<string, unknown> | null) ?? null;
  }

  async function beginVisit() {
    if (!domainVisit || !user?.id || !storeId) return;
    if (!canOperateCurrentStore()) return;

    await executeVisitMutation(async (actor) => {
      setVisitStartNotice('');
      const preparation = await prepareVisitStart(user.id, operationOperatorId, routeId || null, primaryRole === 'Administrador' && !routeId);
      // Preparation may start a combined journey remotely. Timestamp the attempt
      // afterwards so a reload still finds it within that journey's period.
      const result = startVisitAttempt(domainVisit, { ...actor, occurredAt: new Date().toISOString() });
      if (!result.validation.allowed) return { visit: domainVisit, message: result.validation.message, completed: false };

      await persistVisit(result.visit, preparation);
      assertSyncIdentity(preparation.identity);
      setDomainVisit(result.visit);
      setScreenState('VISIT_ACTIVE');
      await updateActiveExecutionStore().catch(() => setVisitStartNotice('La visita ya está iniciada. Falta actualizar su posición en la ruta; actualiza Ruta cuando tengas conexión.'));
      return { visit: result.visit, completed: false };
    });
  }

  async function finishAsNoSale() {
    if (!domainVisit) return;
    if (changeDrafts.length || hasChangeDraftContent(activeChange)) {
      await finishChangesOnly();
      return;
    }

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
    if (!canOperateCurrentStore()) return;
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
    if (!canOperateCurrentStore()) return;

    if (nextItems.length === 0) {
      setCancellationOpen(true);
      return;
    }
    setSaving(true);
    try {
      const sale = buildSale({
        saleId,
        visitId: domainVisit.id,
        sellerId: user.id,
        storeId: String(storeId),
        items: nextItems,
      });
      const validation = validateSaleDraft({ sale, inventory: effectiveInventory });
      if (!validation.allowed) {
        alert(formatSaleDraftValidationMessage(validation.message, nextItems, effectiveInventory, sellableProducts));
        return;
      }

      await persistSaleDraft(nextItems);
      setSaleDraftItems(nextItems);
      persistVisitFlowSnapshot({
        saleDraftItems: nextItems,
      });
    } finally {
      setSaving(false);
    }
  }

  async function persistSaleDraft(nextItems: SaleDraftItem[]) {
    if (!domainVisit || !user?.id || !storeId || !saleId) return;
    if (!operationOperatorId) {
      alert('No se encontro un operador activo para registrar la venta.');
      return;
    }
    if (!storeOwnershipAllowed) {
      alert('La tienda pertenece a otro operador. No se puede registrar venta.');
      return;
    }

    const total = nextItems.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
    const salePayload = {
      id: saleId,
      visit_id: domainVisit.id,
      store_id: storeId,
      seller_id: user.id,
      seller_operator_id: operationOperatorId,
      ...prospectSaleFields,
      subtotal: total,
      discount_total: 0,
      total,
      status: 'capturada',
      updated_at: new Date().toISOString(),
    };
    const nextByProduct = new Map(nextItems.map((item) => [item.productId, item]));
    const previousIds = saleItems
      .filter((item) => String(item.sale_id ?? '') === saleId)
      .map((item) => String(item.product_id ?? ''))
      .filter(Boolean);
    const productIds = [...new Set([...previousIds, ...nextByProduct.keys()])];
    const savedItems: Record<string, unknown>[] = [];

    for (const productId of productIds) {
      const item = nextByProduct.get(productId);
      const product = products.find((entry) => String(entry.id ?? entry.local_id ?? entry.remote_id ?? '') === productId);
      const operatorFields = getProductOperatorFields({
        product,
        operatorId: operationOperatorId,
        operatorProducts,
        ability: 'can_sell',
      });
      if (item && !operatorFields.allowed) {
        alert('El producto no esta autorizado para venta por el operador actual.');
        return;
      }
      savedItems.push({
        id: `sale_item:${saleId}:${productId}`,
        sale_id: saleId,
        product_id: productId,
        owner_operator_id: operatorFields.owner_operator_id,
        custodian_operator_id: operatorFields.custodian_operator_id,
        commercial_agreement_id: operatorFields.commercial_agreement_id,
        settlement_status: 'pending',
        quantity: item?.quantity ?? 0,
        unit_price: item?.unitPrice ?? 0,
        discount_amount: 0,
        subtotal: item ? item.quantity * item.unitPrice : 0,
      });
    }

    const saved = await saveLocalSaleWithItems({ sale: salePayload, items: savedItems });
    const sale = saved.sale;
    setSales((current) => mergeById(current, [sale]));
    setSaleItems((current) => mergeById(current.filter((item) => String(item.sale_id ?? '') !== saleId), saved.items));
    persistVisitFlowSnapshot({
      saleDraftItems: nextItems,
      commercialStep,
    });
    void processSyncQueue();
  }

  async function cancelCurrentSale() {
    if (!domainVisit || !activeSale || !user?.id || !canOperateCurrentStore() || !operationOperatorId) return;
    if (!cancellationReason.trim()) return;
    await executeVisitMutation(async () => {
      const result = cancelSaleThroughDomain({sale:activeSale,visit:domainVisit,reason:cancellationReason.trim(),userId:user.id});
      if (!result.decision.allowed) return {visit:domainVisit,message:result.decision.validations.find(v=>!v.allowed)?.message ?? 'No se pudo cancelar.',completed:false};
      if (paymentRegistered) return {visit:domainVisit,message:'Ya hay un cobro. Revisa la devolución del dinero antes de cancelar.',completed:false};
      const keepsChanges = changeDrafts.length > 0 || hasChangeDraftContent(activeChange);
      const confirmed = keepsChanges ? (changesConfirmed ? changeDrafts : await confirmChanges(false)) : [];
      if (keepsChanges && !confirmed?.length) return {visit:domainVisit,message:'Completa los cambios antes de cancelar la compra.',completed:false};
      const payload = keepsChanges ? {...toLocalVisitPayloadWithProspect(domainVisit,prospectId || null),no_sale_reason:cancellationReason.trim()}
        : toLocalVisitPayloadWithProspect(result.visit,prospectId || null);
      const saved = await cancelLocalSaleAndVisit({saleId,actor:user.id,operatorId:operationOperatorId,
        keepVisitOpen:keepsChanges,visit:{...payload,operator_id:operationOperatorId}});
      if (saved.sale) setSales(current=>mergeById(current,[saved.sale!]));
      setSaleDraftItems([]);setCancellationOpen(false);
      if (keepsChanges) {
        setCancelledPurchaseReason(cancellationReason.trim());setChangesRemissionHash('');setCommercialStep('CHANGES');
        setRemissionPrinted(false);setLastPrintedRemissionHash('');setPaymentRegistered(false);
        persistVisitFlowSnapshot({saleDraftItems:[],commercialStep:'CHANGES',cancelledPurchaseReason:cancellationReason.trim(),changesRemissionHash:'',
          remissionPrinted:false,remissionHash:'',paymentStarted:false,paymentRegistered:false});
        void processSyncQueue();
        return {visit:domainVisit,message:'Compra cancelada. Los cambios se conservan; imprime su remisión y finaliza la visita.',completed:false};
      }
      setDomainVisit(result.visit);
      await completeVisit(result.visit,'VISIT_DONE','COMPRA CANCELADA','La compra se canceló sin venta ni cobro.');
      void processSyncQueue();return {visit:result.visit,completed:true};
    });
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
    if (!domainVisit || !user?.id || !storeId) return null;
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

    const changePayload = {
      id: activeChange.id,
      store_id: storeId,
      visit_id: domainVisit.id,
      seller_id: user.id,
      change_type: activeChange.reason,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    const savedItems: Record<string, unknown>[] = [];
    for (const item of activeChange.receivedItems) {
      savedItems.push({
        id: `change_item:${activeChange.id}:received:${item.productId}`,
        change_id: activeChange.id,
        product_id: item.productId,
        quantity: item.quantity,
        direction: 'received',
      });
    }
    for (const item of activeChange.deliveredItems) {
      savedItems.push({
        id: `change_item:${activeChange.id}:delivered:${item.productId}`,
        change_id: activeChange.id,
        product_id: item.productId,
        quantity: item.quantity,
        direction: 'delivered',
      });
    }

    await saveLocalChangeWithItems({ change: changePayload, items: savedItems });
    setChangeDrafts((current) => [...current.filter((item) => item.id !== activeChange.id), activeChange]);
    setActiveChange(createEmptyChangeDraft());
    setSales((current) => current);
    setSaleItems((current) => current);
    void processSyncQueue();
    return activeChange;
  }

  async function confirmChanges(continueToSale = true) {
    if (!domainVisit || !user?.id || !storeId) return null;
    let nextChangeDrafts = changeDrafts;

    if (hasChangeDraftContent(activeChange)) {
      const saved = await saveActiveChange();
      if (!saved) return null;
      nextChangeDrafts = [...changeDrafts.filter((item) => item.id !== saved.id), saved];
    }

    for (const changeDraft of nextChangeDrafts) {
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
        return null;
      }
    }

    setChangesConfirmed(true);
    if (continueToSale) setCommercialStep('SALE');
    persistVisitFlowSnapshot({
      changesConfirmed: true,
      commercialStep: continueToSale ? 'SALE' : commercialStep,
    });
    return nextChangeDrafts;
  }

  async function finishChangesOnly() {
    if (!domainVisit || !user?.id || !usesSellerRouteInventory || !operationOperatorId || !canOperateCurrentStore()) return;
    if (saleDraftItems.length || paymentRegistered || commercialStep === 'WAIT_PAYMENT') {
      alert('Esta visita tiene productos de venta o un cobro. No puede finalizar como solo cambios.');
      return;
    }
    await executeVisitMutation(async actor => {
      const confirmed = changesConfirmed ? changeDrafts : await confirmChanges(false);
      if (!confirmed?.length) return {visit: domainVisit, message:'Registra al menos un cambio completo.', completed:false};
      const contentHash = JSON.stringify(confirmed);
      if (changesRemissionHash !== contentHash) {
        const receipt = buildChangesOnlyReceipt({visitId:domainVisit.id,storeName:String(store?.name ?? ''),sellerName,finishedAt:new Date().toISOString(),changes:confirmed});
        const printed = rawBtAvailable ? printWithRawBt({type:'thermal-text',text:receipt.text,title:'Remisión de cambios',characterWidth:32}) : await printHtmlDocument(receipt.output);
        const ok = 'status' in printed ? printed.status === 'dispatched' : printed.ok;
        if (!ok) return {visit:domainVisit,message:'No se pudo enviar la remisión a impresión. Reintenta; la visita sigue abierta.',completed:false};
        setChangesRemissionHash(contentHash);persistVisitFlowSnapshot({changesRemissionHash:contentHash,changesConfirmed:true});
        return {visit:domainVisit,message:'Remisión de cambios enviada a impresión. Revisa el documento y pulsa Finalizar solo cambios.',completed:false};
      }
      const reason = cancelledPurchaseReason ? CHANGES_ONLY_REASON + ' | Compra cancelada: ' + cancelledPurchaseReason : CHANGES_ONLY_REASON;
      const result = finalizeVisitWithOutcome({visit:domainVisit, actor, outcome:'SIN_VENTA', reason});
      if (!result.validation.allowed) return {visit:domainVisit, message:result.validation.message, completed:false};
      await completeLocalChangesOnlyVisit({actor:user.id, operatorId:operationOperatorId,
        visit:{...toLocalVisitPayloadWithProspect(result.visit, prospectId || null), operator_id:operationOperatorId}});
      setChangeDrafts(confirmed);
      await completeVisit(result.visit, 'VISIT_DONE', 'SOLO CAMBIOS', 'Los cambios quedaron registrados. No hubo venta ni cobro.', confirmed);
      void processSyncQueue();
      return {visit:result.visit, completed:true};
    });
  }

  async function printChangesOnly() {
    if (!domainVisit || !isChangesOnlyReason(domainVisit.noSaleReason) || !domainVisit.finishedAt) return;
    const receipt = buildChangesOnlyReceipt({visitId:domainVisit.id, storeName:String(store?.name ?? ''),
      sellerName, finishedAt:domainVisit.finishedAt, changes:changeDrafts});
    if (rawBtAvailable) {
      const result = printWithRawBt({type:'thermal-text', text:receipt.text, title:'Comprobante de cambios', characterWidth:32});
      setPaymentMessage(result.message);
    } else {
      const result = await printHtmlDocument(receipt.output);
      setPaymentMessage(result.ok ? 'Comprobante enviado a impresion.' : result.reason ?? 'No fue posible imprimir.');
    }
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

    const validation = validateSaleDraft({ sale: activeSale, inventory: effectiveInventory });
    if (!validation.allowed) {
      alert(formatSaleDraftValidationMessage(validation.message, saleDraftItems, effectiveInventory, sellableProducts));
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
    persistVisitFlowSnapshot({
      changesConfirmed: true,
      commercialStep: 'REMISSION',
      saleDraftItems,
    });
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

  async function printRemissionWithRawBt() {
    if (rawBtPrintingRef.current) return;
    if (!remissionDraft || remissionDraft.remission.state !== 'GENERADA' || !saleId) return;
    rawBtPrintingRef.current = true;
    setRawBtPrinting(true);
    try {
      const printedHash = String(remissionDraft.remission.contentHash ?? '');
      const printableRemission = buildPrintableRemissionData();
      if (!printableRemission) return;

      const rawBtTicket = renderThermal58mmText(printableRemission);
      await persistPrintedRemission(printedHash, 'rawbt');
      const result = printWithRawBt(rawBtTicket);
      setRemissionPrintMessage({
        kind: result.status === 'dispatched' ? 'success' : 'warning',
        text: result.message,
      });
    } finally {
      rawBtPrintingRef.current = false;
      setRawBtPrinting(false);
    }
  }

  async function downloadRemissionPdf() {
    if (!remissionDraft || remissionDraft.remission.state !== 'GENERADA' || !saleId) return;
    const pdfOutput = buildRemissionPdfOutput();
    if (!pdfOutput) return;
    await persistPrintedRemission(String(remissionDraft.remission.contentHash ?? ''), 'browser');
    const result = downloadPdfDocument(pdfOutput);
    setRemissionPrintMessage({
      kind: result.status === 'downloaded' ? 'success' : 'warning',
      text: result.message,
    });
  }

  async function previewRemissionPdf() {
    if (!remissionDraft || remissionDraft.remission.state !== 'GENERADA' || !saleId) return;
    const pdfOutput = buildRemissionPdfOutput();
    if (!pdfOutput) return;
    await persistPrintedRemission(String(remissionDraft.remission.contentHash ?? ''), 'browser');
    const result = openPdfPreview(pdfOutput);
    setRemissionPrintMessage({
      kind: result.status === 'preview-opened' ? 'success' : 'warning',
      text: result.message,
    });
  }

  function handlePrintCenterAction(actionId: PrintCenterActionId) {
    if (actionId === 'browser-ticket') return printRemission();
    if (actionId === 'rawbt') {
      void printRemissionWithRawBt();
      return;
    }
    if (actionId === 'pdf-preview') {
      void previewRemissionPdf();
      return;
    }
    void downloadRemissionPdf();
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
      seller_operator_id: operationOperatorId,
      ...prospectSaleFields,
      seller_flow_changes_confirmed_at: new Date().toISOString(),
      seller_flow_remission_printed_at: new Date().toISOString(),
      seller_flow_remission_hash: printedHash,
    });
    setRemissionPrinted(true);
    setLastPrintedRemissionHash(printedHash);
    setLastRemissionPrintChannel(channel);
    setCommercialStep('REMISSION');
    persistVisitFlowSnapshot({
      changesConfirmed: true,
      remissionPrinted: true,
      remissionHash: printedHash,
      commercialStep: 'REMISSION',
    });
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
    try {
      if (!usesSellerRouteInventory) await assertDirectWarehouseAvailability(saleId, String(operationOperatorId ?? ''));
    } catch (error) {
      setPaymentConfirmationOpen(false);
      setPaymentMessage(error instanceof Error ? error.message : 'No se pudo confirmar bodega.');
      alert(error instanceof Error ? error.message : 'No se pudo confirmar bodega.');
      return;
    }
    await saveLocalSale({
      id: saleId,
      seller_operator_id: operationOperatorId,
      ...prospectSaleFields,
      seller_flow_payment_started_at: new Date().toISOString(),
    });
    setPaymentConfirmationOpen(false);
    setCommercialStep('WAIT_PAYMENT');
    setPaymentMessage('');
    persistVisitFlowSnapshot({
      paymentStarted: true,
      commercialStep: 'WAIT_PAYMENT',
      paymentMessage: '',
    });
  }

  async function registerCashPayment() {
    if (!activeSale || !domainVisit || !user?.id || !storeId || !saleId || saving || collecting.current || paymentRegistered) return;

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

    collecting.current=true;
    setSaving(true);
    try {
      if (!usesSellerRouteInventory) await assertDirectWarehouseAvailability(saleId, String(operationOperatorId ?? ''));
      await saveLocalPaymentAndSale({ payment: {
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
      }, sale: {
        id: saleId,
        seller_operator_id: operationOperatorId,
        ...prospectSaleFields,
        status: 'cobrada',
        seller_flow_payment_started_at: paidAt,
        seller_flow_payment_registered_at: paidAt,
      } });
      setPaymentRegistered(true);
      setReceiptPrinted(false);
      setLastReceiptPrintChannel(null);
      setPaymentMessage('Cobro registrado correctamente.');
      persistVisitFlowSnapshot({
        paymentStarted: true,
        paymentRegistered: true,
        receiptPrinted: false,
        receiptPrintChannel: null,
        commercialStep: 'WAIT_PAYMENT',
        cashReceived,
        paymentMessage: 'Cobro registrado correctamente.',
      });
      void processSyncQueue();
    } catch (error) {
      setPaymentMessage(error instanceof Error ? error.message : 'No se pudo registrar el cobro. La venta se conserva.');
    } finally {
      collecting.current=false;
      setSaving(false);
    }
  }

  function persistVisitFlowSnapshot(overrides: Partial<VisitFlowSnapshot>) {
    if (!user?.id || !storeId || !domainVisit?.id || !saleId || !flowSnapshotKey) return;
    writeVisitFlowSnapshot(flowSnapshotKey, {
      version: 1,
      sellerId: user.id,
      storeId: String(storeId),
      routeId,
      visitId: domainVisit.id,
      saleId,
      commercialStep,
      saleDraftItems,
      changesConfirmed,
      remissionPrinted,
      remissionHash: lastPrintedRemissionHash,
      paymentStarted: commercialStep === 'WAIT_PAYMENT',
      paymentRegistered,
      receiptPrinted,
      receiptPrintChannel: lastReceiptPrintChannel,
      cashReceived,
      paymentMessage,
      cancelledPurchaseReason,
      changesRemissionHash,
      updatedAt: new Date().toISOString(),
      ...overrides,
    });
  }

  function requestPrintReceipt() {
    if (!paymentRegistered) return;
    if (rawBtAvailable) {
      void printReceiptWithRawBt();
      return;
    }

    setReceiptPrintCenterOpen(true);
  }

  async function printReceiptBrowserTicket() {
    const printableReceipt = buildPrintablePaymentReceiptData();
    if (!printableReceipt) {
      setPaymentMessage('No fue posible preparar los datos del Recibo de Cobro.');
      return;
    }

    try {
      const thermalTemplate = requirePrintTemplate('thermal-58mm');
      const thermalTicket = thermalTemplate.render(printableReceipt) as HtmlPrintOutput;
      const result = await printHtmlDocument(thermalTicket);
      if (result.ok) {
        await markReceiptPrinted('browser', 'Ticket de cobro enviado a impresion.');
        return;
      }
      setPaymentMessage(result.reason ?? 'No fue posible imprimir el ticket de cobro.');
    } catch {
      setPaymentMessage('No fue posible generar el ticket de cobro.');
    }
  }

  async function printReceiptWithRawBt() {
    if (rawBtPrintingRef.current) return;

    const printableReceipt = buildPrintablePaymentReceiptData();
    if (!printableReceipt) {
      setPaymentMessage('No fue posible preparar los datos del Recibo de Cobro.');
      return;
    }

    rawBtPrintingRef.current = true;
    setRawBtPrinting(true);
    try {
      const rawBtTicket = renderThermal58mmText(printableReceipt);
      const wasReceiptPrinted = receiptPrinted;
      await markReceiptPrinted('rawbt', 'Recibo de cobro impreso correctamente.');
      const result = printWithRawBt(rawBtTicket);
      if (result.status === 'dispatched') {
        setPaymentMessage(result.message);
        return;
      }
      void markReceiptPrintFailed(result.message, { clearLocal: !wasReceiptPrinted });
    } finally {
      rawBtPrintingRef.current = false;
      setRawBtPrinting(false);
    }
  }

  async function previewReceiptPdf() {
    const receiptPdf = buildReceiptPdfOutput();
    if (!receiptPdf) return;
    await markReceiptPrinted('pdf-preview', 'Vista previa del recibo solicitada.');
    const result = openPdfPreview(receiptPdf);
    if (result.status === 'preview-opened') {
      setPaymentMessage(result.message);
      return;
    }
    setPaymentMessage(result.message);
  }

  async function downloadReceiptPdf() {
    const receiptPdf = buildReceiptPdfOutput();
    if (!receiptPdf) return;
    await markReceiptPrinted('pdf-download', 'Descarga del recibo solicitada.');
    const result = downloadPdfDocument(receiptPdf);
    if (result.status === 'downloaded') {
      setPaymentMessage(result.message);
      return;
    }
    setPaymentMessage(result.message);
  }

  function buildReceiptPdfOutput(): PdfPrintOutput | null {
    const printableReceipt = buildPrintablePaymentReceiptData();
    if (!printableReceipt) {
      setPaymentMessage('No fue posible preparar los datos del Recibo de Cobro.');
      return null;
    }

    try {
      return requirePrintTemplate('letter-pdf').render(printableReceipt);
    } catch {
      setPaymentMessage('No fue posible generar el PDF del Recibo de Cobro.');
      return null;
    }
  }

  function handleReceiptPrintCenterAction(actionId: PrintCenterActionId) {
    if (actionId === 'browser-ticket') {
      return printReceiptBrowserTicket();
    }
    if (actionId === 'rawbt') {
      return printReceiptWithRawBt();
    }
    if (actionId === 'pdf-preview') {
      return previewReceiptPdf();
    }
    return downloadReceiptPdf();
  }

  async function printReceipt() {
    if (!paymentRegistered) return;

    const printableReceipt = buildPrintablePaymentReceiptData();
    if (!printableReceipt) {
      setPaymentMessage('No fue posible preparar los datos del Recibo de Cobro.');
      return;
    }

    try {
      const receiptPdf = requirePrintTemplate('letter-pdf').render(printableReceipt);
      const result = downloadPdfDocument(receiptPdf);
      if (result.status === 'downloaded') {
        await markReceiptPrinted('pdf-download', result.message);
        return;
      }
      markReceiptPrintFailed(result.message);
    } catch {
      markReceiptPrintFailed('No fue posible generar el PDF del Recibo de Cobro.');
    }
  }

  async function markReceiptPrinted(channel: ReceiptPrintChannel, message: string) {
    const printedAt = new Date().toISOString();
    if (saleId) {
      await saveLocalSale({
        id: saleId,
        seller_operator_id: operationOperatorId,
        ...prospectSaleFields,
        seller_flow_receipt_printed_at: printedAt,
        seller_flow_receipt_print_channel: channel,
      }, { enqueueSync: false });
    }
    setReceiptPrinted(true);
    setLastReceiptPrintChannel(channel);
    setReceiptPrintCenterOpen(false);
    setPaymentMessage(message);
    persistVisitFlowSnapshot({
      paymentStarted: true,
      paymentRegistered: true,
      receiptPrinted: true,
      receiptPrintChannel: channel,
      commercialStep: 'WAIT_PAYMENT',
      cashReceived,
      paymentMessage: message,
      updatedAt: printedAt,
    });
  }

  async function markReceiptPrintFailed(message: string, options: { clearLocal?: boolean } = {}) {
    setPaymentMessage(message);
    if (receiptPrinted) return;
    if (options.clearLocal && saleId) {
      await saveLocalSale({
        id: saleId,
        seller_operator_id: operationOperatorId,
        ...prospectSaleFields,
        seller_flow_receipt_printed_at: null,
        seller_flow_receipt_print_channel: null,
      }, { enqueueSync: false });
    }
    persistVisitFlowSnapshot({
      paymentStarted: true,
      paymentRegistered: true,
      receiptPrinted: false,
      receiptPrintChannel: null,
      commercialStep: 'WAIT_PAYMENT',
      cashReceived,
      paymentMessage: message,
    });
  }

  function requestClosePaidVisit() {
    if (!paymentRegistered) {
      setPaymentMessage('Primero registra el cobro.');
      return;
    }
    if (!receiptPrinted) {
      setPaymentMessage('Primero imprime el recibo de cobro para poder cerrar la visita.');
      return;
    }
    setVisitCloseConfirmationOpen(true);
  }

  async function closePaidVisit() {
    if (!domainVisit || !paymentRegistered || !receiptPrinted || !user?.id) {
      setPaymentMessage('Primero registra el cobro e imprime el recibo de cobro.');
      return;
    }
    if (!canOperateCurrentStore()) return;
    if (!saleId || !operationOperatorId) {
      setPaymentMessage('No se encontro la venta o el operador para cerrar la visita.');
      return;
    }
    const currentUserId = user.id;

    setVisitCloseConfirmationOpen(false);
    await executeVisitMutation(async (actor) => {
      const result = finalizeVisitWithOutcome({
        visit: domainVisit,
        actor,
        outcome: 'VENTA_REALIZADA',
      });
      if (!result.validation.allowed) {
        return { visit: domainVisit, message: result.validation.message, completed: false };
      }

      if (!usesSellerRouteInventory) await assertDirectWarehouseAvailability(saleId, operationOperatorId, { refreshLocal: true });
      await completeLocalPaidVisit({
        saleId,
        actor: currentUserId,
        operatorId: operationOperatorId,
        inventorySource: usesSellerRouteInventory ? 'seller' : 'warehouse',
        visit: {
          ...toLocalVisitPayloadWithProspect(result.visit, prospectId || null),
          operator_id: operationOperatorId,
        },
      });
      await completeVisit(result.visit, 'VISIT_DONE', 'VISITA COMPLETADA', 'La venta, el cobro y el recibo quedaron registrados correctamente.');
      persistVisitFlowSnapshot({
        paymentStarted: true,
        paymentRegistered: true,
        receiptPrinted: true,
        receiptPrintChannel: lastReceiptPrintChannel,
        commercialStep: 'WAIT_PAYMENT',
      });
      void processSyncQueue();
      return { visit: result.visit, completed: true };
    });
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
    const afterSale = getVisualInventory({ inventory: effectiveInventory, saleItems: saleDraftItems, changes: [] });
    return effectiveInventory.map((item) => ({
      ...item,
      quantity: Number(afterSale.get(item.productId) ?? item.quantity),
    }));
  }

  async function executeVisitMutation(
    operation: (actor: ReturnType<typeof createSellerActor>) => Promise<{ visit: VisitaTienda; message?: string; completed: boolean }>,
  ) {
    if (!user?.id || saving || visitMutationLock.current) return;
    visitMutationLock.current = true;
    const mutationIdentity = getSyncIdentity();
    setSaving(true);
    try {
      const location = await getCurrentPosition().catch(() => null);
      assertSyncIdentity(mutationIdentity);
      const actor = createSellerActor({
        userId: user.id,
        location,
      });
      const result = await operation(actor);
      if (result.message) alert(result.message);
    } catch (error) {
      if (mutationIdentity.userId !== getSyncIdentity().userId || mutationIdentity.generation !== getSyncIdentity().generation) return;
      if ((error as {code?: string})?.code === 'PREVIOUS_JOURNEY_OPEN') {
        setVisitStartNotice('La jornada anterior sigue abierta y bloquea nuevas visitas en todas las tiendas. Revisa primero sus visitas y después termina esa jornada, sin borrar ventas ni cobros.');
        return;
      }
      if ((error as {code?: string})?.code === 'VISIT_ALREADY_OPEN') {
        await loadVisit();
        setVisitStartNotice('Se recuperó la visita que ya estaba abierta. Puedes continuar sin duplicarla.');
        return;
      }
      const message = error && typeof error === 'object' && 'message' in error
        && typeof error.message === 'string' && error.message.trim()
        ? error.message
        : 'No fue posible guardar la visita. Revisa los datos e intenta nuevamente.';
      setPaymentMessage(message);
      alert(message);
    } finally {
      visitMutationLock.current = false;
      setSaving(false);
    }
  }

  async function persistVisit(visit: VisitaTienda, preparation?: VisitPreparation) {
    if (!operationOperatorId) {
      throw new Error('No se encontro un operador activo para registrar la visita.');
    }
    if (!storeOwnershipAllowed) {
      throw new Error('La tienda pertenece a otro operador. No se puede registrar la visita.');
    }

    await saveLocalVisit({
      ...toLocalVisitPayloadWithProspect(visit, prospectId || null),
      operator_id: operationOperatorId,
      ...(repeatOfVisitId ? {repeat_of_visit_id: repeatOfVisitId} : {}),
      ...(/^\d{1,20}$/.test(denueBusinessId)?{idempotency_key:'denue-first-sale:'+denueBusinessId+':'+visit.id}:{}),
    }, preparation);
    void processSyncQueue();
  }

  function canOperateCurrentStore() {
    if (!operationOperatorId) {
      alert('No se encontro un operador activo para esta operacion.');
      return false;
    }

    if (!storeOwnershipAllowed) {
      alert('La tienda pertenece a otro operador. No se puede operar como tienda propia.');
      return false;
    }

    return true;
  }

  async function completeVisit(visit: VisitaTienda, state: ScreenState, title: string, message: string, completedChanges = changeDrafts) {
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
      nextStopLocation: getPrimaryLocation(nextStop),
      remainingStores: progress.pendingStores,
      storeName: String(store?.name ?? 'Tienda sin nombre'),
      result: formatVisitOutcome(visit.finalOutcome, visit.noSaleReason),
      productsSold: visit.finalOutcome === 'VENTA_REALIZADA' ? salePieces : 0,
      productsChanged: completedChanges.reduce((sum, change) => (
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
    const execution = await getActiveSellerRouteExecutionOfflineFirst(user.id, operationOperatorId, true).catch(() => null);
    if (execution?.status === 'active' && execution.current_store_id !== storeId) {
      await updateRouteExecutionCurrentStoreOffline(execution.id, String(storeId));
    }
  }

  function goToNextStop() {
    if (!completion?.nextStop || !routeId) {
      navigate(resolveVisitReturnTarget(returnTo));
      return;
    }

    const nextLocation = getPrimaryLocation(completion.nextStop);
    const latitude = Number(nextLocation?.latitude);
    const longitude = Number(nextLocation?.longitude);

    if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
      window.open(`https://www.google.com/maps/dir/?api=1&destination=${latitude},${longitude}&travelmode=driving`, '_blank', 'noopener,noreferrer');
      // Leave the app on the next store before Android may suspend this tab.
      navigate(buildNextVisitUrl(completion.nextStop.store_id, routeId, returnTo));
      return;
    }

    navigate(resolveVisitReturnTarget(returnTo));
  }

  if (loading) {
    return (
      <div style={pageStyle}>
        <p>Cargando visita...</p>
      </div>
    );
  }

  if (resuming && screenState==='STORE_INFO') {
    return <div style={pageStyle}><section style={panelStyle}>
      <h2>Visita pendiente</h2>
      <p role="alert">{visitStartNotice || 'No se pudo recuperar el paso de la visita. Pide a Administración revisar su estado antes de continuar.'}</p>
      <button type="button" style={primaryButtonStyle} onClick={()=>void loadVisit()}>Reintentar recuperación</button>
      <button type="button" style={secondaryButtonStyle} onClick={()=>navigate('/sync')}>Revisar sincronización</button>
      <button type="button" style={secondaryButtonStyle} onClick={()=>navigate('/prospectos')}>Volver a Mi día</button>
    </section></div>;
  }
  return (
    <div className="visit-page" style={pageStyle}>
      {resuming && <section style={panelStyle}>
        <strong>{completion ? 'Revisa el cierre de tu jornada' : 'Estás continuando la visita pendiente'}</strong>
        <p>{completion ? 'Vuelve a Mi día para revisar si hay más pendientes.' : 'Conserva la venta original. Si ya recibiste el dinero, no vuelvas a cobrar al cliente.'}</p>
        <button type="button" style={secondaryButtonStyle} onClick={()=>navigate('/prospectos')}>Volver a Mi día</button>
      </section>}
      {screenState === 'STORE_INFO' && visitStartNotice && <section style={panelStyle}><p role="status">{visitStartNotice}</p>
        {visitStartNotice.includes('jornada anterior')&&(['Administrador','Supervisor'].includes(primaryRole??'')?<button type="button" style={secondaryButtonStyle} onClick={()=>navigate('/visitas/antiguas?sellerId='+user?.id)}>Revisar visitas y jornada anterior</button>:<button type="button" style={secondaryButtonStyle} onClick={()=>navigate('/prospectos#prospector-liquidacion')}>Revisar pendientes en Mi día</button>)}
        {!domainVisit && <button type="button" style={secondaryButtonStyle} onClick={() => void loadVisit()}>Reintentar recuperar visita</button>}</section>}
      <RepeatVisitDialog open={newVisitDialogOpen} busy={saving} onCancel={() => setNewVisitDialogOpen(false)} onConfirm={() => {
        if (!domainVisit || saving) return;
        setNewVisitDialogOpen(false);
        const next = new URLSearchParams(searchParams); next.delete('viewVisit'); next.delete('resumeVisit'); next.delete('denueBusinessId');
        next.set('repeatVisit', domainVisit.id); setSearchParams(next);
      }}/>
      {olderDirectVisit && !resuming && <section style={panelStyle}><p role="status">Hay una visita antigua pendiente de revisión. Revisa Mi día antes de iniciar una nueva.</p>
        {['Administrador', 'Supervisor'].includes(primaryRole ?? '') ? <button type="button" style={secondaryButtonStyle}
          onClick={() => navigate(`/visitas/antiguas?sellerId=${user?.id ?? ''}&visitId=${olderDirectVisitId}`)}>Revisar visita antigua</button>
          : <p>Administración o supervisión puede revisarla y registrar su cierre.</p>}
      </section>}
      {repeatOfVisitId && <section style={panelStyle}><p>Esta visita es independiente. La visita anterior y su remisión se conservan.</p>
        <button type="button" style={secondaryButtonStyle} onClick={() => {
          if(screenState==='COMMERCIAL_FLOW')try{persistVisitFlowSnapshot({});}catch{alert('No se pudo conservar el borrador. Guarda la captura antes de consultar otra visita.');return;}
          const next=new URLSearchParams(searchParams);next.set('viewVisit',repeatOfVisitId);setSearchParams(next);
        }}>Ver visita anterior</button></section>}
      {screenState !== 'VISIT_DONE' && screenState !== 'VISIT_REQUEUED' && screenState !== 'VISIT_ALREADY_CLOSED' && (
        <StoreInfoPanel store={store} location={currentLocation} commercialInfo={commercialInfo} />
      )}

      {screenState === 'STORE_INFO' && (
        <section style={panelStyle}>
          <p className="section-kicker">Intento {attemptNumber}</p>
          <h2>{String(store?.name ?? 'Tu siguiente tienda')}</h2>
          <div style={{ display: 'grid', gap: '10px', marginBottom: '12px' }}>
            {currentLocation?.latitude != null && currentLocation?.longitude != null
              && Number.isFinite(Number(currentLocation.latitude)) && Number.isFinite(Number(currentLocation.longitude)) ? (
              <button type="button" style={{ ...primaryButtonStyle, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}
                onClick={() => window.open(`https://www.google.com/maps/dir/?api=1&destination=${Number(currentLocation.latitude)},${Number(currentLocation.longitude)}&travelmode=driving`, '_blank', 'noopener,noreferrer')}>
                <MapPin size={20} /> Ir a tienda
              </button>
            ) : <p role="status">Esta tienda no tiene ubicacion GPS registrada.</p>}
          </div>
          {primaryRole === 'Prospector' && domainVisit && user && operationOperatorId && routeId && ['TIENDA_CERRADA','TENDERO_AUSENTE','NO_ESTABA_TENDERO'].includes(String(domainVisit.finalOutcome)) && <div style={{padding:'0 22px 22px'}}><RecoveryProposal key={domainVisit.id} name={String(store?.name ?? 'Tienda')} source={{seller_id:user.id,operator_id:operationOperatorId,store_id:String(storeId),source_route_id:routeId,source_date:businessDateKey(domainVisit.startedAt ?? completion?.finishedAt ?? new Date()),source_visit_id:domainVisit.id,reason:domainVisit.finalOutcome==='TIENDA_CERRADA'?'temporarily_closed':'shopkeeper_absent'}}/></div>}
          <button type="button" onClick={() => void beginVisit()} disabled={saving || !domainVisit} style={primaryButtonStyle}>
            {saving ? 'Iniciando...' : 'Ya llegue / Iniciar visita'}
          </button>
        </section>
      )}

      {screenState === 'VISIT_ACTIVE' && (
        <section style={visitOutcomeCardStyle}>
          {visitStartNotice && <p role="status" style={warningNoticeStyle}>{visitStartNotice}</p>}
          <div style={visitOutcomeHeaderStyle}>
            <div>
              <p className="section-kicker">Intento {attemptNumber}</p>
              <h2 style={{ margin: '4px 0' }}>Que paso en esta visita?</h2>
              <p style={{ margin: 0, color: '#64748b' }}>Elige el resultado para continuar con el flujo correcto.</p>
            </div>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                padding: '10px 12px',
                borderRadius: '999px',
                background: '#ecfdf5',
                color: '#047857',
                fontWeight: 800,
              }}
            >
              <Store size={18} />
              Visita activa
            </span>
          </div>

          <button
            type="button"
            onClick={startSaleFlow}
            disabled={saving}
            style={{
              ...primaryButtonStyle,
              minHeight: '72px',
              display: 'inline-flex',
              justifyContent: 'center',
              alignItems: 'center',
              gap: '10px',
              fontSize: '18px',
              background: 'linear-gradient(135deg, #2563eb, #1d4ed8)',
            }}
          >
            <ShoppingCart size={24} />
            Registrar venta o cambios
          </button>

          <div style={outcomeOptionGridStyle}>
            <div style={outcomeOptionStyle}>
              <div style={{ ...outcomeIconStyle, background: '#64748b' }}>
                <Ban size={22} />
              </div>
              <div>
                <h3 style={{ margin: 0 }}>Sin venta</h3>
                <p style={{ margin: '4px 0 0', color: '#64748b' }}>Cuando la tienda abre, pero no compra.</p>
              </div>
              <label>
                Motivo
                <input value={noSaleReason} onChange={(event) => setNoSaleReason(event.target.value)} style={inputStyle} placeholder="Ej. no necesita producto" />
              </label>
              <button type="button" onClick={() => void finishAsNoSale()} disabled={saving} style={secondaryButtonStyle}>
                Guardar sin venta
              </button>
            </div>

            <div style={outcomeOptionStyle}>
              <div style={{ ...outcomeIconStyle, background: '#f97316' }}>
                <Camera size={22} />
              </div>
              <div>
                <h3 style={{ margin: 0 }}>Tienda cerrada</h3>
                <p style={{ margin: '4px 0 0', color: '#64748b' }}>Toma evidencia si la fachada esta cerrada.</p>
              </div>
              <label>
                Fotografia
                <input type="file" accept="image/*" capture="environment" onChange={(event) => setClosedStorePhoto(event.target.files?.[0] ?? null)} style={inputStyle} />
              </label>
              <button type="button" onClick={() => void registerClosedStore()} disabled={saving} style={secondaryButtonStyle}>
                Guardar tienda cerrada
              </button>
            </div>

            <div style={outcomeOptionStyle}>
              <div style={{ ...outcomeIconStyle, background: '#7c3aed' }}>
                <UserX size={22} />
              </div>
              <div>
                <h3 style={{ margin: 0 }}>No estaba el tendero</h3>
                <p style={{ margin: '4px 0 0', color: '#64748b' }}>Para cuando hay tienda abierta, pero no decide quien compra.</p>
              </div>
              <label>
                Motivo
                <input value={tenderoReason} onChange={(event) => setTenderoReason(event.target.value)} style={inputStyle} placeholder="Ej. regreso mas tarde" />
              </label>
              <button type="button" onClick={() => void registerTenderoAusente()} disabled={saving} style={secondaryButtonStyle}>
                Guardar tendero ausente
              </button>
            </div>
          </div>
        </section>
      )}

      {screenState === 'COMMERCIAL_FLOW' && (
        <section style={commercialFlowCardStyle}>
          <p className="section-kicker">Flujo comercial</p>
          <StepTabs active={commercialStep} onSelect={selectCommercialStep} />

          <div style={{padding:'12px 0'}}><button type="button" onClick={()=>setCancellationOpen(true)} disabled={saving} style={secondaryButtonStyle}><Ban size={18}/> La tienda canceló la compra</button></div>
          {commercialStep === 'SALE' && (
            <div style={saleCapturePanelStyle}>
              <div style={saleHeroStyle}>
                <div style={{ minWidth: 0 }}>
                  <h2 style={{ margin: 0 }}>Venta de la tienda</h2>
                  <p style={{ margin: '6px 0 0', color: '#475569' }}>
                    Agrega productos, ajusta cantidades y confirma cuando el pedido este completo.
                  </p>
                </div>
                <div style={{ ...outcomeIconStyle, background: '#2563eb' }}>
                  <ShoppingCart size={24} />
                </div>
              </div>

              <div style={saleSummaryBarStyle}>
                <HeaderField label="Piezas" value={salePieces} />
                <HeaderField label="Subtotal" value={`$${saleTotal.toFixed(2)}`} />
                <HeaderField label="Total a cobrar" value={`$${saleTotal.toFixed(2)}`} />
              </div>

              <div style={saleProductPickerStyle}>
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
                <button
                  type="button"
                  onClick={() => void addSelectedProduct()}
                  disabled={saving}
                  style={{ ...primaryButtonStyle, minHeight: '54px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}
                >
                  <Plus size={20} />
                  Agregar
                </button>
              </div>

              <div style={saleItemsPanelStyle}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
                  <strong>Productos en venta</strong>
                  <span style={{ color: '#64748b', fontWeight: 800 }}>{saleDraftItems.length} productos</span>
                </div>
                {saleDraftItems.length === 0 ? (
                  <p style={{ margin: 0, color: '#64748b' }}>La venta aun no tiene productos agregados.</p>
                ) : (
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
                )}
              </div>


              <button
                type="button"
                onClick={() => void continueToRemission()}
                disabled={saving || saleDraftItems.length === 0}
                style={{ ...primaryButtonStyle, minHeight: '58px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}
              >
                Continuar a remision
                <ArrowRight size={20} />
              </button>
              {usesSellerRouteInventory && changeDrafts.length > 0 && saleDraftItems.length === 0 && (
                <button type="button" onClick={() => void finishChangesOnly()} disabled={saving || paymentRegistered} style={secondaryButtonStyle}>
                  <CheckCircle2 size={18} /> {changesRemissionHash === JSON.stringify(changeDrafts) ? 'Finalizar solo cambios' : 'Imprimir remisión de cambios'}
                </button>
              )}
            </div>
          )}

          {commercialStep === 'CHANGES' && (
            <div style={changeCapturePanelStyle}>
              <div style={changeCaptureHeroStyle}>
                <div style={{ minWidth: 0 }}>
                  <h2 style={{ margin: 0 }}>Cambios de producto</h2>
                  <p style={{ margin: '6px 0 0', color: '#475569' }}>
                    Registra lo que recibes de la tienda y lo que entregas a cambio.
                  </p>
                </div>
                <div style={{ ...outcomeIconStyle, background: changesConfirmed ? '#16a34a' : '#2563eb' }}>
                  {changesConfirmed ? <CheckCircle2 size={24} /> : <PackageCheck size={24} />}
                </div>
              </div>

              {changesConfirmed ? (
                <div style={successNoticeStyle}>Cambios confirmados. La seccion queda bloqueada para continuar con venta.</div>
              ) : (
                <div style={warningNoticeStyle}>Al confirmar, estos cambios ya no podran editarse.</div>
              )}

              <div style={changeFormGridStyle}>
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
              </div>

              <div style={changeActionGridStyle}>
                <button type="button" onClick={() => addChangeProduct('received')} disabled={changesConfirmed} style={{ ...secondaryButtonStyle, minHeight: '58px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                  <PackageCheck size={20} />
                  Agregar recibido
                </button>
                <button type="button" onClick={() => addChangeProduct('delivered')} disabled={changesConfirmed} style={{ ...secondaryButtonStyle, minHeight: '58px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                  <ArrowRight size={20} />
                  Agregar entregado
                </button>
              </div>

              <div style={changeActionGridStyle}>
                <div style={changeListCardStyle}>
                  <strong>Productos recibidos</strong>
                  {activeChange.receivedItems.length === 0 ? <p style={{ margin: 0, color: '#64748b' }}>Aun no hay productos recibidos.</p> : null}
                  <QuantityItemList
                    items={activeChange.receivedItems}
                    onQuantityChange={(productId, quantity) => changeActiveChangeQuantity('received', productId, quantity)}
                    locked={changesConfirmed}
                  />
                </div>
                <div style={changeListCardStyle}>
                  <strong>Productos entregados</strong>
                  {activeChange.deliveredItems.length === 0 ? <p style={{ margin: 0, color: '#64748b' }}>Aun no hay productos entregados.</p> : null}
                  <QuantityItemList
                    items={activeChange.deliveredItems}
                    onQuantityChange={(productId, quantity) => changeActiveChangeQuantity('delivered', productId, quantity)}
                    locked={changesConfirmed}
                  />
                </div>
              </div>

              <div style={summaryGridStyle}>
                <Summary icon={<PackageCheck size={18} />} label="Total recibido" value={sumChangeItems(activeChange.receivedItems)} />
                <Summary icon={<ArrowRight size={18} />} label="Total entregado" value={sumChangeItems(activeChange.deliveredItems)} />
              </div>

              <button type="button" onClick={() => void confirmChanges()} disabled={saving || changesConfirmed} style={{ ...primaryButtonStyle, minHeight: '58px' }}>
                Continuar con venta
              </button>
              {changesConfirmed ? (
                <button type="button" onClick={() => setCommercialStep('SALE')} style={secondaryButtonStyle}>
                  Continuar a venta
                </button>
              ) : null}
              {usesSellerRouteInventory && (changeDrafts.length > 0 || hasChangeDraftContent(activeChange)) && (
                <button type="button" onClick={() => void finishChangesOnly()} disabled={saving || saleDraftItems.length > 0 || paymentRegistered} style={secondaryButtonStyle}>
                  <CheckCircle2 size={18} /> {changesRemissionHash === JSON.stringify(changeDrafts) ? 'Finalizar solo cambios' : 'Imprimir remisión de cambios'}
                </button>
              )}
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
              <div style={remissionHeroStyle}>
                <div style={{ display: 'grid', gap: '14px', alignContent: 'space-between', minWidth: 0 }}>
                  <div>
                    <p className="section-kicker" style={{ margin: 0 }}>
                      Documento comercial
                    </p>
                    <h2 style={{ margin: '6px 0 0', fontSize: '32px', lineHeight: 1 }}>Remision lista para imprimir</h2>
                    <p style={{ margin: '8px 0 0', color: '#475569' }}>
                      Revisa productos, cambios y total antes de pasar a cobro.
                    </p>
                  </div>
                  <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '10px 12px', borderRadius: '999px', background: remissionPrinted && !remissionOutdated ? '#dcfce7' : '#fef9c3', color: remissionPrinted && !remissionOutdated ? '#166534' : '#854d0e', fontWeight: 800 }}>
                      <ReceiptText size={18} />
                      {remissionPrinted && !remissionOutdated ? 'Impresa' : 'Pendiente de impresion'}
                    </span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '10px 12px', borderRadius: '999px', background: '#eff6ff', color: '#1d4ed8', fontWeight: 800 }}>
                      <PackageCheck size={18} />
                      {remissionDraft?.totals.pieces ?? 0} piezas
                    </span>
                  </div>
                </div>

                <div style={remissionFolioCardStyle}>
                  <div>
                    <strong style={{ display: 'block', fontSize: '22px', letterSpacing: 0 }}>MATCA</strong>
                    <span style={{ color: '#cbd5e1', fontWeight: 800 }}>REMISION</span>
                  </div>
                  <HeaderField label="Operacion" value={documentFolios.operationFolio} />
                  <HeaderField label="Folio" value={documentFolios.remissionFolio} />
                  {rawBtAvailable ? (
                    <button type="button" onClick={() => void printRemissionWithRawBt()} disabled={!remissionDraft || rawBtPrinting} style={{ ...primaryButtonStyle, background: '#16a34a', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                      <Printer size={18} />
                      {rawBtPrinting ? 'Abriendo RawBT...' : 'Imprimir remision'}
                    </button>
                  ) : (
                    <button type="button" onClick={() => setPrintCenterOpen(true)} disabled={!remissionDraft} style={{ ...primaryButtonStyle, background: '#16a34a', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                      <Printer size={18} />
                      Opciones de impresion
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
                <Summary icon={<PackageCheck size={18} />} label="Total piezas" value={remissionDraft?.totals.pieces ?? 0} />
                <Summary icon={<PackageCheck size={18} />} label="Cambios recibidos" value={remissionDraft?.totals.changedReceived ?? 0} />
                <Summary icon={<ArrowRight size={18} />} label="Cambios entregados" value={remissionDraft?.totals.changedDelivered ?? 0} />
              </section>

              <section style={{ ...totalDueStyle, borderRadius: '16px', padding: '18px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '14px', flexWrap: 'wrap' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontWeight: 800 }}>
                  <ReceiptText size={22} />
                  Total de la venta
                </span>
                <strong style={{ fontSize: '34px', lineHeight: 1 }}>{formatCurrency(remissionDraft?.totals.saleTotal ?? 0)}</strong>
              </section>

              <section style={{ ...documentSectionStyle, background: '#f8fafc' }}>
                <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-start' }}>
                  <CheckCircle2 size={22} color="#16a34a" style={{ flex: '0 0 auto' }} />
                  <p style={{ margin: 0 }}>Recibi de conformidad la mercancia descrita en este documento.</p>
                </div>
                <div style={{ marginTop: '32px', borderTop: '1px solid #17202a', paddingTop: '8px', textAlign: 'center', color: '#475569', fontWeight: 800 }}>
                  Nombre y firma del cliente
                </div>
                <div style={{ minHeight: '56px', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '12px', color: '#64748b', background: '#fff' }}>
                  Observaciones
                </div>
              </section>

              {(() => {
                const canContinueToPayment = remissionPrinted && !remissionOutdated;
                return (
                  <button
                    type="button"
                    onClick={requestStartPayment}
                    disabled={!canContinueToPayment}
                    style={{
                      ...primaryButtonStyle,
                      minHeight: '58px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '8px',
                      background: canContinueToPayment ? '#16a34a' : '#cbd5e1',
                      color: canContinueToPayment ? '#fff' : '#64748b',
                      borderColor: canContinueToPayment ? '#16a34a' : '#cbd5e1',
                      cursor: canContinueToPayment ? 'pointer' : 'not-allowed',
                      boxShadow: canContinueToPayment ? '0 14px 30px rgba(22, 163, 74, 0.22)' : 'none',
                    }}
                  >
                    {canContinueToPayment ? 'Continuar a cobro' : 'Imprime la remision para continuar'}
                    <ArrowRight size={20} />
                  </button>
                );
              })()}
            </div>
          )}

          {commercialStep === 'WAIT_PAYMENT' && (
            <div style={paymentPanelStyle}>
              <div style={paymentHeroStyle}>
                <div style={{ minWidth: 0 }}>
                  <p className="section-kicker" style={{ margin: 0 }}>
                    Cobro
                  </p>
                  <h2 style={{ margin: '6px 0 0', fontSize: '32px', lineHeight: 1 }}>Cobro de la venta</h2>
                  <p style={{ margin: '8px 0 0', color: '#475569' }}>
                    Confirma el efectivo recibido y registra el pago para poder imprimir el recibo.
                  </p>
                </div>
                <section style={paymentTotalCardStyle}>
                  <span style={{ color: '#cbd5e1', fontWeight: 800 }}>Total a cobrar</span>
                  <strong style={{ fontSize: '38px', lineHeight: 1 }}>{formatCurrency(saleTotal)}</strong>
                  <span style={{ color: '#cbd5e1', fontWeight: 700 }}>{salePieces} piezas vendidas</span>
                </section>
              </div>

              <section style={remissionHeaderStyle}>
                <HeaderField label="Tienda" value={String(store?.name ?? 'Tienda sin nombre')} />
                <HeaderField label="Encargado" value={getStoreManagerName(store)} />
                <HeaderField label="Vendedor" value={sellerName} />
                <HeaderField label="Fecha" value={formatDateTime(new Date().toISOString())} />
                <HeaderField label="Folio maestro" value={documentFolios.operationFolio} />
                <HeaderField label="Remision relacionada" value={documentFolios.remissionFolio} />
              </section>

              <section style={documentSectionStyle}>
                <h3 style={documentTitleStyle}>Forma de pago</h3>
                <div style={paymentMethodsGridStyle}>
                  {sellerPaymentMethods.map((method) => (
                    <PaymentMethodButton
                      key={method.id}
                      method={method}
                      selected={selectedPaymentMethod === method.id}
                      locked={paymentRegistered}
                      onSelect={(methodId) => setSelectedPaymentMethod(methodId)}
                    />
                  ))}
                </div>
              </section>

              <section style={documentSectionStyle}>
                <h3 style={documentTitleStyle}>Efectivo recibido</h3>
                <div style={cashBoxStyle}>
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
                      style={{ ...inputStyle, minHeight: '62px', fontSize: '30px', fontWeight: 900 }}
                      placeholder="0.00"
                    />
                  </label>
                  <section style={{ ...paymentTotalCardStyle, background: '#0f766e' }}>
                    <span style={{ color: '#ccfbf1', fontWeight: 800 }}>Cambio</span>
                    <strong style={{ fontSize: '34px', lineHeight: 1 }}>{formatCurrency(cashChange)}</strong>
                    <span style={{ color: '#ccfbf1', fontWeight: 700 }}>Entregar al cliente</span>
                  </section>
                </div>
              </section>

              {paymentMessage ? (
                <div style={paymentRegistered ? successNoticeStyle : warningNoticeStyle}>{paymentMessage}</div>
              ) : null}

              <button
                type="button"
                onClick={() => void registerCashPayment()}
                disabled={saving || paymentRegistered}
                style={{ ...primaryButtonStyle, minHeight: '60px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px', background: paymentRegistered ? '#16a34a' : '#2563eb' }}
              >
                {paymentRegistered ? <CheckCircle2 size={20} /> : <Banknote size={20} />}
                {paymentRegistered ? 'COBRO REGISTRADO' : 'FINALIZAR COBRO'}
              </button>

              {paymentRegistered ? (
                <section style={remissionDocumentStyle}>
                  <div style={{ ...remissionHeroStyle, background: 'linear-gradient(135deg, #f0fdf4, #f8fafc)', borderColor: '#bbf7d0' }}>
                    <div style={{ display: 'grid', gap: '14px', alignContent: 'space-between', minWidth: 0 }}>
                      <div>
                        <p className="section-kicker" style={{ margin: 0 }}>
                          Documento comercial
                        </p>
                        <h2 style={{ margin: '6px 0 0', fontSize: '32px', lineHeight: 1 }}>Recibo de cobro listo</h2>
                        <p style={{ margin: '8px 0 0', color: '#475569' }}>
                          Imprime el comprobante para poder cerrar formalmente la visita.
                        </p>
                      </div>
                      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '10px 12px', borderRadius: '999px', background: '#dcfce7', color: '#166534', fontWeight: 800 }}>
                          <CheckCircle2 size={18} />
                          Cobro registrado
                        </span>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '10px 12px', borderRadius: '999px', background: receiptPrinted ? '#dcfce7' : '#fef9c3', color: receiptPrinted ? '#166534' : '#854d0e', fontWeight: 800 }}>
                          <Printer size={18} />
                          {receiptPrinted ? 'Recibo impreso' : 'Pendiente imprimir'}
                        </span>
                      </div>
                    </div>

                    <div style={{ ...remissionFolioCardStyle, background: '#0f5132' }}>
                      <div>
                        <strong style={{ display: 'block', fontSize: '22px', letterSpacing: 0 }}>MATCA</strong>
                        <span style={{ color: '#bbf7d0', fontWeight: 800 }}>RECIBO DE COBRO</span>
                      </div>
                      <HeaderField label="Operacion" value={documentFolios.operationFolio} />
                      <HeaderField label="Folio" value={documentFolios.receiptFolio} />
                      <button type="button" onClick={requestPrintReceipt} disabled={rawBtPrinting} style={{ ...primaryButtonStyle, background: '#16a34a', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                        <Printer size={18} />
                        {rawBtAvailable ? (rawBtPrinting ? 'Abriendo ticket...' : 'Imprimir ticket') : 'Imprimir recibo'}
                      </button>
                    </div>
                  </div>

                  {!rawBtAvailable ? (
                    <PrintCenterDialog
                      open={receiptPrintCenterOpen}
                      rawBtAvailable={false}
                      canPrint={paymentRegistered}
                      statusMessage={paymentMessage ? { kind: paymentRegistered ? 'success' : 'warning', text: paymentMessage } : null}
                      documentLabel="Recibo de cobro"
                      onClose={() => setReceiptPrintCenterOpen(false)}
                      onAction={handleReceiptPrintCenterAction}
                    />
                  ) : null}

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
                    <div style={summaryGridStyle}>
                      <Summary icon={<Banknote size={18} />} label="Metodo de pago" value="Efectivo" />
                      <Summary icon={<ReceiptText size={18} />} label="Monto total" value={formatCurrency(saleTotal)} />
                      <Summary icon={<Wallet size={18} />} label="Monto recibido" value={formatCurrency(cashReceivedAmount)} />
                      <Summary icon={<ArrowRight size={18} />} label="Cambio entregado" value={formatCurrency(cashChange)} />
                    </div>
                  </section>

                  <section style={{ ...totalDueStyle, background: '#0f5132', borderRadius: '16px', padding: '18px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '14px', flexWrap: 'wrap' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontWeight: 800 }}>
                      <CheckCircle2 size={22} />
                      Total pagado
                    </span>
                    <strong style={{ fontSize: '34px', lineHeight: 1 }}>{formatCurrency(saleTotal)}</strong>
                  </section>

                  <section style={{ ...documentSectionStyle, textAlign: 'center', background: '#f8fafc' }}>
                    <strong style={{ fontSize: '18px' }}>Gracias por su compra.</strong>
                    <span style={{ color: '#64748b' }}>Conserve este comprobante para cualquier aclaracion.</span>
                  </section>

                  <div style={receiptPrinted ? successNoticeStyle : warningNoticeStyle}>
                    {receiptPrinted
                      ? 'Recibo de cobro impreso correctamente. Ya puedes cerrar la visita.'
                      : 'Pendiente imprimir recibo de cobro. No se puede cerrar la visita todavia.'}
                  </div>

                  <button
                    type="button"
                    onClick={requestClosePaidVisit}
                    disabled={saving || !receiptPrinted}
                    style={{ ...primaryButtonStyle, minHeight: '60px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px', background: receiptPrinted ? '#16a34a' : '#94a3b8' }}
                  >
                    Cerrar visita
                    <ArrowRight size={20} />
                  </button>
                </section>
              ) : null}
            </div>
          )}
        </section>
      )}

      {cancellationOpen && <div role="dialog" aria-modal="true" aria-label="Cancelar compra" style={modalOverlayStyle}><section style={closeVisitModalCardStyle}>
        <h2>La tienda canceló la compra</h2><p>{changeDrafts.length || hasChangeDraftContent(activeChange) ? 'Se cancelará la venta. Los cambios se conservan y requieren su remisión antes de finalizar.' : 'Se cancelará la venta y se cerrará la visita sin remisión vacía.'}</p>
        <p>Si ya hubo cobro o salida de inventario por venta, se requiere revisar la devolución antes de cancelar.</p>
        <label>Motivo de cancelación<input value={cancellationReason} onChange={event=>setCancellationReason(event.target.value)} maxLength={240} style={inputStyle} placeholder="La tendera canceló la compra"/></label>
        <div style={{display:'flex',flexWrap:'wrap',gap:10,marginTop:16}}><button type="button" disabled={saving} onClick={()=>setCancellationOpen(false)} style={secondaryButtonStyle}>Volver</button>
        <button type="button" disabled={saving || !cancellationReason.trim()} onClick={()=>void cancelCurrentSale()} style={primaryButtonStyle}>{saving ? 'Cancelando…' : changeDrafts.length || hasChangeDraftContent(activeChange) ? 'Cancelar compra y conservar cambios' : 'Cancelar y finalizar visita'}</button></div>
      </section></div>}
      {paymentConfirmationOpen ? (
        <div role="dialog" aria-modal="true" style={modalOverlayStyle}>
          <section style={{ ...closeVisitModalCardStyle, borderColor: '#fed7aa' }}>
            <div style={{ display: 'flex', gap: '14px', alignItems: 'flex-start' }}>
              <div style={paymentStartIconStyle}>
                <AlertTriangle size={32} />
              </div>
              <div>
                <p className="section-kicker">Confirmacion previa al cobro</p>
                <h2 style={{ margin: '4px 0 0', fontSize: '28px', lineHeight: 1.1 }}>Vas a iniciar cobro</h2>
                <p style={{ margin: '8px 0 0', color: '#475569' }}>
                  A partir de aqui la venta queda cerrada para cobrar al cliente.
                </p>
              </div>
            </div>

            <section style={closeVisitSummaryStyle}>
              <HeaderField label="Tienda" value={String(store?.name ?? 'Tienda sin nombre')} />
              <HeaderField label="Total a cobrar" value={formatCurrency(saleTotal)} />
              <HeaderField label="Remision" value={remissionPrinted && !remissionOutdated ? 'Impresa' : 'Pendiente'} />
            </section>

            <ul style={modalWarningListStyle}>
              {['La venta quedara bloqueada.', 'Los cambios permaneceran bloqueados.', 'La remision quedara definitiva.', 'Ya no podras modificar la mercancia entregada.'].map((item) => (
                <li
                  key={item}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'auto minmax(0, 1fr)',
                    gap: '10px',
                    alignItems: 'center',
                    padding: '10px 12px',
                    borderRadius: '10px',
                    background: '#fff7ed',
                    border: '1px solid #fed7aa',
                    color: '#9a3412',
                    fontWeight: 700,
                  }}
                >
                  <AlertTriangle size={18} />
                  <span>{item}</span>
                </li>
              ))}
            </ul>

            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.15fr)', gap: '10px' }}>
              <button type="button" onClick={() => setPaymentConfirmationOpen(false)} style={{ ...secondaryButtonStyle, minHeight: '54px' }}>
                Cancelar
              </button>
              <button type="button" onClick={() => void startPaymentFlow()} style={{ ...primaryButtonStyle, minHeight: '54px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                Iniciar cobro <ArrowRight size={18} />
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {visitCloseConfirmationOpen ? (
        <div role="dialog" aria-modal="true" style={modalOverlayStyle}>
          <section style={closeVisitModalCardStyle}>
            <div style={{ display: 'flex', gap: '14px', alignItems: 'flex-start' }}>
              <div style={closeVisitIconStyle}>
                <CheckCircle2 size={32} />
              </div>
              <div>
                <p className="section-kicker">Cierre de visita</p>
                <h2 style={{ margin: '4px 0 0', fontSize: '28px', lineHeight: 1.1 }}>Todo listo para cerrar</h2>
                <p style={{ margin: '8px 0 0', color: '#475569' }}>
                  La venta, remision y cobro quedaran guardados como definitivos.
                </p>
              </div>
            </div>

            <section style={closeVisitSummaryStyle}>
              <HeaderField label="Tienda" value={String(store?.name ?? 'Tienda sin nombre')} />
              <HeaderField label="Total cobrado" value={formatCurrency(saleTotal)} />
              <HeaderField label="Recibo" value={receiptPrinted ? 'Impreso' : 'Pendiente'} />
            </section>

            <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-start', padding: '12px', borderRadius: '10px', background: '#fff7ed', border: '1px solid #fed7aa', color: '#9a3412' }}>
              <ReceiptText size={22} style={{ flex: '0 0 auto', marginTop: '1px' }} />
              <p style={{ margin: 0, fontWeight: 700 }}>
                Al cerrar ya no podras modificar productos, remision ni cobro de esta visita.
              </p>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.2fr)', gap: '10px' }}>
              <button type="button" onClick={() => setVisitCloseConfirmationOpen(false)} style={{ ...secondaryButtonStyle, minHeight: '54px' }}>
                Cancelar
              </button>
              <button type="button" onClick={() => void closePaidVisit()} style={{ ...primaryButtonStyle, minHeight: '54px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px', background: '#16a34a' }}>
                Cerrar y continuar <ArrowRight size={18} />
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {(screenState === 'VISIT_DONE' || screenState === 'VISIT_REQUEUED' || screenState === 'VISIT_ALREADY_CLOSED') && (
        <section style={visitCompleteCardStyle}>
          <div style={visitCompleteHeroStyle}>
            <div style={{ display: 'flex', gap: '16px', alignItems: 'center', flexWrap: 'wrap' }}>
              <div style={visitCompleteIconStyle}>
                <CheckCircle2 size={36} />
              </div>
              <div style={{ minWidth: 0 }}>
                <p className="section-kicker">Visita cerrada</p>
                <h1 style={{ margin: '4px 0 0', fontSize: 'clamp(30px, 5vw, 44px)', lineHeight: 1.05 }}>
                  {completion?.title ?? 'VISITA YA FINALIZADA'}
                </h1>
                <p style={{ margin: '10px 0 0', color: '#475569', fontSize: '18px' }}>
                  {administrativeClosed ? 'Visita antigua regularizada por Administración o Supervisión. Sus registros se conservaron.'
                    : completion?.message ?? 'Esta visita ya terminó y se conserva en el historial.'}
                </p>
              </div>
            </div>
          </div>

          <div style={visitCompleteStatsStyle}>
            <VisitCompleteStat icon={<MapPin size={22} />} label="Tienda" value={completion?.storeName ?? String(store?.name ?? 'Tienda sin nombre')} />
            <VisitCompleteStat icon={<CheckCircle2 size={22} />} label="Resultado" value={completion?.result ?? 'Registrado'} />
            <VisitCompleteStat icon={<PackageCheck size={22} />} label="Productos vendidos" value={completion?.productsSold ?? 0} />
            <VisitCompleteStat icon={<ReceiptText size={22} />} label="Importe total" value={`$${(completion?.total ?? 0).toFixed(2)}`} />
            <VisitCompleteStat icon={<PackageCheck size={22} />} label="Productos cambiados" value={completion?.productsChanged ?? 0} />
            <VisitCompleteStat icon={<Clock3 size={22} />} label="Hora de cierre" value={completion?.finishedAt ? new Date(completion.finishedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '--:--'} />
          </div>
          {storeOwnershipAllowed && viewingPreviousWithActive && <div style={{padding:'0 22px 20px'}}><button type="button" style={primaryButtonStyle} onClick={()=>{
            const next=new URLSearchParams(searchParams);next.delete('viewVisit');setSearchParams(next);
          }}>Continuar visita actual</button></div>}
          {storeOwnershipAllowed && !viewingPreviousWithActive && !administrativeClosed && domainVisit?.state === 'FINALIZADA' && businessDateKey(domainVisit.startedAt ?? '') === businessDateKey() && <div style={{padding:'0 22px 20px'}}>
            <button type="button" style={primaryButtonStyle} disabled={saving} onClick={() => setNewVisitDialogOpen(true)}>Iniciar otra visita en esta tienda</button>
            <p>Se creará una visita nueva. La venta anterior no se reabre ni se modifica.</p>
          </div>}
          {isChangesOnlyReason(domainVisit?.noSaleReason) && <div style={{padding:'0 22px 22px'}}>
            <button type="button" onClick={() => void printChangesOnly()} style={secondaryButtonStyle}><Printer size={18} /> Imprimir comprobante de cambios</button>
            {paymentMessage && <p role="status">{paymentMessage}</p>}
          </div>}

          {completion?.nextStop ? (
            <section style={nextStopCardStyle}>
              <div style={{ display: 'grid', gap: '12px', minWidth: 0 }}>
                <div style={{ display: 'flex', gap: '12px', alignItems: 'center', minWidth: 0 }}>
                  <Route size={28} style={{ flex: '0 0 auto', color: '#86efac' }} />
                  <div style={{ minWidth: 0 }}>
                    <p style={{ margin: 0, color: '#cbd5e1', fontWeight: 800 }}>Siguiente tienda</p>
                    <strong style={{ display: 'block', fontSize: '22px', lineHeight: 1.15, overflowWrap: 'anywhere' }}>{String(completion.nextStop.stores?.name ?? 'Tienda pendiente')}</strong>
                    <span style={{ display: 'block', marginTop: '4px', color: '#94a3b8', fontWeight: 700 }}>
                      Primero abre la ruta para llegar. Cuando estes ahi, continua con la visita.
                    </span>
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 160px), 1fr))', gap: '10px' }}>
                  <HeaderField label="Direccion" value={completion.nextStopLocation?.address ?? 'Sin direccion'} />
                  <HeaderField label="Referencia" value={completion.nextStopLocation?.reference ?? 'Sin referencia'} />
                  <HeaderField
                    label="GPS"
                    value={
                      completion.nextStopLocation?.latitude && completion.nextStopLocation?.longitude
                        ? `${Number(completion.nextStopLocation.latitude).toFixed(5)}, ${Number(completion.nextStopLocation.longitude).toFixed(5)}`
                        : 'Sin GPS'
                    }
                  />
                </div>
              </div>
              <div style={{ display: 'grid', gap: '10px', minWidth: 0, alignSelf: 'end' }}>
                <button type="button" onClick={goToNextStop} style={{ ...primaryButtonStyle, background: '#16a34a', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                  <MapPin size={18} />
                  Ir a tienda
                </button>
                <button
                  type="button"
                  onClick={() => navigate(buildNextVisitUrl(completion.nextStop!.store_id, routeId, returnTo))}
                  style={{ ...secondaryButtonStyle, color: '#fff', borderColor: 'rgba(255,255,255,0.28)', background: 'rgba(255,255,255,0.08)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}
                >
                  Continuar visita <ArrowRight size={18} />
                </button>
              </div>
            </section>
          ) : (
            <div style={{ padding: '0 22px 22px' }}>
            <button type="button" onClick={() => navigate(resolveVisitReturnTarget(returnTo))} style={{ ...primaryButtonStyle, background: '#16a34a' }}>
              Continuar
            </button>
            </div>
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
    <section style={storeInfoCardStyle}>
      <div style={storeInfoHeroStyle}>
        <div style={{ minWidth: 0 }}>
          <p className="section-kicker" style={{ margin: 0 }}>
            Informacion de tienda
          </p>
          <h1 style={{ margin: '8px 0 6px', overflowWrap: 'anywhere' }}>{String(store?.name ?? 'Tienda sin nombre')}</h1>
          <p style={{ margin: 0, color: '#64748b', overflowWrap: 'anywhere' }}>
            {location?.address ?? String(store?.address ?? 'Sin direccion registrada')}
          </p>
        </div>
        <div style={storeIconStyle}>
          <Store size={30} />
        </div>
      </div>

      <div style={storeInfoGridStyle}>
        <Summary icon={<MapPin size={18} />} label="Direccion" value={location?.address ?? String(store?.address ?? 'Sin direccion registrada')} />
        <Summary icon={<ReceiptText size={18} />} label="Promedio de compra" value={`$${commercialInfo.averagePurchase.toFixed(2)}`} />
        <Summary
          icon={<Clock3 size={18} />}
          label="Ultima compra"
          value={commercialInfo.lastPurchaseAt ? new Date(commercialInfo.lastPurchaseAt).toLocaleDateString() : 'Sin historial'}
        />
        <Summary
          icon={<PackageCheck size={18} />}
          label="Productos habituales"
          value={commercialInfo.habitualProducts.length > 0 ? commercialInfo.habitualProducts.join(', ') : 'Sin historial'}
        />
        <Summary icon={<CheckCircle2 size={18} />} label="Observaciones" value={commercialInfo.permanentNotes ?? 'Sin observaciones'} />
      </div>
    </section>
  );
}

function Summary({ icon, label, value }: { icon?: ReactNode; label: string; value: string | number }) {
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: icon ? 'auto minmax(0, 1fr)' : 'minmax(0, 1fr)',
        gap: '10px',
        alignItems: 'start',
        padding: '13px',
        border: '1px solid #e2e8f0',
        borderRadius: '12px',
        background: '#f8fafc',
      }}
    >
      {icon && <span style={{ display: 'grid', placeItems: 'center', color: '#2563eb', marginTop: '2px' }}>{icon}</span>}
      <span style={{ minWidth: 0 }}>
        <span style={{ display: 'block', color: '#64748b', fontSize: '12px', fontWeight: 800, textTransform: 'uppercase' }}>{label}</span>
        <strong style={{ display: 'block', overflowWrap: 'anywhere' }}>{value}</strong>
      </span>
    </div>
  );
}

function VisitCompleteStat({ icon, label, value }: { icon: ReactNode; label: string; value: string | number }) {
  return (
    <div style={visitCompleteStatStyle}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#2563eb' }}>
        {icon}
        <span style={{ color: '#64748b', fontSize: '12px', fontWeight: 800, textTransform: 'uppercase' }}>{label}</span>
      </div>
      <strong style={{ fontSize: '22px', lineHeight: 1.15, overflowWrap: 'anywhere' }}>{value}</strong>
    </div>
  );
}

function PaymentMethodButton({
  method,
  selected,
  locked,
  onSelect,
}: {
  method: { id: SellerPaymentMethod; label: string; enabled: boolean; description?: string };
  selected: boolean;
  locked: boolean;
  onSelect: (methodId: SellerPaymentMethod) => void;
}) {
  const icon = getPaymentMethodIcon(method.id);
  const disabled = !method.enabled || locked;

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => method.enabled && onSelect(method.id)}
      style={{
        display: 'grid',
        gridTemplateColumns: 'auto minmax(0, 1fr)',
        gap: '10px',
        alignItems: 'center',
        minHeight: '76px',
        padding: '12px',
        border: `1px solid ${selected ? '#2563eb' : '#dbe3ee'}`,
        borderRadius: '14px',
        background: selected ? '#eff6ff' : '#fff',
        color: method.enabled ? '#0f172a' : '#64748b',
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: method.enabled ? 1 : 0.68,
        textAlign: 'left',
      }}
    >
      <span
        style={{
          width: '42px',
          height: '42px',
          borderRadius: '14px',
          display: 'grid',
          placeItems: 'center',
          background: selected ? '#2563eb' : '#f1f5f9',
          color: selected ? '#fff' : '#64748b',
        }}
      >
        {icon}
      </span>
      <span style={{ minWidth: 0 }}>
        <strong style={{ display: 'block' }}>{method.label}</strong>
        <small style={{ display: 'block', marginTop: '3px', color: '#64748b', fontWeight: 700 }}>
          {method.enabled ? (selected ? 'Seleccionado' : 'Disponible') : method.description ?? 'Disponible proximamente.'}
        </small>
      </span>
    </button>
  );
}

function getPaymentMethodIcon(methodId: SellerPaymentMethod) {
  if (methodId === 'EFECTIVO') return <Banknote size={22} />;
  if (methodId === 'TARJETA') return <CreditCard size={22} />;
  return <Wallet size={22} />;
}

function NextStopMiniMap({ location }: { location: ReturnType<typeof getPrimaryLocation> }) {
  const hasGps = Number.isFinite(Number(location?.latitude)) && Number.isFinite(Number(location?.longitude));

  return (
    <div style={nextStopMiniMapStyle}>
      {hasGps ? (
        <>
          <div
            style={{
              position: 'absolute',
              left: '50%',
              top: '48%',
              transform: 'translate(-50%, -100%)',
              display: 'grid',
              placeItems: 'center',
              width: '42px',
              height: '42px',
              borderRadius: '999px 999px 999px 10px',
              rotate: '-45deg',
              background: '#16a34a',
              border: '3px solid #fff',
              boxShadow: '0 14px 28px rgba(0,0,0,0.26)',
            }}
          >
            <Store size={19} color="#fff" style={{ rotate: '45deg' }} />
          </div>
          <span
            style={{
              position: 'absolute',
              left: '14px',
              right: '14px',
              bottom: '12px',
              display: 'flex',
              justifyContent: 'space-between',
              gap: '8px',
              color: '#e2e8f0',
              fontSize: '12px',
              fontWeight: 800,
            }}
          >
            <span>Ruta disponible</span>
            <span>{Number(location?.latitude).toFixed(4)}, {Number(location?.longitude).toFixed(4)}</span>
          </span>
        </>
      ) : (
        <div style={{ minHeight: '150px', display: 'grid', placeItems: 'center', textAlign: 'center', color: '#cbd5e1', padding: '14px' }}>
          <div>
            <MapPin size={28} />
            <strong style={{ display: 'block', marginTop: '8px', color: '#fff' }}>Sin GPS</strong>
            <span>Continua con la visita y revisa la direccion registrada.</span>
          </div>
        </div>
      )}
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
    <div style={{ overflowX: 'auto', minWidth: 0, maxWidth: '100%' }}>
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
  const steps: Array<{ key: CommercialStep; label: string; helper: string }> = [
    { key: 'CHANGES', label: 'Cambios', helper: 'Devoluciones' },
    { key: 'SALE', label: 'Venta', helper: 'Productos' },
    { key: 'REMISSION', label: 'Remision', helper: 'Ticket venta' },
    { key: 'WAIT_PAYMENT', label: 'Cobro', helper: 'Pago final' },
  ];

  return (
    <div className="visit-step-tabs" style={stepTabsStyle}>
      {steps.map((step, index) => {
        const selected = active === step.key;
        return (
          <button
            key={step.key}
            type="button"
            onClick={() => onSelect(step.key)}
            style={{
              border: `1px solid ${selected ? '#2563eb' : '#dbe3ee'}`,
              borderRadius: '14px',
              background: selected ? 'linear-gradient(135deg, #2563eb, #1d4ed8)' : '#fff',
              color: selected ? '#fff' : '#17202a',
              padding: '12px',
              cursor: 'pointer',
              display: 'grid',
              gridTemplateColumns: 'auto minmax(0, 1fr)',
              gap: '10px',
              alignItems: 'center',
              textAlign: 'left',
              boxShadow: selected ? '0 14px 30px rgba(37, 99, 235, 0.18)' : 'none',
            }}
          >
            <span
              style={{
                width: '34px',
                height: '34px',
                borderRadius: '12px',
                display: 'grid',
                placeItems: 'center',
                background: selected ? 'rgba(255,255,255,0.18)' : '#eff6ff',
                color: selected ? '#fff' : '#2563eb',
                fontWeight: 900,
              }}
            >
              {index + 1}
            </span>
            <span style={{ minWidth: 0 }}>
              <strong style={{ display: 'block' }}>{step.label}</strong>
              <small style={{ color: selected ? '#dbeafe' : '#64748b', fontWeight: 700 }}>{step.helper}</small>
            </span>
          </button>
        );
      })}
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
    <div style={{ display: 'grid', gap: '10px' }}>
      {items.map((item) => (
        <div
          key={item.productId}
          className="visit-quantity-item"
          style={{
            border: '1px solid #e2e8f0',
            borderRadius: '14px',
            padding: '12px',
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 1fr) auto',
            gap: '12px',
            alignItems: 'center',
            background: '#fff',
          }}
        >
          <div style={{ minWidth: 0 }}>
            <strong style={{ display: 'block', overflowWrap: 'anywhere' }}>{item.productName}</strong>
            {item.meta ? <p style={{ margin: '4px 0 0', color: '#64748b', fontSize: '13px', fontWeight: 700 }}>{item.meta}</p> : null}
          </div>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => onQuantityChange(item.productId, item.quantity - 1)}
              disabled={locked}
              aria-label={`Disminuir ${item.productName}`}
              style={{ ...secondaryButtonStyle, width: '44px', height: '44px', padding: 0, display: 'grid', placeItems: 'center' }}
            >
              <Minus size={18} />
            </button>
            <strong
              style={{
                minWidth: '54px',
                height: '44px',
                display: 'grid',
                placeItems: 'center',
                borderRadius: '12px',
                background: '#eff6ff',
                color: '#1d4ed8',
                fontSize: '20px',
              }}
            >
              {item.quantity}
            </strong>
            <button
              type="button"
              onClick={() => onQuantityChange(item.productId, item.quantity + 1)}
              disabled={locked}
              aria-label={`Aumentar ${item.productName}`}
              style={{ ...secondaryButtonStyle, width: '44px', height: '44px', padding: 0, display: 'grid', placeItems: 'center' }}
            >
              <Plus size={18} />
            </button>
            <button
              type="button"
              onClick={() => onQuantityChange(item.productId, 0)}
              disabled={locked}
              aria-label={`Eliminar ${item.productName}`}
              style={{
                width: '44px',
                height: '44px',
                padding: 0,
                border: '1px solid #fecaca',
                borderRadius: '12px',
                background: '#fef2f2',
                color: '#dc2626',
                display: 'grid',
                placeItems: 'center',
                cursor: locked ? 'not-allowed' : 'pointer',
              }}
            >
              <Trash2 size={18} />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

function buildVisitFlowSnapshotKey(input: { sellerId: string; storeId: string; routeId: string }) {
  if (!input.sellerId || !input.storeId) return '';
  return `matca:visit-flow:${input.sellerId}:${input.routeId || 'sin-ruta'}:${input.storeId}`;
}

function mapProductsToVisitInventory(products: Record<string, unknown>[], sellerId: string) {
  return products.flatMap((product) => {
    const quantity = Number(product.current_stock ?? 0);
    if (!Number.isFinite(quantity)) return [];

    return getProductIdentityAliases(product).map((productId) => ({
      productId,
      sellerId,
      quantity,
    }));
  });
}

function formatSaleDraftValidationMessage(
  message: string,
  items: SaleDraftItem[],
  inventory: Array<{ productId: string; quantity: number }>,
  products: Record<string, unknown>[],
) {
  if (!message.includes('Inventario insuficiente')) return message;

  const match = message.match(/para\s+(.+?)\.\s+Disponible:/);
  const productId = match?.[1] ?? '';
  const item = items.find((entry) => entry.productId === productId);
  const product = products.find((entry) => getProductIdentityAliases(entry).includes(productId));
  const productName = item?.productName ?? String(product?.name ?? '');
  if (!productName) return message;

  const available = Math.max(0, Number(inventory.find((entry) => entry.productId === productId)?.quantity ?? 0));
  const requested = item?.quantity ?? Number(message.match(/solicitado:\s*(\d+)/i)?.[1] ?? 0);
  return `Inventario insuficiente para ${productName}. Disponible: ${available}, solicitado: ${requested}.`;
}

function getProductIdentityAliases(product: Record<string, unknown>) {
  return [...new Set([product.id, product.local_id, product.remote_id].map((value) => String(value ?? '').trim()).filter(Boolean))];
}

async function readVisitFlowSnapshot(key: string, visitId: string): Promise<VisitFlowSnapshot | null> {
  if (!key || typeof window === 'undefined') return null;

  const recovered = await offlineDb.recoverySnapshots.get(key);
  const raw = window.sessionStorage.getItem(key) ?? window.localStorage.getItem(key) ?? recovered?.value;
  if (!raw) return null;

  try {
    const snapshot = JSON.parse(raw) as Partial<VisitFlowSnapshot>;
    if (snapshot.version !== 1) return null;
    if (snapshot.sellerId !== key.split(':')[2]) return null;
    if (!snapshot.saleId || !snapshot.visitId || snapshot.visitId !== visitId) return null;
    if (!Array.isArray(snapshot.saleDraftItems)) return null;
    return snapshot as VisitFlowSnapshot;
  } catch {
    return null;
  }
}

function writeVisitFlowSnapshot(key: string, snapshot: VisitFlowSnapshot) {
  if (!key || typeof window === 'undefined') return;

  const serialized = JSON.stringify(snapshot);
  window.sessionStorage.setItem(key, serialized);
  window.localStorage.setItem(key, serialized);
}

function createSaleRecordFromSnapshot(snapshot: VisitFlowSnapshot, visitId: string, operatorId: string | null) {
  const total = snapshot.saleDraftItems.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
  return {
    id: snapshot.saleId,
    local_id: snapshot.saleId,
    visit_id: visitId,
    store_id: snapshot.storeId,
    seller_id: snapshot.sellerId,
    seller_operator_id: operatorId ?? undefined,
    subtotal: total,
    discount_total: 0,
    total,
    status: snapshot.paymentRegistered ? 'cobrada' : 'capturada',
    seller_flow_changes_confirmed_at: snapshot.changesConfirmed ? snapshot.updatedAt : undefined,
    seller_flow_remission_printed_at: snapshot.remissionPrinted ? snapshot.updatedAt : undefined,
    seller_flow_remission_hash: snapshot.remissionHash || undefined,
    seller_flow_payment_started_at: snapshot.paymentStarted ? snapshot.updatedAt : undefined,
    seller_flow_payment_registered_at: snapshot.paymentRegistered ? snapshot.updatedAt : undefined,
    seller_flow_receipt_printed_at: snapshot.receiptPrinted ? snapshot.updatedAt : undefined,
    seller_flow_receipt_print_channel: snapshot.receiptPrintChannel || undefined,
    sync_status: 'pending' as const,
    created_offline_at: snapshot.updatedAt,
    updated_at: snapshot.updatedAt,
    updated_offline_at: snapshot.updatedAt,
  };
}

function findCurrentSale(sales: Record<string, unknown>[], visitId: string) {
  return sales
    .filter((sale) => String(sale.visit_id ?? '') === visitId && String(sale.status ?? '') !== 'cancelada')
    .sort((left, right) => {
      const pendingDelta = Number(isPendingLocalRecord(right)) - Number(isPendingLocalRecord(left));
      if (pendingDelta !== 0) return pendingDelta;
      return getRecordTime(right) - getRecordTime(left);
    })[0] ?? null;
}

function findCurrentPayment(payments: Record<string, unknown>[], visitId: string) {
  return payments
    .filter((payment) => {
      const status = String(payment.status ?? '').toLowerCase();
      return String(payment.visit_id ?? '') === visitId && status !== 'cancelado' && status !== 'anulado';
    })
    .sort((left, right) => getRecordTime(right) - getRecordTime(left))[0] ?? null;
}

function resolvePaymentMethod(value: unknown): SellerPaymentMethod {
  const method = String(value ?? '').toUpperCase();
  return sellerPaymentMethods.some((option) => option.id === method) ? method as SellerPaymentMethod : 'EFECTIVO';
}

function resolveReceiptPrintChannel(value: unknown): ReceiptPrintChannel | null {
  if (value === 'browser' || value === 'rawbt' || value === 'pdf-preview' || value === 'pdf-download') return value;
  return null;
}

function mergeRemoteWithPendingLocal(remoteRecords: Record<string, unknown>[], localRecords: Record<string, unknown>[]) {
  return mergeById(remoteRecords, localRecords.filter(isPendingLocalRecord));
}

function mergeRemoteSaleItemsWithPendingLocal(
  remoteItems: Record<string, unknown>[],
  localItems: Record<string, unknown>[],
  localSales: Record<string, unknown>[],
) {
  const pendingSaleIds = new Set(localSales.filter(isPendingLocalRecord).map(getRecordId).filter(Boolean));
  const pendingItems = localItems.filter((item) => isPendingLocalRecord(item) || pendingSaleIds.has(String(item.sale_id ?? '')));
  return mergeById(remoteItems, pendingItems);
}

function getRecordId(record: Record<string, unknown>) {
  return String(record.id ?? record.local_id ?? record.remote_id ?? '');
}

function getRecordAliases(record: Record<string, unknown>) {
  return [...new Set([record.id, record.local_id, record.remote_id].map((value) => String(value ?? '').trim()).filter(Boolean))];
}

function isPendingLocalRecord(record: Record<string, unknown>) {
  return String(record.sync_status ?? '').toLowerCase() === 'pending';
}

function getRecordTime(record: Record<string, unknown>) {
  const value = String(
    record.updated_offline_at
      ?? record.updated_at
      ?? record.paid_at
      ?? record.sold_at
      ?? record.created_offline_at
      ?? record.created_at
      ?? '',
  );
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : 0;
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
    (String(store.responsible ?? '').trim() || store.manager_name)
      ?? store.responsible_name
      ?? store.contact_name
      ?? store.owner_name
      ?? store.encargado
      ?? store.responsable
      ?? 'Sin encargado registrado',
  );
}

function formatVisitOutcome(outcome: VisitaTienda['finalOutcome'], reason?: string | null) {
  if (outcome === 'SIN_VENTA' && isChangesOnlyReason(reason)) return 'Solo cambios';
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
  if (input.paymentStarted) return 'WAIT_PAYMENT';
  if (input.remissionPrinted) return 'REMISSION';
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
  if (returnTo === '/ruta') return '/ruta';
  if (returnTo === '/recorridos-extra') return '/recorridos-extra';
  if (returnTo === '/tiendas') return '/tiendas';
  if (returnTo === '/mi-recorrido') return '/mi-recorrido';
  if (returnTo === '/prospectos') return '/prospectos';
  return '/operacion';
}

function buildNextVisitUrl(storeId: string, routeId: string, returnTo: string) {
  const query = new URLSearchParams({
    routeId,
    activation: 'MANUAL',
    guided: '1',
  });
  const safeReturnTo = resolveVisitReturnTarget(returnTo);
  if (safeReturnTo !== '/operacion') query.set('returnTo', safeReturnTo);
  return `/visit/${storeId}?${query.toString()}`;
}
