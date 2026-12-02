import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  CircleDollarSign,
  Cloud,
  CloudOff,
  PackageCheck,
  RefreshCw,
  Route,
  ShoppingCart,
  Store,
  User,
} from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { isLiquidationConfirmed, liquidationMessage } from '@/domain/routes/liquidationMessages';
import { LiquidationComparison } from '@/features/liquidations/LiquidationComparison';
import { HistoricalLiquidationReceipt } from '@/features/liquidations/HistoricalLiquidationReceipt';
import { RecoveredJourneyReceipt } from '@/features/liquidations/RecoveredJourneyReceipt';
import { closeDailyClosure } from '@/domain/routes/routeClosure';
import { offlineDb } from '@/lib/offline/db';
import { loadLiquidationDraft, saveLiquidationDraft, liquidationDraftKey, liquidationDraftSource } from '@/lib/offline/localLiquidationDraft';
import { processSyncQueue } from '@/lib/offline/syncProcessor';
import { refreshAccessibleSellerActivity } from '@/lib/offline/sharedCommercialData';
import { withLocalReadDeadline } from '@/lib/offline/localReadDeadline';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { liquidationCashDifference, type LiquidationMoney } from '@/domain/routes/liquidationMoney';
import { isTechnicalLiquidationBlock, liquidationIssueLabel } from '@/domain/routes/liquidationIssues';
import {
  formatMinutes,
  formatMoney,
  formatReceptionDate,
  formatReceptionTime,
  getRouteReceptionDetail,
  ProductQuantitySummary,
  ReceptionIssue,
  RouteReceptionDetail,
} from '@/pages/routeReceptionData';

type WizardStep = 1 | 2 | 3 | 4;
type ReceptionSignalStatus = 'green' | 'yellow' | 'red';

const steps: Array<{ id: WizardStep; title: string; subtitle: string }> = [
  { id: 1, title: 'Recepción', subtitle: 'Resumen de la ruta' },
  { id: 2, title: 'Dinero', subtitle: 'Captura de efectivo' },
  { id: 3, title: 'Inventario', subtitle: 'Conteo de productos' },
  { id: 4, title: 'Cierre', subtitle: 'Cerrar liquidacion' },
];

const cardStyle = {
  background: '#ffffff',
  border: '1px solid #e5e7eb',
  borderRadius: '8px',
  padding: '16px',
  boxShadow: '0 1px 2px rgb(15 23 42 / 4%)',
} satisfies React.CSSProperties;

const metricStyle = {
  background: '#f8fafc',
  border: '1px solid #e2e8f0',
  borderRadius: '8px',
  padding: '12px',
} satisfies React.CSSProperties;

