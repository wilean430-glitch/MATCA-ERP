import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  CircleDollarSign,
  Cloud,
  CloudOff,
  PackageCheck,
  Route,
  ShoppingCart,
  Store,
  User,
} from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { registerLocalRouteReception } from '@/lib/offline/localRouteReceptionRepository';
import {
  formatMinutes,
  formatMoney,
  formatReceptionDate,
  formatReceptionTime,
  getRouteReceptionDetail,
  ProductQuantitySummary,
  RouteReceptionDetail,
} from '@/pages/routeReceptionData';

type WizardStep = 1 | 2 | 3 | 4;
type ReceptionSignalStatus = 'green' | 'yellow' | 'red';

const steps: Array<{ id: WizardStep; title: string; subtitle: string }> = [
  { id: 1, title: 'Verificacion', subtitle: 'Resumen de la ruta' },
  { id: 2, title: 'Dinero', subtitle: 'Captura de efectivo' },
  { id: 3, title: 'Inventario', subtitle: 'Conteo de productos' },
  { id: 4, title: 'Confirmacion', subtitle: 'Finalizar recepcion' },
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
  const { roles, user } = useAuth();
  const [detail, setDetail] = useState<RouteReceptionDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [step, setStep] = useState<WizardStep>(1);
  const [cashReceived, setCashReceived] = useState('');
  const [supervisorNotes, setSupervisorNotes] = useState('');
  const [receivedInventory, setReceivedInventory] = useState<Record<string, string>>({});
  const [isRegistering, setIsRegistering] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);
  const [registrationError, setRegistrationError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;

    async function loadDetail() {
      setLoading(true);
      try {
        const loaded = routeClosureId ? await getRouteReceptionDetail(routeClosureId) : null;
        if (mounted) setDetail(loaded);
      } finally {
        if (mounted) setLoading(false);
      }
    }

    void loadDetail();
    return () => {
      mounted = false;
    };
  }, [routeClosureId]);

  useEffect(() => {
    if (!detail) return;
    setCashReceived(String(detail.sales.totalCollected));
    setReceivedInventory(
      Object.fromEntries(detail.inventory.map((item) => [item.productId, String(item.quantity)])),
    );
  }, [detail]);

  const cashExpected = detail?.sales.totalCollected ?? 0;
  const cashReceivedNumber = Number(cashReceived || 0);
  const cashDifference = cashReceivedNumber - cashExpected;
  const inventoryRows = useMemo(
    () =>
      (detail?.inventory ?? []).map((item) => {
        const received = Number(receivedInventory[item.productId] || 0);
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
  const inventoryDifferenceValue = inventoryRows.reduce((total, item) => total + (item.value ?? 0), 0);
  const hasDifferences = cashDifference !== 0 || rowsWithDifference.length > 0;
  const receptionStatus = getReceptionStatus(detail, hasDifferences);

  if (loading) {
    return (
      <div className="page">
        <p className="section-kicker">RECEPCION</p>
        <h2>Cargando detalle...</h2>
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="page">
        <p className="section-kicker">RECEPCION</p>
        <button type="button" onClick={() => navigate('/recepcion')} style={styles.backButton}>
          <ArrowLeft size={18} />
          Volver
        </button>
        <section style={cardStyle}>
          <h2 style={{ marginTop: 0 }}>Cierre no encontrado</h2>
          <p style={{ color: '#64748b', marginBottom: 0 }}>No existe informacion local para este cierre de ruta.</p>
        </section>
      </div>
    );
  }

  function goNext() {
    setStep((current) => Math.min(current + 1, 4) as WizardStep);
  }

  function goPrevious() {
    setStep((current) => Math.max(current - 1, 1) as WizardStep);
  }

  function markInventoryAsCorrect() {
    if (!detail) return;
    setReceivedInventory(Object.fromEntries(detail.inventory.map((item) => [item.productId, String(item.quantity)])));
  }

  async function registerReceptionVisualFlow() {
    if (!routeClosureId || isRegistering || showSuccess) return;

    setRegistrationError(null);
    setIsRegistering(true);

    try {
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

      const result = await registerLocalRouteReception(payload);

      window.setTimeout(() => {
        setIsRegistering(false);
        setShowSuccess(true);
        window.setTimeout(() => {
          navigate('/recepcion', {
            state: {
              receivedRouteClosureId: routeClosureId,
              receivedAt: result.reception.received_at,
            },
          });
        }, 1000);
      }, 1000);
    } catch (error) {
      setIsRegistering(false);
      setRegistrationError(error instanceof Error ? error.message : 'No fue posible registrar la recepcion.');
    }
  }

  return (
    <div className="page route-reception-detail">
      <p className="section-kicker">RECEPCION</p>
      <div style={styles.pageHeader}>
        <button type="button" onClick={() => navigate('/recepcion')} style={styles.backButton}>
          <ArrowLeft size={18} />
          Volver
        </button>
        <div>
          <h2 style={{ margin: 0 }}>Recepcion de Ruta</h2>
          <p style={{ margin: '4px 0 0', color: '#64748b' }}>{detail.routeCode} / Detalle de ruta</p>
        </div>
      </div>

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
          {step === 1 ? <ReceptionSignal status={receptionStatus} /> : <StatusBadge status={detail.syncStatus} label={detail.syncLabel} />}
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

      <StepTimeline currentStep={step} />

      <div key={step} className="route-reception-step-panel">
        {step === 1 && (
          <StepOne detail={detail} cashDifference={cashDifference} receptionStatus={receptionStatus} onNext={goNext} />
        )}

        {step === 2 && (
          <StepTwo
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
            isRegistering={isRegistering}
            showSuccess={showSuccess}
            registrationError={registrationError}
            onPrevious={goPrevious}
            onFinish={registerReceptionVisualFlow}
          />
        )}
      </div>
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
          <SectionTitle icon={<Store size={20} />} title="Verificacion de ruta" />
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

      <WizardActions onNext={onNext} />
    </>
  );
}

function StepTwo({
  expected,
  received,
  difference,
  notes,
  onReceivedChange,
  onNotesChange,
  onPrevious,
  onNext,
}: {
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
        <SectionTitle icon={<CircleDollarSign size={20} />} title="Recepcion de efectivo" />
        <div style={styles.moneyGrid}>
          <MoneyCard label="Dinero esperado" value={formatMoney(expected)} tone="neutral" helper="Total calculado por el cierre" />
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
          placeholder="Escribe alguna observacion sobre la recepcion de efectivo..."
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
          <SectionTitle icon={<PackageCheck size={20} />} title="Recepcion de inventario" />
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
  hasDifferences,
  isRegistering,
  showSuccess,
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
  hasDifferences: boolean;
  isRegistering: boolean;
  showSuccess: boolean;
  registrationError: string | null;
  onPrevious: () => void;
  onFinish: () => void;
}) {
  return (
    <>
      <section style={{ ...cardStyle, borderColor: hasDifferences ? '#fde68a' : '#86efac', background: hasDifferences ? '#fffbeb' : '#f0fdf4' }}>
        <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-start' }}>
          {hasDifferences ? <AlertTriangle color="#a16207" /> : <CheckCircle2 color="#15803d" />}
          <div>
            <h3 style={{ margin: 0 }}>{hasDifferences ? 'Recepción registrada con diferencias' : 'Recepción lista para registrarse'}</h3>
            <p style={{ margin: '4px 0 0', color: '#475569' }}>
              {hasDifferences ? 'Las diferencias quedarán disponibles para revisión del supervisor.' : 'Toda la información fue revisada correctamente.'}
            </p>
          </div>
        </div>
      </section>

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
        <StatusBadge status={detail.syncStatus} label={detail.syncLabel} />
      </section>

      <section style={cardStyle}>
        <SectionTitle icon={<ShoppingCart size={20} />} title="Observaciones" />
        <p style={{ ...styles.readOnlyBox, whiteSpace: 'pre-wrap' }}>{notes || detail.observations || 'Sin observaciones registradas.'}</p>
      </section>

      {showSuccess && (
        <section style={styles.successCard}>
          <CheckCircle2 size={34} color="#15803d" />
          <strong style={{ fontSize: '20px' }}>Recepción registrada</strong>
          <span>Ruta recibida correctamente.</span>
          <span style={{ color: '#475569' }}>La información quedó lista para sincronizar.</span>
        </section>
      )}

      {registrationError && (
        <section style={{ ...cardStyle, borderColor: '#fecaca', background: '#fef2f2' }}>
          <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-start', color: '#991b1b' }}>
            <AlertTriangle />
            <div>
              <strong>No se pudo registrar la recepcion</strong>
              <p style={{ margin: '4px 0 0' }}>{registrationError}</p>
            </div>
          </div>
        </section>
      )}

      <WizardActions
        onPrevious={onPrevious}
        finishLabel={isRegistering ? 'Registrando recepción...' : 'Registrar recepción'}
        onFinish={onFinish}
        finishDisabled={isRegistering || showSuccess}
      />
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
  const color = status === 'synced' ? '#15803d' : status === 'error' ? '#b91c1c' : '#b45309';
  const background = status === 'synced' ? '#dcfce7' : status === 'error' ? '#fee2e2' : '#fef3c7';

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', justifySelf: 'start', color, background, borderRadius: '999px', padding: '8px 12px', fontWeight: 800 }}>
      {status === 'synced' ? <Cloud size={18} /> : <CloudOff size={18} />}
      {label}
    </span>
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
  if (detail.syncStatus === 'error' || detail.visits.pending > 0) return 'red';
  if (hasDifferences || detail.syncStatus === 'pending') return 'yellow';
  return 'green';
}

function getReceptionSignalCopy(status: ReceptionSignalStatus) {
  if (status === 'green') {
    return {
      shortLabel: 'Correcta',
      title: 'La ruta fue completada correctamente.',
      description: 'No se detectan diferencias importantes para esta recepcion.',
      color: '#15803d',
      background: '#f0fdf4',
      border: '#86efac',
    };
  }
  if (status === 'red') {
    return {
      shortLabel: 'Revisar',
      title: 'La recepcion requiere revision.',
      description: 'Existen pendientes o errores que conviene revisar antes de continuar.',
      color: '#b91c1c',
      background: '#fef2f2',
      border: '#fecaca',
    };
  }
  return {
    shortLabel: 'Atencion',
    title: 'La recepcion tiene puntos por validar.',
    description: 'Hay diferencias o informacion pendiente de sincronizar para que el supervisor la revise.',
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
  if (value === 0) return formatMoney(0);
  return `${value > 0 ? '+' : '-'}${formatMoney(Math.abs(value))}`;
}

function formatSignedNumber(value: number) {
  if (value === 0) return '0';
  return `${value > 0 ? '+' : ''}${value}`;
}

const styles: Record<string, React.CSSProperties> = {
  compactHeaderCard: {
    background: '#ffffff',
    border: '1px solid #e5e7eb',
    borderRadius: '8px',
    padding: '12px 14px',
    boxShadow: '0 1px 2px rgb(15 23 42 / 4%)',
  },
  pageHeader: {
    display: 'flex',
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
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) auto',
    gap: '12px',
    alignItems: 'start',
  },
  infoGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit,minmax(145px,1fr))',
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
    gridTemplateColumns: 'repeat(4, 1fr)',
    gap: '10px',
  },
  timelineItem: {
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
    gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))',
    gap: '10px',
    marginTop: '14px',
  },
  moneyGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit,minmax(210px,1fr))',
    gap: '14px',
    marginTop: '14px',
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