export function RouteReceptionDetailPage() {
  const { routeClosureId } = useParams();
  const navigate = useNavigate();
  const { roles, user, profile, currentOperator } = useAuth();
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [detail, setDetail] = useState<RouteReceptionDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [step, setStep] = useState<WizardStep>(1);
  const [cashReceived, setCashReceived] = useState('');
  const [supervisorNotes, setSupervisorNotes] = useState('');
  const [receivedInventory, setReceivedInventory] = useState<Record<string, string>>({});
  const [isRegistering, setIsRegistering] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);
  const [registrationError, setRegistrationError] = useState<string | null>(null);
  const registrationLock = useRef(false);
  const [closeSyncStatus, setCloseSyncStatus] = useState<'pending' | 'synced' | 'error'>('pending');
  const [closeSyncError, setCloseSyncError] = useState('');
  const [draftReady, setDraftReady] = useState(false);
  const [draftError, setDraftError] = useState('');
  const [draftChanged, setDraftChanged] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState('');
  const refreshAction = useRef<(() => void) | null>(null);
  const currentDetail = useRef(detail);
  currentDetail.current = detail;
  const draftSession = useRef<{key: string; revision: number; chain: Promise<unknown>} | null>(null);

  useEffect(() => {
    if (!showSuccess || !routeClosureId) return;
    let active = true;
    const check = async () => {
      try {
        const [rows, receipts] = await Promise.all([offlineDb.routeClosures.toArray(), offlineDb.routeReceptions.toArray()]);
        const row = rows.find(closure => [closure.id, closure.local_id, closure.remote_id].some(id => id === routeClosureId));
        if (!active) return;
        if (!row) { setCloseSyncStatus('error'); setCloseSyncError('MISSING_SERVER_RECORD'); return; }
        setCloseSyncStatus(isLiquidationConfirmed(row, receipts) ? 'synced' : row.sync_status === 'error' ? 'error' : 'pending');
        setCloseSyncError(String(row.sync_error ?? ''));
      } catch (error) {
        console.warn('[RouteReceptionDetail] could not read acknowledgement', error);
      }
    };
    void check();
    window.addEventListener('offline-sync-finished', check);
    window.addEventListener('offline-data-refreshed', check);
    return () => {
      active = false;
      window.removeEventListener('offline-sync-finished', check);
      window.removeEventListener('offline-data-refreshed', check);
    };
  }, [showSuccess, routeClosureId]);

  useEffect(() => {
    let mounted = true;

    async function loadDetail() {
      setLoading(true);
      setDraftReady(false);
      setDraftError('');
      draftSession.current = null;
      const identity = getSyncIdentity();
      try {
        let loaded = routeClosureId ? await withLocalReadDeadline(getRouteReceptionDetail(routeClosureId, true)) : null;
        assertSyncIdentity(identity);
        if (!loaded && routeClosureId && navigator.onLine) {
          await withLocalReadDeadline(refreshAccessibleSellerActivity(), 30000);
          assertSyncIdentity(identity);
          loaded = await withLocalReadDeadline(getRouteReceptionDetail(routeClosureId, false, true));
        }
        if (loaded && currentOperator?.id && loaded.operatorId !== currentOperator.id) throw new Error('Esta liquidación corresponde a otro operador. Selecciona su operador antes de abrirla.');
        if (!mounted) return;
        if (loaded?.recoveredJourney) {
          setDetail(loaded);setShowSuccess(false);setDraftReady(true);return;
        }
        const draft = loaded && routeClosureId && user?.id && !loaded.isClosed && !loaded.historicalReconciliation && !loaded.recoveredJourney
          ? await loadLiquidationDraft(user.id, loaded.operatorId, routeClosureId) : undefined;
        if (!mounted) return;
        setDetail(loaded);
        setShowSuccess(Boolean(loaded?.isClosed));
        setCloseSyncStatus(loaded?.syncStatus === 'error' ? 'error' : 'pending');
        if (loaded && routeClosureId && user?.id) {
          const source = liquidationDraftSource(loaded.money.expectedCash, loaded.inventory);
          draftSession.current = {key: liquidationDraftKey(user.id, loaded.operatorId, routeClosureId), revision: draft?.revision ?? 0, chain: Promise.resolve()};
          setCashReceived(draft?.cash ?? String(loaded.sales.receivedCash));
          setReceivedInventory({...Object.fromEntries(loaded.inventory.map(item => [item.productId, String(item.receivedQuantity ?? item.quantity)])), ...draft?.counts});
          setSupervisorNotes(draft?.notes ?? loaded.observations ?? '');
          setStep(draft && draft.source === source ? draft.step : loaded.isClosed ? 4 : 1);
          setDraftChanged(Boolean(draft && draft.source !== source));
          setDraftError('');
          setDraftReady(true);
        }
      } catch (error) {
        if (mounted) setDraftError(error instanceof Error ? error.message : 'No fue posible recuperar la captura.');
      } finally {
        if (mounted) setLoading(false);
      }
    }

    void loadDetail();
    return () => {
      mounted = false;
    };
  }, [routeClosureId, user?.id, currentOperator?.id, loadAttempt]);

  useEffect(() => {
    if (!draftReady || !routeClosureId || !user?.id) return;
    let mounted = true;
    let running: Promise<void> | null = null;
    const identity = getSyncIdentity();
    const refresh = async (localOnly = false) => {
      if (running || registrationLock.current || !mounted) return;
      setRefreshing(true);
      running = (async () => {
        try {
          if (!localOnly) {
            if (!navigator.onLine) throw new Error('Sin conexion. Conservamos tu captura; vuelve a actualizar cuando tengas internet.');
            await withLocalReadDeadline(refreshAccessibleSellerActivity(), 30000);
          }
          assertSyncIdentity(identity);
          const updated = await withLocalReadDeadline(getRouteReceptionDetail(routeClosureId, true, !localOnly));
          assertSyncIdentity(identity);
          if (!mounted || registrationLock.current) return;
          if (!updated) throw new Error('La liquidacion ya no esta disponible para esta cuenta.');
          const previous = currentDetail.current;
          if (previous && previous.operatorId !== updated.operatorId) throw new Error('Cambio el operador de la liquidacion. Vuelve a abrirla.');
          if(updated.recoveredJourney){setDetail(updated);setShowSuccess(false);setRefreshError('');return;}
          // A local cache notification is not a new server verification. Keep
          // the last blocking references until the explicit refresh replaces them.
          if (localOnly && previous && !updated.isClosed && previous.startedAt===updated.startedAt && previous.finishedAt===updated.finishedAt
            && liquidationDraftSource(previous.money.expectedCash,previous.inventory)===liquidationDraftSource(updated.money.expectedCash,updated.inventory)) {
            for (const issue of previous.blockingIssues.filter(item=>item.relatedLiquidations?.length)) {
              if (!updated.blockingIssues.some(item=>item.code===issue.code&&item.message===issue.message)) {
                updated.blockingIssues.push(issue);updated.issues.push(issue);
              }
            }
          }
          if (previous && liquidationDraftSource(previous.money.expectedCash, previous.inventory)
            !== liquidationDraftSource(updated.money.expectedCash, updated.inventory)) setDraftChanged(true);
          setDetail(updated);
          if (updated.isClosed) {
            setShowSuccess(true);
            // Confirmation is read from the linked receipt and server acknowledgement.
            setCashReceived(String(updated.sales.receivedCash));
            setReceivedInventory(Object.fromEntries(updated.inventory.map(item => [item.productId, String(item.receivedQuantity ?? item.quantity)])));
          }
          setRefreshError('');
        } catch (error) {
          if (mounted) setRefreshError(error instanceof Error ? error.message : 'No se pudo descargar la jornada completa. Tu captura se conserva.');
        } finally {
          if (mounted) setRefreshing(false);
        }
      })();
      try { await running; } finally { running = null; }
    };
    const fromServer = () => { void refresh(); };
    const fromCache = () => { void refresh(true); };
    refreshAction.current = fromServer;
    window.addEventListener('online', fromServer);
    window.addEventListener('offline-data-refreshed', fromCache);
    window.addEventListener('offline-sync-finished', fromCache);
    if (navigator.onLine) fromServer();
    return () => {
      mounted = false;
      refreshAction.current = null;
      window.removeEventListener('online', fromServer);
      window.removeEventListener('offline-data-refreshed', fromCache);
      window.removeEventListener('offline-sync-finished', fromCache);
    };
  }, [draftReady, routeClosureId, user?.id, currentOperator?.id]);

  useEffect(() => {
    if (!draftReady || !detail || detail.isClosed || detail.historicalReconciliation || showSuccess || draftChanged || !routeClosureId || !user?.id) return;
    void persistDraftBeforeClose().catch(error => setDraftError(error instanceof Error ? error.message : 'No se pudo guardar la captura.'));
  }, [draftReady, detail, step, cashReceived, supervisorNotes, receivedInventory, showSuccess, draftChanged, routeClosureId, user?.id]);

  function persistDraftBeforeClose() {
    const session = draftSession.current;
    if (!session || !detail || detail.recoveredJourney || !user?.id || !routeClosureId) return Promise.reject(new Error('La captura aun no esta lista o es de solo consulta.'));
    const draft = {userId:user.id, operatorId:detail.operatorId, closureId:routeClosureId,
      source:liquidationDraftSource(detail.money.expectedCash, detail.inventory),
      cash:cashReceived, counts:receivedInventory, notes:supervisorNotes, step};
    session.chain = session.chain.catch(() => undefined).then(async () => {
      const saved = await saveLiquidationDraft(draft, session.revision);
      session.revision = saved.revision;
      if (draftSession.current === session) setDraftError('');
    });
    return session.chain;
  }

  function retrySavedClosure() {
    setCloseSyncError('');
    void processSyncQueue({retryErrors:true}).catch(error => setCloseSyncError(error instanceof Error ? error.message : 'No se pudo iniciar la sincronizacion.'));
  }

  const cashExpected = detail?.money.expectedCash ?? 0;
  const cashReceivedNumber = cashReceived.trim() === '' ? Number.NaN : Number(cashReceived);
  const cashDifference = useMemo(() => {
    try { return liquidationCashDifference(cashExpected, cashReceivedNumber); }
    catch { return Number.NaN; }
  }, [cashExpected, cashReceivedNumber]);
  const inventoryRows = useMemo(
    () =>
      (detail?.inventory ?? []).map((item) => {
        const raw = receivedInventory[item.productId];
        const received = raw == null || raw.trim() === '' ? Number.NaN : Number(raw);
        const difference = received - item.quantity;
        const unitPrice = item.unitPrice ?? null;
        return {
          ...item,
          received,
          difference,
          value: unitPrice === null ? null : Math.abs(difference) * unitPrice,
        };
      }),
    [detail?.inventory, receivedInventory],
  );
  const rowsWithDifference = inventoryRows.filter((item) => item.difference !== 0);
  const inventoryDifferenceValue = detail?.inventoryDifferenceValueSnapshot ?? inventoryRows.reduce((total, item) => total + (item.value ?? 0), 0);
  const hasDifferences = cashDifference !== 0 || rowsWithDifference.length > 0;
  const hasBlockingOperationalIssues = (detail?.blockingIssues.length ?? 0) > 0;
  const hasClosureDifferences = hasDifferences || hasBlockingOperationalIssues;
  const receptionStatus = getReceptionStatus(detail, hasDifferences);

  if (loading) {
    return (
      <div className="page">
        <p className="section-kicker">LIQUIDACION</p>
        <h2>Cargando detalle...</h2>
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="page">
        <p className="section-kicker">LIQUIDACION</p>
        <button type="button" onClick={() => navigate('/liquidaciones')} style={styles.backButton}>
          <ArrowLeft size={18} />
          Volver
        </button>
        <section style={cardStyle}>
          <h2 style={{ marginTop: 0 }}>{draftError ? 'No se pudo abrir la liquidación' : 'Cierre no encontrado'}</h2>
          <div role={draftError ? 'alert' : undefined} style={{ color: '#64748b', marginBottom: 0 }}>{draftError ? <LiquidationError message={draftError} /> : 'No encontramos esta jornada en este equipo. Vuelve a intentar para buscarla.'}</div>
          <button type="button" style={styles.secondaryButton} onClick={() => setLoadAttempt(value => value + 1)}>Volver a intentar</button>
        </section>
      </div>
    );
  }

  function goNext() {
    setStep((current) => Math.min(current + 1, 4) as WizardStep);
  }

  function goPrevious() {
    if (registrationLock.current || showSuccess) return;
    setStep((current) => Math.max(current - 1, 1) as WizardStep);
  }

  function markInventoryAsCorrect() {
    if (!detail) return;
    setReceivedInventory(Object.fromEntries(detail.inventory.map((item) => [item.productId, String(item.quantity)])));
  }

  async function registerReceptionVisualFlow() {
    if (currentDetail.current?.historicalReconciliation || currentDetail.current?.recoveredJourney) return;
    if (!routeClosureId || registrationLock.current || isRegistering || showSuccess) return;
    if (currentOperator?.id && detail?.operatorId !== currentOperator.id) {
      setRegistrationError('Cambió el operador. Vuelve a abrir la liquidación antes de confirmar.');
      return;
    }
    if (refreshing || refreshError) {
      setRegistrationError(refreshing ? 'Espera la verificacion de la jornada antes de cerrar.' : 'Actualiza la liquidacion antes de cerrar. Tu captura se conserva.');
      return;
    }

    setRegistrationError(null);
    if (!draftReady || draftChanged) {
      setRegistrationError('Revisa los datos actualizados de la captura antes de cerrar.');
      return;
    }
    const technicalIssues = detail?.blockingIssues.filter(isTechnicalLiquidationBlock) ?? [];
    if (!Number.isFinite(cashReceivedNumber) || cashReceivedNumber < 0
      || inventoryRows.some(item => !Number.isSafeInteger(item.received) || item.received < 0)) {
      setRegistrationError('Captura el efectivo y todas las cantidades. Escribe 0 cuando no se recibe nada; no dejes campos vacios.');
      return;
    }
    if (technicalIssues.length) {
      setRegistrationError(`Datos por revisar: ${technicalIssues.map(issue => issue.message).join(' ')} Sincroniza antes de cerrar; una observacion no resuelve este bloqueo.`);
      return;
    }

    const issueSummary = detail?.blockingIssues.map((issue) => issue.message).join(' ') ?? '';
    if (hasClosureDifferences && !supervisorNotes.trim()) {
      setRegistrationError(
        issueSummary
          ? `Antes de cerrar con diferencias, registra una observacion. Diferencias detectadas: ${issueSummary}`
          : 'Antes de cerrar con diferencias, registra una observacion.',
      );
      setStep(4);
      return;
    }

    registrationLock.current = true;
    setIsRegistering(true);

    try {
      await persistDraftBeforeClose();
      const payload = {
        route_closure_id: routeClosureId,
        supervisor_id: user?.id ?? '',
        supervisor_roles: roles,
        cash_expected: cashExpected,
        cash_received: cashReceivedNumber,
        notes: supervisorNotes,
        items: inventoryRows.map((item) => ({
          product_id: item.productId,
          expected_quantity: item.quantity,
          received_quantity: item.received,
        })),
      };

      await closeDailyClosure({
        closureId: routeClosureId,
        supervisorId: user?.id ?? '',
        supervisorName: profile?.full_name || profile?.display_name || user?.email || 'Supervisor',
        receivedCash: cashReceivedNumber,
        justification: hasClosureDifferences
          ? {
              reason: 'Diferencias registradas en liquidacion',
              observations: supervisorNotes.trim(),
            }
          : undefined,
      }, payload);

      setShowSuccess(true);
    } catch (error) {
      setRegistrationError(error instanceof Error ? error.message : 'No fue posible cerrar la liquidacion.');
    } finally {
      registrationLock.current = false;
      setIsRegistering(false);
    }
  }

  if (detail.recoveredJourney) return <RecoveredJourneyReceipt recovery={detail.recoveredJourney}/>;
  if (detail.historicalReconciliation) return <HistoricalLiquidationReceipt receipt={detail.historicalReconciliation}
    routeName={detail.routeName} finishedAt={detail.finishedAt ?? detail.historicalReconciliation.recordedAt}
    sellerName={detail.sellerName} totalSold={detail.sales.totalSold} totalCollected={detail.sales.totalCollected}/>;

  return (
    <div className="page route-reception-detail" style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}>
      <p className="section-kicker">LIQUIDACION</p>
      {draftError && <section role="alert" style={cardStyle}><strong>Captura no guardada</strong><LiquidationError message={draftError} /></section>}
      {draftChanged && <section role="alert" style={cardStyle}><strong>Los datos esperados cambiaron</strong><p>Tu captura se conservo. Revisa el efectivo y todos los productos contra el nuevo desglose.</p><button type="button" style={styles.secondaryButton} onClick={() => {setStep(2); setDraftChanged(false);}}>Revisar captura</button></section>}
      {(showSuccess || detail.isClosed) && closeSyncStatus !== 'synced' && <section role="status" style={cardStyle}><strong>{closeSyncStatus === 'error' ? 'Falta revisar la confirmación' : 'Confirmación del servidor pendiente'}</strong><p>El cierre está guardado. Falta confirmar el dinero y la devolución al almacén. Puedes reintentar con el mismo comprobante.</p>{closeSyncError && <LiquidationError message={closeSyncError} />}<button type="button" style={styles.secondaryButton} onClick={retrySavedClosure}><RefreshCw size={18} />Reintentar sincronizacion</button></section>}
      <div style={styles.pageHeader}>
        <button type="button" onClick={() => navigate('/liquidaciones')} style={styles.backButton}>
          <ArrowLeft size={18} />
          Volver
        </button>
        <div>
          <h2 style={{ margin: 0 }}>Liquidacion de ruta</h2>
          <p style={{ margin: '4px 0 0', color: '#64748b' }}>{detail.routeCode} / Recepcion y cierre</p>
        </div>
        <button type="button" onClick={() => refreshAction.current?.()} disabled={refreshing || isRegistering || !draftReady} style={styles.secondaryButton}>
          <RefreshCw size={18} />{refreshing ? 'Verificando jornada...' : 'Actualizar liquidacion'}
        </button>
      </div>
      {refreshError && <section role="alert" style={cardStyle}><strong>No se pudo actualizar este equipo</strong><LiquidationError message={refreshError} /><p>El efectivo, el conteo y las observaciones siguen guardados.</p></section>}

      <section style={styles.compactHeaderCard}>
        <div style={styles.headerGrid}>
          <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
            <Route size={24} color="#19304f" />
            <div>
              <h2 style={{ margin: 0, color: '#07111f' }}>{detail.routeCode}</h2>
              <p style={{ margin: '4px 0 0', color: '#475569' }}>{detail.routeName}</p>
              <p style={{ margin: '6px 0 0', color: '#334155', display: 'inline-flex', gap: '8px', alignItems: 'center' }}>
                <User size={17} />
                {detail.sellerName}
              </p>
            </div>
          </div>
          {showSuccess ? <StatusBadge status={closeSyncStatus} label={closeSyncStatus === 'synced' ? 'Confirmada en servidor' : closeSyncStatus === 'error' ? 'Error al sincronizar' : 'Pendiente de confirmar'} /> : detail.isClosed || step !== 1 ? <StatusBadge status={detail.syncStatus} label={detail.isClosed && detail.syncStatus === 'error' ? 'Pendiente de sincronizar' : detail.syncLabel} /> : <ReceptionSignal status={receptionStatus} />}
        </div>

        <div style={styles.infoGrid}>
          <InfoItem label="Fecha" value={formatReceptionDate(detail.date)} />
          <InfoItem label="Hora inicio" value={formatReceptionTime(detail.startedAt)} />
          <InfoItem label="Hora fin" value={formatReceptionTime(detail.finishedAt)} />
          <InfoItem label="Tiempo trabajado" value={formatMinutes(detail.workedMinutes)} />
          <InfoItem label="Estado" value={detail.status} />
          <InfoItem label="Prioridad" value={detail.priority} />
        </div>
      </section>

      {showSuccess || detail.isClosed ? (
        <ClosedReceptionSummary
          detail={{...detail, syncStatus:closeSyncStatus, syncLabel:closeSyncStatus === 'synced' ? 'Confirmada en servidor' : 'Confirmacion pendiente'}}
          cashExpected={cashExpected}
          cashReceived={cashReceivedNumber}
          cashDifference={cashDifference}
          inventoryRows={inventoryRows}
          rowsWithDifference={rowsWithDifference}
          inventoryDifferenceValue={inventoryDifferenceValue}
        />
      ) : (
        <>
          <StepTimeline currentStep={step} />

          <div key={step} className="route-reception-step-panel" style={{ minWidth: 0, gridTemplateColumns: 'minmax(0, 1fr)' }}>
            {step === 1 && (
              <StepOne detail={detail} cashDifference={cashDifference} receptionStatus={receptionStatus} onNext={goNext} />
            )}

            {step === 2 && (
              <StepTwo
                money={detail.money}
                expected={cashExpected}
                received={cashReceived}
                difference={cashDifference}
                notes={supervisorNotes}
                onReceivedChange={setCashReceived}
                onNotesChange={setSupervisorNotes}
                onPrevious={goPrevious}
                onNext={goNext}
              />
            )}

            {step === 3 && (
              <StepThree
                rows={inventoryRows}
                onReceivedChange={(productId, value) => setReceivedInventory((current) => ({ ...current, [productId]: value }))}
                onMarkCorrect={markInventoryAsCorrect}
                onPrevious={goPrevious}
                onNext={goNext}
              />
            )}

            {step === 4 && (
              <StepFour
                detail={detail}
                cashExpected={cashExpected}
                cashReceived={cashReceivedNumber}
                cashDifference={cashDifference}
                inventoryRows={inventoryRows}
                inventoryDifferenceValue={inventoryDifferenceValue}
                rowsWithDifference={rowsWithDifference}
                notes={supervisorNotes}
                hasDifferences={hasDifferences}
                onNotesChange={setSupervisorNotes}
                hasClosureDifferences={hasClosureDifferences}
                isRegistering={isRegistering}
                refreshing={refreshing || Boolean(refreshError)}
                showSuccess={showSuccess}
                closeSyncStatus={closeSyncStatus}
                closeSyncError={closeSyncError}
                onDone={() => navigate('/liquidaciones')}
                registrationError={registrationError}
                onPrevious={goPrevious}
                onFinish={registerReceptionVisualFlow}
              />
            )}
          </div>
        </>
      )}
    </div>
  );
}

function ClosedReceptionSummary({
  detail,
  cashExpected,
  cashReceived,
  cashDifference,
  inventoryRows,
  rowsWithDifference,
  inventoryDifferenceValue,
}: {
  detail: RouteReceptionDetail;
  cashExpected: number;
  cashReceived: number;
  cashDifference: number;
  inventoryRows: Array<ProductQuantitySummary & { received: number; difference: number; value: number | null }>;
  rowsWithDifference: Array<ProductQuantitySummary & { received: number; difference: number; value: number | null }>;
  inventoryDifferenceValue: number;
}) {
  const hasRealDifferences = cashDifference !== 0 || rowsWithDifference.length > 0 || detail.blockingIssues.length > 0;
  const confirmedWithDifferences = detail.syncStatus === 'synced' && hasRealDifferences;

  return (
    <div style={styles.closedLayout}>
      <section style={{ ...styles.closedHero, ...(confirmedWithDifferences ? { background: '#fffbeb', borderColor: '#f59e0b' } : {}) }}>
        <div style={styles.closedHeroContent}>
          <span style={{ ...styles.closedIcon, ...(confirmedWithDifferences ? { background: '#d97706' } : {}) }}>
            <CheckCircle2 size={26} />
          </span>
          <div>
              <p style={{ ...styles.closedKicker, ...(confirmedWithDifferences ? { color: '#a16207' } : {}) }}>{detail.syncStatus === 'synced' ? confirmedWithDifferences ? 'LIQUIDACION CON DIFERENCIAS' : 'LIQUIDACION CONFIRMADA' : 'CONFIRMACION PENDIENTE'}</p>
            <h2 style={{ ...styles.closedTitle, ...(confirmedWithDifferences ? { color: '#92400e' } : {}) }}>{detail.syncStatus === 'synced' ? hasRealDifferences ? 'Liquidada con diferencias' : 'Liquidada' : 'Cierre guardado en este equipo'}</h2>
            <p style={styles.closedSubtitle}>
              {detail.syncStatus === 'synced' ? 'El servidor confirmó el comprobante y la devolución de los productos recibidos. Las diferencias siguen en este resumen.' : 'Falta la confirmación del servidor. El dinero, el conteo y las observaciones siguen guardados.'}
            </p>
          </div>
        </div>
        <div style={styles.closedStamp}>
          <span>Cierre</span>
          <strong>{formatReceptionTime(detail.closedAt ?? detail.receivedAt ?? detail.finishedAt)}</strong>
          <small>{formatReceptionDate(detail.closedAt ?? detail.receivedAt ?? detail.finishedAt)}</small>
        </div>
      </section>

      <section style={styles.summaryStrip}>
        <Metric label="Tiendas visitadas" value={`${detail.visits.visited}/${detail.visits.assigned}`} />
        <Metric label="Ventas" value={detail.sales.count} />
        <Metric label="Piezas vendidas" value={detail.sales.piecesSold} />
        <Metric label="Cobrado" value={formatMoney(detail.sales.totalCollected)} />
        <Metric label="Diferencia" value={formatSignedMoney(cashDifference)} />
      </section>

      {hasRealDifferences ? (
        <IssueList blockingIssues={detail.blockingIssues} warnings={[]} />
      ) : (
        <section style={styles.cleanNotice}>
          <CheckCircle2 size={22} />
          <div>
            <strong>Sin diferencias operativas</strong>
            <p>{detail.syncStatus === 'synced' ? 'La liquidacion fue confirmada sin diferencias operativas.' : 'El cierre sigue guardado. Falta verificar todos los datos en el servidor antes de confirmar la liquidacion.'}</p>
          </div>
        </section>
      )}

      {detail.warnings.length > 0 ? <IssueList blockingIssues={[]} warnings={detail.warnings} /> : null}

      <section style={cardStyle} aria-label="Pendientes de esta jornada">
        <SectionTitle icon={<PackageCheck size={20} />} title="Lo que falta de esta jornada" />
        <div style={styles.metricsGrid}>
          <Metric label="Efectivo por entregar" value={formatMoney(Math.max(0, cashExpected - cashReceived))} />
          <Metric label="Piezas por aclarar" value={inventoryRows.reduce((sum, row) => sum + Math.max(0, row.quantity - row.received), 0)} />
          <Metric label={detail.syncStatus === 'synced' ? 'Valor pendiente de esta jornada' : 'Valor por confirmar o aclarar'} value={inventoryRows.some(row => row.unitPrice == null && (detail.syncStatus === 'synced' ? row.quantity > row.received : row.quantity > 0)) ? 'Precio por revisar' : formatMoney(inventoryRows.reduce((sum, row) => sum + (detail.syncStatus === 'synced' ? Math.max(0, row.quantity - row.received) : row.quantity) * (row.unitPrice ?? 0), 0))} />
        </div>
        <p>{detail.syncStatus === 'synced' ? 'Solo se devolvieron al almacén las piezas recibidas. Los faltantes siguen por aclarar.' : 'La devolución al almacén aún no está confirmada.'} Este resumen conserva las ventas y cobros originales. No incluye cargas posteriores.</p>
      </section>

      <section style={styles.twoColumnGrid}>
        <div style={cardStyle}>
          <SectionTitle icon={<CircleDollarSign size={20} />} title="Dinero" />
          <div style={styles.metricsGrid}>
            <Metric label="Esperado" value={formatMoney(cashExpected)} />
            <Metric label="Recibido" value={formatMoney(cashReceived)} />
            <Metric label="Diferencia" value={formatSignedMoney(cashDifference)} />
          </div>
        </div>

        <div style={cardStyle}>
          <SectionTitle icon={<PackageCheck size={20} />} title="Inventario" />
          <div style={styles.metricsGrid}>
            <Metric label="Productos revisados" value={inventoryRows.length} />
            <Metric label="Con diferencia" value={rowsWithDifference.length} />
            <Metric label="Monto aprox." value={formatMoney(inventoryDifferenceValue)} />
          </div>
        </div>
      </section>

      {rowsWithDifference.length > 0 ? (
        <section style={cardStyle}>
          <SectionTitle icon={<AlertTriangle size={20} />} title="Productos con diferencia" />
          <div style={styles.closedRows}>
            {rowsWithDifference.map((row) => (
              <div key={row.productId} style={styles.closedRow}>
                <span>{row.productName}</span>
                <strong style={{ color: getInventoryColor(row.difference) }}>{formatSignedNumber(row.difference)}</strong>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section style={cardStyle}>
        <SectionTitle icon={<ShoppingCart size={20} />} title="Observaciones" />
        <p style={{ ...styles.readOnlyBox, marginTop: '12px', whiteSpace: 'pre-wrap' }}>
          {detail.observations || 'Jornada cerrada sin observaciones adicionales.'}
        </p>
      </section>
    </div>
  );
}

function StepTimeline({ currentStep }: { currentStep: WizardStep }) {
  return (
    <section style={cardStyle}>
      <div style={styles.timeline}>
        {steps.map((item) => {
          const isActive = item.id === currentStep;
          const isDone = item.id < currentStep;
          return (
            <div key={item.id} style={styles.timelineItem}>
              <span style={{ ...styles.timelineCircle, ...(isActive || isDone ? styles.timelineCircleActive : {}) }}>
                {isDone ? <CheckCircle2 size={16} /> : item.id}
              </span>
              <strong style={{ color: isActive ? '#0f172a' : '#475569' }}>{item.title}</strong>
              <span style={styles.timelineSubtitle}>{item.subtitle}</span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function StepOne({
  detail,
  cashDifference,
  receptionStatus,
  onNext,
}: {
  detail: RouteReceptionDetail;
  cashDifference: number;
  receptionStatus: ReceptionSignalStatus;
  onNext: () => void;
}) {
  const signal = getReceptionSignalCopy(receptionStatus);

  return (
    <>
      <section style={cardStyle}>
        <div style={styles.sectionHeader}>
          <SectionTitle icon={<Store size={20} />} title="Recepcion de ruta" />
          <ReceptionSignal status={receptionStatus} />
        </div>
        <div style={styles.metricsGrid}>
          <Metric label="Tiendas asignadas" value={detail.visits.assigned} />
          <Metric label="Tiendas visitadas" value={detail.visits.visited} />
          <Metric label="Ventas" value={detail.sales.count} />
          <Metric label="Cobrado" value={formatMoney(detail.sales.totalCollected)} />
          <Metric label="Pendiente" value={formatMoney(detail.sales.totalPending)} />
          <Metric label="Cambios" value={detail.changes.delivered.length + detail.changes.received.length} />
          <Metric label="Inventario esperado" value={detail.inventory.reduce((total, item) => total + item.quantity, 0)} />
        </div>
      </section>

      <section style={{ ...cardStyle, borderColor: signal.border, background: signal.background }}>
        <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-start' }}>
          {receptionStatus === 'green' ? <CheckCircle2 color={signal.color} /> : <AlertTriangle color={signal.color} />}
          <div>
            <strong>{signal.title}</strong>
            <p style={{ margin: '4px 0 0', color: '#475569' }}>{signal.description}</p>
          </div>
        </div>
      </section>

      <IssueList blockingIssues={detail.blockingIssues} warnings={detail.warnings} />

      <WizardActions onNext={onNext} />
    </>
  );
}

function StepTwo({
  money,
  expected,
  received,
  difference,
  notes,
  onReceivedChange,
  onNotesChange,
  onPrevious,
  onNext,
}: {
  money: LiquidationMoney;
  expected: number;
  received: string;
  difference: number;
  notes: string;
  onReceivedChange: (value: string) => void;
  onNotesChange: (value: string) => void;
  onPrevious: () => void;
  onNext: () => void;
}) {
  return (
    <>
      <section style={cardStyle}>
        <SectionTitle icon={<CircleDollarSign size={20} />} title="Conteo de efectivo" />
        <div style={styles.metricsGrid}>
          <Metric label="Vendido en jornada" value={formatMoney(money.salesAmount)} />
          <Metric label="Cobros registrados" value={formatMoney(money.registeredPayments)} />
          <Metric label="Credito pendiente registrado" value={formatMoney(money.credits)} />
          <Metric label="Contado pendiente de cobro" value={formatMoney(money.pendingCashCollections)} />
          <Metric label="Abonos a credito de la jornada" value={formatMoney(money.creditPayments)} />
          <Metric label="Cobros de ventas anteriores" value={formatMoney(money.priorCollections)} />
          {money.unallocatedPayments > 0 ? <Metric label="Cobros sin venta identificada" value={formatMoney(money.unallocatedPayments)} /> : null}
          {money.nonCashPayments > 0 ? <Metric label="Cobros no efectivos" value={formatMoney(money.nonCashPayments)} /> : null}
        </div>
        <div style={styles.moneyGrid}>
          <MoneyCard label="Efectivo esperado" value={formatMoney(expected)} tone="neutral" helper="Dinero que debe entregar esta jornada" />
          <label style={styles.moneyCard}>
            <p style={styles.moneyLabel}>Dinero recibido</p>
            <input
              type="number"
              min="0"
              step="0.01"
              value={received}
              onChange={(event) => onReceivedChange(event.target.value)}
              style={styles.moneyInput}
            />
          </label>
          <div style={{ ...styles.moneyCard, borderColor: getDifferenceColor(difference), background: getDifferenceBackground(difference) }}>
            <p style={styles.moneyLabel}>Diferencia</p>
            <strong style={{ ...styles.moneyValue, color: getDifferenceColor(difference) }}>{formatSignedMoney(difference)}</strong>
            <p style={styles.moneyHelper}>{getDifferenceLabel(difference)}</p>
          </div>
        </div>
      </section>

      <section style={cardStyle}>
        <SectionTitle icon={<ShoppingCart size={20} />} title="Observaciones opcionales" />
        <textarea
          value={notes}
          onChange={(event) => onNotesChange(event.target.value)}
          rows={4}
          placeholder="Escribe lo que pasó con el dinero..."
          style={styles.textarea}
        />
      </section>

      <WizardActions onPrevious={onPrevious} onNext={onNext} />
    </>
  );
}

function StepThree({
  rows,
  onReceivedChange,
  onMarkCorrect,
  onPrevious,
  onNext,
}: {
  rows: Array<ProductQuantitySummary & { received: number; difference: number; value: number | null }>;
  onReceivedChange: (productId: string, value: string) => void;
  onMarkCorrect: () => void;
  onPrevious: () => void;
  onNext: () => void;
}) {
  const reviewedCount = rows.filter((row) => Number.isFinite(row.received)).length;
  const progressPercent = rows.length > 0 ? Math.round((reviewedCount / rows.length) * 100) : 0;

  return (
    <>
      <section style={cardStyle}>
        <div style={styles.sectionHeader}>
          <SectionTitle icon={<PackageCheck size={20} />} title="Conteo de inventario" />
          <button type="button" onClick={onMarkCorrect} style={styles.successButton}>
            <CheckCircle2 size={18} />
            Todo correcto
          </button>
        </div>
        {rows.length === 0 ? (
          <p style={styles.mutedText}>No hay inventario esperado registrado para esta ruta.</p>
        ) : (
          <>
            <div style={styles.reviewProgress}>
              <div style={styles.reviewProgressHeader}>
                <strong>Productos revisados {reviewedCount}/{rows.length}</strong>
                <span>{progressPercent}%</span>
              </div>
              <div style={styles.progressTrack}>
                <span style={{ ...styles.progressBar, width: `${progressPercent}%`, background: progressPercent === 100 ? '#16a34a' : '#2563eb' }} />
              </div>
            </div>

            <div style={styles.tableWrap}>
              <table style={styles.table}>
                <thead>
                  <tr>
                    <th style={styles.tableHeader}>Producto</th>
                    <th style={styles.tableHeader}>Esperado</th>
                    <th style={styles.tableHeader}>Recibido</th>
                    <th style={styles.tableHeader}>Diferencia</th>
                    <th style={styles.tableHeader}>Valor</th>
                    <th style={styles.tableHeader}>Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.productId}>
                      <td style={styles.tableCell}>{row.productName}</td>
                      <td style={styles.tableCell}>{row.quantity}</td>
                      <td style={styles.tableCell}>
                        <input
                          type="number"
                          min="0"
                          step="1"
                          value={String(row.received)}
                          onChange={(event) => onReceivedChange(row.productId, event.target.value)}
                          style={styles.qtyInput}
                        />
                      </td>
                      <td style={{ ...styles.tableCell, color: getInventoryColor(row.difference), fontWeight: 800 }}>{formatSignedNumber(row.difference)}</td>
                      <td style={styles.tableCell}>{row.value === null ? 'No disponible' : formatMoney(row.value)}</td>
                      <td style={styles.tableCell}>
                        <InventoryStatus difference={row.difference} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
      <WizardActions onPrevious={onPrevious} onNext={onNext} />
    </>
  );
}

function StepFour({
  detail,
  cashExpected,
  cashReceived,
  cashDifference,
  inventoryRows,
  inventoryDifferenceValue,
  rowsWithDifference,
  notes,
  onNotesChange,
  hasDifferences,
  hasClosureDifferences,
  isRegistering,
  refreshing = false,
  showSuccess,
  closeSyncStatus,
  closeSyncError,
  onDone,
  registrationError,
  onPrevious,
  onFinish,
}: {
  detail: RouteReceptionDetail;
  cashExpected: number;
  cashReceived: number;
  cashDifference: number;
  inventoryRows: Array<ProductQuantitySummary & { received: number; difference: number; value: number | null }>;
  inventoryDifferenceValue: number;
  rowsWithDifference: Array<ProductQuantitySummary & { received: number; difference: number; value: number | null }>;
  notes: string;
  onNotesChange: (value: string) => void;
  hasDifferences: boolean;
  hasClosureDifferences: boolean;
  isRegistering: boolean;
  refreshing?: boolean;
  showSuccess: boolean;
  closeSyncStatus: 'pending' | 'synced' | 'error';
  closeSyncError: string;
  onDone: () => void;
  registrationError: string | null;
  onPrevious: () => void;
  onFinish: () => void;
}) {
  const technicalBlocked = detail.blockingIssues.some(isTechnicalLiquidationBlock);
  const relatedBlocked = detail.blockingIssues.some(issue=>issue.relatedLiquidations?.length);
  return (
    <>
      {!showSuccess && <section style={{ ...cardStyle, borderColor: hasClosureDifferences || technicalBlocked ? '#fde68a' : '#86efac', background: hasClosureDifferences || technicalBlocked ? '#fffbeb' : '#f0fdf4' }}>
        <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-start' }}>
          {hasClosureDifferences || technicalBlocked ? <AlertTriangle color="#a16207" /> : <CheckCircle2 color="#15803d" />}
          <div>
            <h3 style={{ margin: 0 }}>{refreshing ? 'Verificacion de la jornada pendiente' : relatedBlocked ? 'Revisa una liquidación relacionada' : technicalBlocked ? 'Faltan datos de la jornada' : hasClosureDifferences ? 'Liquidacion con diferencias por documentar' : 'Liquidacion lista para cerrar'}</h3>
            <p style={{ margin: '4px 0 0', color: '#475569' }}>
              {relatedBlocked ? 'Abre la comparación de abajo para revisar qué entrega está registrada y qué sigue pendiente. Una observación no elimina este bloqueo.' : technicalBlocked ? 'Actualiza esta liquidacion antes de confirmar. Una observacion no sustituye los datos faltantes.' : hasClosureDifferences ? 'Las diferencias de efectivo, conteo o visitas pendientes requieren una observacion.' : 'Sin diferencias de efectivo o conteo. Los avisos documentales se conservan por separado.'}
            </p>
          </div>
        </div>
      </section>}

      <IssueList blockingIssues={detail.blockingIssues} warnings={detail.warnings} />

      <section style={cardStyle}>
        <SectionTitle icon={<CircleDollarSign size={20} />} title="Resumen dinero" />
        <div style={styles.metricsGrid}>
          <Metric label="Esperado" value={formatMoney(cashExpected)} />
          <Metric label="Recibido" value={formatMoney(cashReceived)} />
          <Metric label="Diferencia" value={formatSignedMoney(cashDifference)} />
        </div>
      </section>

      <section style={cardStyle}>
        <SectionTitle icon={<PackageCheck size={20} />} title="Resumen inventario" />
        <div style={styles.metricsGrid}>
          <Metric label="Productos revisados" value={inventoryRows.length} />
          <Metric label="Productos con diferencia" value={rowsWithDifference.length} />
          <Metric label="Monto aproximado" value={formatMoney(inventoryDifferenceValue)} />
        </div>
        {rowsWithDifference.length > 0 && (
          <div style={{ ...styles.readOnlyBox, marginTop: '12px' }}>
            <strong>Productos con diferencia</strong>
            <div style={{ display: 'grid', gap: '8px', marginTop: '10px' }}>
              {rowsWithDifference.map((row) => (
                <div key={row.productId} style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', borderBottom: '1px solid #e5e7eb', paddingBottom: '6px' }}>
                  <span>{row.productName}</span>
                  <strong style={{ color: getInventoryColor(row.difference) }}>{formatSignedNumber(row.difference)}</strong>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      <section style={cardStyle}>
        <SectionTitle icon={<Cloud size={20} />} title="Estado de sincronizacion" />
        <StatusBadge status={showSuccess ? closeSyncStatus : detail.syncStatus} label={showSuccess ? (closeSyncStatus === 'synced' ? 'Confirmada en servidor' : closeSyncStatus === 'error' ? 'Error al sincronizar' : 'Pendiente de confirmar') : detail.syncLabel} />
      </section>

      <section style={cardStyle}>
        <SectionTitle icon={<ShoppingCart size={20} />} title="Observaciones" />
        <label htmlFor="reception-final-notes">Observacion del supervisor</label>
        <textarea
          id="reception-final-notes"
          value={notes}
          disabled={isRegistering || showSuccess}
          onChange={event => onNotesChange(event.target.value)}
          rows={4}
          style={{ ...styles.readOnlyBox, boxSizing: 'border-box', width: '100%', resize: 'vertical' }}
        />
      </section>

      {showSuccess && (
        <section role="status" style={{ ...styles.successCard, ...(closeSyncStatus !== 'synced' ? { background: '#fffbeb', borderColor: '#f59e0b' } : {}) }}>
          {closeSyncStatus === 'synced' ? <CheckCircle2 size={34} color="#15803d" /> : <Cloud size={34} color="#a16207" />}
          <strong style={{ fontSize: '20px' }}>{closeSyncStatus === 'synced' ? 'Cierre confirmado en el servidor' : 'Cierre guardado en este equipo'}</strong>
          <span>{closeSyncStatus === 'synced' ? 'La liquidacion y la devolucion de inventario quedaron confirmadas.' : 'Confirmacion del servidor pendiente. No vuelvas a cerrar: el cierre quedo guardado para sincronizar.'}</span>
          {closeSyncStatus === 'error' ? <LiquidationError message={closeSyncError || 'No se pudo confirmar. Tu captura sigue guardada.'} /> : null}
          <button type="button" onClick={onDone} style={styles.backButton}><ArrowLeft size={18} />Ver liquidaciones</button>
        </section>
      )}

      {registrationError && (
        <section style={{ ...cardStyle, borderColor: '#fecaca', background: '#fef2f2' }}>
          <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-start', color: '#991b1b' }}>
            <AlertTriangle />
            <div>
              <strong>No se pudo cerrar la liquidacion</strong>
              <LiquidationError message={registrationError} />
            </div>
          </div>
        </section>
      )}

      {!showSuccess && <WizardActions
        onPrevious={onPrevious}
        finishLabel={isRegistering ? 'Cerrando liquidacion...' : refreshing ? 'Verifica la jornada para cerrar' : 'Cerrar liquidacion'}
        onFinish={onFinish}
        finishDisabled={isRegistering || showSuccess || technicalBlocked || refreshing}
      />}
    </>
  );
}

function WizardActions({
  onPrevious,
  onNext,
  onFinish,
  finishLabel,
  finishDisabled,
}: {
  onPrevious?: () => void;
  onNext?: () => void;
  onFinish?: () => void;
  finishLabel?: string;
  finishDisabled?: boolean;
}) {
  return (
    <div style={styles.actions}>
      {onPrevious ? (
        <button type="button" onClick={onPrevious} style={styles.secondaryButton}>
          <ArrowLeft size={17} />
          Anterior
        </button>
      ) : (
        <span />
      )}
      {onFinish ? (
        <button type="button" onClick={onFinish} disabled={finishDisabled} style={{ ...styles.finishButton, ...(finishDisabled ? styles.finishButtonDisabled : {}) }}>
          <CheckCircle2 size={18} />
          {finishLabel}
        </button>
      ) : (
        <button type="button" onClick={onNext} style={styles.primaryButton}>
          Continuar
          <ArrowLeft size={17} style={{ transform: 'rotate(180deg)' }} />
        </button>
      )}
    </div>
  );
}

function SectionTitle({ icon, title }: { icon: React.ReactNode; title: string }) {
  return (
    <h3 style={{ margin: 0, display: 'flex', gap: '8px', alignItems: 'center' }}>
      {icon}
      {title}
    </h3>
  );
}

function LiquidationError({ message }: { message: string }) {
  const plain = liquidationMessage(message);
  return <div style={{ overflowWrap: 'anywhere' }}><p>{plain}</p>{plain !== message && <details><summary>Detalles para soporte</summary><pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{message}</pre></details>}</div>;
}

function InfoItem({ label, value }: { label: string; value: string | number }) {
  return (
    <div style={metricStyle}>
      <p style={{ margin: 0, color: '#64748b', fontSize: '13px' }}>{label}</p>
      <strong style={{ fontSize: '16px' }}>{value || '-'}</strong>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return (
    <div style={metricStyle}>
      <p style={{ margin: 0, color: '#64748b', fontSize: '13px' }}>{label}</p>
      <strong style={{ fontSize: '18px' }}>{value}</strong>
    </div>
  );
}

function MoneyCard({ label, value, helper }: { label: string; value: string; tone: 'neutral'; helper: string }) {
  return (
    <div style={styles.moneyCard}>
      <p style={styles.moneyLabel}>{label}</p>
      <strong style={styles.moneyValue}>{value}</strong>
      <p style={styles.moneyHelper}>{helper}</p>
    </div>
  );
}

function StatusBadge({ status, label }: { status: RouteReceptionDetail['syncStatus']; label: string }) {
  const color = status === 'synced' ? '#15803d' : status === 'local' ? '#0f766e' : status === 'error' ? '#b45309' : '#b45309';
  const background = status === 'synced' ? '#dcfce7' : status === 'local' ? '#ccfbf1' : status === 'error' ? '#fffbeb' : '#fef3c7';

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', justifySelf: 'start', color, background, borderRadius: '999px', padding: '8px 12px', fontWeight: 800 }}>
      {status === 'synced' ? <Cloud size={18} /> : <CloudOff size={18} />}
      {label}
    </span>
  );
}

function IssueList({ blockingIssues, warnings }: { blockingIssues: ReceptionIssue[]; warnings: ReceptionIssue[] }) {
  if (blockingIssues.length === 0 && warnings.length === 0) return null;

  return (
    <section style={cardStyle}>
      {blockingIssues.length > 0 ? (
        <div>
          <SectionTitle icon={<AlertTriangle size={20} />} title="Revisiones necesarias" />
          <div style={styles.issueList}>
            {blockingIssues.map((issue,index) => (
              <IssueRow key={`${issue.type}-${issue.code}-${index}`} issue={issue} />
            ))}
          </div>
        </div>
      ) : null}
      {warnings.length > 0 ? (
        <div style={{ marginTop: blockingIssues.length > 0 ? '16px' : 0 }}>
          <SectionTitle icon={<CloudOff size={20} />} title="Advertencias" />
          <div style={styles.issueList}>
            {warnings.map((issue,index) => (
              <IssueRow key={`${issue.type}-${issue.code}-${index}`} issue={issue} />
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}

function IssueRow({ issue }: { issue: ReceptionIssue }) {
  const isBlocking = issue.severity === 'blocking';
  return (
    <div style={{ ...styles.issueRow, borderColor: isBlocking ? '#fecaca' : '#fde68a', background: isBlocking ? '#fef2f2' : '#fffbeb' }}>
      <span style={{ ...styles.issueDot, background: isBlocking ? '#dc2626' : '#d97706' }} />
      <div style={{ minWidth: 0, flex:1 }}><strong>{liquidationIssueLabel(issue)}: </strong>
        {issue.relatedLiquidations?.length ? <div><p>{issue.relatedLiquidations.some(row=>row.reason==='RETURN_RANGE_REVIEW')
          ? 'Esta jornada puede estar incluida en una liquidación anterior. Abre la comparación para revisar las fechas, el dinero y los productos registrados.'
          : 'Hay liquidaciones anteriores pendientes dentro del saldo del vehículo. Abre la comparación para identificar qué entrega debes revisar primero.'}</p><details><summary>Detalles para soporte</summary><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{issue.message}</pre></details></div> : <LiquidationError message={issue.message} />}
        {issue.comparisonSource&&issue.relatedLiquidations?.length ? <LiquidationComparison current={issue.comparisonSource} related={issue.relatedLiquidations}/> : null}
      </div>
    </div>
  );
}

function ReceptionSignal({ status }: { status: ReceptionSignalStatus }) {
  const copy = getReceptionSignalCopy(status);
  return (
    <span style={{ ...styles.signalBadge, color: copy.color, background: copy.background, borderColor: copy.border }}>
      <span style={{ ...styles.signalDot, background: copy.color }} />
      {copy.shortLabel}
    </span>
  );
}

function InventoryStatus({ difference }: { difference: number }) {
  const color = getInventoryColor(difference);
  const background = difference === 0 ? '#dcfce7' : difference < 0 ? '#fee2e2' : '#dbeafe';
  const label = difference === 0 ? 'Correcto' : difference < 0 ? 'Faltan' : 'Sobran';
  return <span style={{ color, background, borderRadius: '999px', padding: '6px 10px', fontWeight: 800 }}>{label}</span>;
}

function getReceptionStatus(detail: RouteReceptionDetail | null, hasDifferences: boolean): ReceptionSignalStatus {
  if (!detail) return 'yellow';
  if (detail.blockingIssues.length > 0) return 'red';
  if (hasDifferences) return 'yellow';
  return 'green';
}

function getReceptionSignalCopy(status: ReceptionSignalStatus) {
  if (status === 'green') {
    return {
      shortLabel: 'Correcta',
      title: 'La ruta esta lista para liquidarse.',
      description: 'No se detectan diferencias importantes para cerrar la liquidacion.',
      color: '#15803d',
      background: '#f0fdf4',
      border: '#86efac',
    };
  }
  if (status === 'red') {
    return {
      shortLabel: 'Revisar',
      title: 'La liquidacion requiere revision.',
      description: 'Existen diferencias reales que deben corregirse o justificarse antes de cerrar.',
      color: '#b91c1c',
      background: '#fef2f2',
      border: '#fecaca',
    };
  }
  return {
    shortLabel: 'Atencion',
    title: 'La liquidacion tiene puntos por validar.',
    description: 'Revisa los avisos de abajo antes de continuar.',
    color: '#a16207',
    background: '#fffbeb',
    border: '#fde68a',
  };
}

function getDifferenceColor(value: number) {
  if (value === 0) return '#15803d';
  if (value > 0) return '#1d4ed8';
  return '#b91c1c';
}

function getDifferenceBackground(value: number) {
  if (value === 0) return '#f0fdf4';
  if (value > 0) return '#eff6ff';
  return '#fef2f2';
}

function getDifferenceLabel(value: number) {
  if (!Number.isFinite(value)) return 'Revisa el importe capturado';
  if (value === 0) return 'Correcto';
  if (value > 0) return 'Sobra';
  return 'Falta';
}

function getInventoryColor(value: number) {
  if (value === 0) return '#15803d';
  if (value > 0) return '#1d4ed8';
  return '#b91c1c';
}

function formatSignedMoney(value: number) {
  if (!Number.isFinite(value)) return 'Importe invalido';
  if (value === 0) return formatMoney(0);
  return `${value > 0 ? '+' : '-'}${formatMoney(Math.abs(value))}`;
}

function formatSignedNumber(value: number) {
  if (value === 0) return '0';
  return `${value > 0 ? '+' : ''}${value}`;
}

const styles: Record<string, React.CSSProperties> = {
  closedLayout: {
    display: 'grid',
    gap: '16px',
  },
  closedHero: {
    display: 'flex',
      flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '18px',
    padding: '22px',
    color: '#07111f',
    background: 'linear-gradient(135deg, #f0fdf4 0%, #ffffff 70%)',
    border: '1px solid #86efac',
    borderRadius: '8px',
    boxShadow: '0 10px 24px rgb(15 23 42 / 6%)',
  },
  closedHeroContent: {
    display: 'flex',
      flex: '1 1 280px',
    alignItems: 'center',
    gap: '16px',
    minWidth: 0,
  },
  closedIcon: {
    display: 'inline-grid',
    width: '52px',
    height: '52px',
    flex: '0 0 auto',
    placeItems: 'center',
    color: '#ffffff',
    background: '#16a34a',
    borderRadius: '8px',
  },
  closedKicker: {
    margin: '0 0 6px',
    color: '#16a34a',
    fontSize: '13px',
    fontWeight: 900,
  },
  closedTitle: {
    margin: 0,
    color: '#07111f',
    fontSize: '28px',
    lineHeight: 1.08,
    fontWeight: 900,
  },
  closedSubtitle: {
    margin: '8px 0 0',
    color: '#52657f',
    fontSize: '16px',
  },
  closedStamp: {
    display: 'grid',
    minWidth: '130px',
    justifyItems: 'end',
    gap: '2px',
    color: '#334155',
    textAlign: 'right',
  },
  summaryStrip: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 150px), 1fr))',
    gap: '10px',
  },
  cleanNotice: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '10px',
    padding: '16px',
    color: '#166534',
    background: '#f0fdf4',
    border: '1px solid #86efac',
    borderRadius: '8px',
  },
  twoColumnGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))',
    gap: '14px',
  },
  closedRows: {
    display: 'grid',
    gap: '8px',
    marginTop: '12px',
  },
  closedRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '14px',
    padding: '10px 0',
    borderBottom: '1px solid #e5e7eb',
  },
  compactHeaderCard: {
    background: '#ffffff',
    border: '1px solid #e5e7eb',
    borderRadius: '8px',
    padding: '12px 14px',
    boxShadow: '0 1px 2px rgb(15 23 42 / 4%)',
  },
  pageHeader: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '14px',
  },
  backButton: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '8px',
    minHeight: '38px',
    padding: '0 12px',
    color: '#0f172a',
    background: '#ffffff',
    border: '1px solid #cbd5e1',
    borderRadius: '8px',
    fontWeight: 700,
  },
  headerGrid: {
    display: 'flex',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: '12px',
    alignItems: 'start',
  },
  infoGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 145px), 1fr))',
    gap: '8px',
    marginTop: '10px',
  },
  signalBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '8px',
    justifySelf: 'start',
    border: '1px solid',
    borderRadius: '999px',
    padding: '8px 12px',
    fontWeight: 900,
  },
  signalDot: {
    width: '10px',
    height: '10px',
    borderRadius: '999px',
  },
  timeline: {
    display: 'grid',
    gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
    gap: '10px',
  },
  timelineItem: {
    minWidth: 0,
    overflowWrap: 'anywhere',
    display: 'grid',
    justifyItems: 'center',
    gap: '5px',
    textAlign: 'center',
    position: 'relative',
  },
  timelineCircle: {
    display: 'inline-grid',
    width: '34px',
    height: '34px',
    placeItems: 'center',
    color: '#475569',
    background: '#f8fafc',
    border: '1px solid #cbd5e1',
    borderRadius: '999px',
    fontWeight: 900,
  },
  timelineCircleActive: {
    color: '#ffffff',
    background: '#16a34a',
    borderColor: '#16a34a',
  },
  timelineSubtitle: {
    color: '#64748b',
    fontSize: '12px',
  },
  metricsGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 140px), 1fr))',
    gap: '10px',
    marginTop: '14px',
  },
  moneyGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 210px), 1fr))',
    gap: '14px',
    marginTop: '14px',
  },
  issueList: {
    display: 'grid',
    gap: '8px',
    marginTop: '12px',
  },
  issueRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    border: '1px solid',
    borderRadius: '8px',
    padding: '10px 12px',
    color: '#0f172a',
    fontWeight: 700,
  },
  issueDot: {
    width: '10px',
    height: '10px',
    borderRadius: '999px',
    flex: '0 0 auto',
  },
  moneyCard: {
    background: '#ffffff',
    border: '1px solid #cbd5e1',
    borderRadius: '8px',
    padding: '18px',
    boxShadow: '0 8px 18px rgb(15 23 42 / 6%)',
  },
  moneyLabel: {
    margin: 0,
    color: '#64748b',
    fontSize: '13px',
    fontWeight: 700,
  },
  moneyValue: {
    display: 'block',
    marginTop: '8px',
    color: '#0f172a',
    fontSize: '26px',
    lineHeight: 1.1,
    fontWeight: 900,
  },
  moneyHelper: {
    margin: '8px 0 0',
    color: '#64748b',
    fontSize: '13px',
  },
  sectionHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '12px',
  },
  successButton: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '8px',
    minHeight: '40px',
    padding: '0 14px',
    color: '#ffffff',
    background: '#16a34a',
    border: 0,
    borderRadius: '8px',
    fontWeight: 800,
  },
  primaryButton: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '8px',
    minHeight: '42px',
    padding: '0 18px',
    color: '#ffffff',
    background: '#16a34a',
    border: 0,
    borderRadius: '8px',
    fontWeight: 800,
  },
  secondaryButton: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '8px',
    minHeight: '42px',
    padding: '0 18px',
    color: '#0f172a',
    background: '#ffffff',
    border: '1px solid #cbd5e1',
    borderRadius: '8px',
    fontWeight: 800,
  },
  finishButton: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '8px',
    minHeight: '46px',
    padding: '0 22px',
    color: '#ffffff',
    background: '#16a34a',
    border: 0,
    borderRadius: '8px',
    fontWeight: 900,
    textTransform: 'uppercase',
  },
  finishButtonDisabled: {
    cursor: 'not-allowed',
    opacity: 0.72,
  },
  actions: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '12px',
  },
  moneyInput: {
    width: '100%',
    minHeight: '42px',
    marginTop: '8px',
    color: '#0f172a',
    background: '#ffffff',
    border: '1px solid #cbd5e1',
    borderRadius: '8px',
    padding: '0 10px',
    fontSize: '24px',
    fontWeight: 800,
  },
  qtyInput: {
    width: '76px',
    minHeight: '34px',
    color: '#0f172a',
    background: '#ffffff',
    border: '1px solid #cbd5e1',
    borderRadius: '8px',
    padding: '0 8px',
    textAlign: 'right',
    fontWeight: 800,
  },
  textarea: {
    width: '100%',
    boxSizing: 'border-box',
    minHeight: '96px',
    marginTop: '14px',
    color: '#0f172a',
    background: '#ffffff',
    border: '1px solid #cbd5e1',
    borderRadius: '8px',
    padding: '12px',
    resize: 'vertical',
    font: 'inherit',
  },
  tableWrap: {
    width: '100%',
    overflowX: 'auto',
    marginTop: '14px',
  },
  reviewProgress: {
    marginTop: '14px',
    padding: '12px',
    background: '#f8fafc',
    border: '1px solid #e2e8f0',
    borderRadius: '8px',
  },
  reviewProgressHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '12px',
    color: '#0f172a',
    fontSize: '14px',
  },
  progressTrack: {
    height: '8px',
    marginTop: '10px',
    overflow: 'hidden',
    background: '#e2e8f0',
    borderRadius: '999px',
  },
  progressBar: {
    display: 'block',
    height: '100%',
    borderRadius: '999px',
    transition: 'width 180ms ease',
  },
  table: {
    width: '100%',
    minWidth: '720px',
    borderCollapse: 'collapse',
  },
  tableHeader: {
    padding: '10px 8px',
    color: '#475569',
    textAlign: 'left',
    borderBottom: '1px solid #cbd5e1',
    fontSize: '13px',
    whiteSpace: 'nowrap',
  },
  tableCell: {
    padding: '10px 8px',
    borderBottom: '1px solid #e5e7eb',
    whiteSpace: 'nowrap',
  },
  readOnlyBox: {
    margin: 0,
    minHeight: '48px',
    padding: '12px',
    color: '#0f172a',
    background: '#f8fafc',
    border: '1px solid #e2e8f0',
    borderRadius: '8px',
  },
  successCard: {
    display: 'grid',
    justifyItems: 'center',
    gap: '8px',
    maxWidth: '420px',
    margin: '0 auto',
    padding: '22px',
    color: '#0f172a',
    textAlign: 'center',
    background: '#f0fdf4',
    border: '1px solid #86efac',
    borderRadius: '8px',
    boxShadow: '0 12px 28px rgb(15 23 42 / 10%)',
  },
  mutedText: {
    margin: '12px 0 0',
    color: '#64748b',
  },
};
