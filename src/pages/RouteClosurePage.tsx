import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  PackageCheck,
  RefreshCw,
  Search,
  ShieldCheck,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import {
  closeDailyClosure,
  DailyClosureCandidate,
  DailyClosureDifference,
  getDailyClosureCandidatesForSupervisor,
  ProductQuantitySummary,
} from '@/domain/routes/routeClosure';

const statusLabels: Record<DailyClosureCandidate['status'], string> = {
  pending_closure: 'Pendiente cierre',
  with_differences: 'Con diferencias',
  ready_to_close: 'Listo para cerrar',
  closed: 'Cerrado',
};

const statusColors: Record<DailyClosureCandidate['status'], { background: string; color: string; border: string }> = {
  pending_closure: { background: '#f8fafc', color: '#334155', border: '#cbd5e1' },
  with_differences: { background: '#fef2f2', color: '#991b1b', border: '#fecaca' },
  ready_to_close: { background: '#f0fdf4', color: '#166534', border: '#86efac' },
  closed: { background: '#eff6ff', color: '#1d4ed8', border: '#bfdbfe' },
};

export function RouteClosurePage() {
  const { user, profile, roles } = useAuth();
  const [closures, setClosures] = useState<DailyClosureCandidate[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [cashReceived, setCashReceived] = useState('');
  const [justificationReason, setJustificationReason] = useState('');
  const [justificationNotes, setJustificationNotes] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const canClose = roles.some((role) => role === 'Administrador' || role === 'Supervisor');

  const loadClosures = useCallback(async () => {
    setLoading(true);
    setMessage(null);
    try {
      const rows = await getDailyClosureCandidatesForSupervisor();
      setClosures(rows);
      setSelectedId((current) => current ?? rows[0]?.closureId ?? null);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No fue posible cargar los cierres diarios.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadClosures();
  }, [loadClosures]);

  const filteredClosures = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return closures;
    return closures.filter((closure) =>
      [closure.sellerName, closure.routeLabel, statusLabels[closure.status]]
        .join(' ')
        .toLowerCase()
        .includes(normalized),
    );
  }, [closures, query]);

  const selectedClosure = useMemo(
    () => closures.find((closure) => closure.closureId === selectedId) ?? filteredClosures[0] ?? null,
    [closures, filteredClosures, selectedId],
  );

  useEffect(() => {
    if (!selectedClosure) return;
    setCashReceived(String(selectedClosure.money.receivedCash));
    setJustificationReason(selectedClosure.justification?.reason ?? '');
    setJustificationNotes(selectedClosure.justification?.observations ?? '');
  }, [selectedClosure?.closureId]);

  const receivedCashNumber = Number(cashReceived || 0);
  const liveCashDifference = selectedClosure ? receivedCashNumber - selectedClosure.money.expectedCash : 0;
  const hasDifferences = Boolean(selectedClosure && (selectedClosure.differences.length > 0 || liveCashDifference !== 0));
  const canSaveClosure =
    Boolean(selectedClosure) &&
    canClose &&
    !saving &&
    selectedClosure?.status !== 'closed' &&
    (!hasDifferences || (justificationReason.trim().length > 0 && justificationNotes.trim().length > 0));

  async function authorizeClosure() {
    if (!selectedClosure || !user?.id) return;

    setSaving(true);
    setMessage(null);
    try {
      const closed = await closeDailyClosure({
        closureId: selectedClosure.closureId,
        supervisorId: user.id,
        supervisorName: profile?.full_name || profile?.display_name || user.email || 'Supervisor',
        receivedCash: receivedCashNumber,
        justification: hasDifferences
          ? {
              reason: justificationReason,
              observations: justificationNotes,
            }
          : undefined,
      });
      setMessage(`Cierre autorizado para ${closed.sellerName}. La liquidacion quedo bloqueada.`);
      await loadClosures();
      setSelectedId(closed.closureId);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No fue posible autorizar el cierre.');
    } finally {
      setSaving(false);
    }
  }

  if (!canClose) {
    return (
      <div className="page">
        <p className="section-kicker">CIERRE OPERATIVO</p>
        <section style={cardStyle}>
          <h2 style={{ marginTop: 0 }}>Acceso restringido</h2>
          <p style={mutedTextStyle}>Solo Administrador o Supervisor pueden revisar la liquidacion diaria.</p>
        </section>
      </div>
    );
  }

  return (
    <div className="page">
      <p className="section-kicker">CIERRE OPERATIVO</p>
      <div style={headerStyle}>
        <div>
          <h2 style={{ margin: 0 }}>Liquidacion inteligente</h2>
          <p style={mutedTextStyle}>Valida mercancia, dinero, documentos e inconsistencias antes de cerrar el dia.</p>
        </div>
        <button type="button" onClick={() => void loadClosures()} disabled={loading} style={secondaryButtonStyle}>
          <RefreshCw size={18} />
          Actualizar
        </button>
      </div>

      {message ? <section style={{ ...cardStyle, borderColor: '#bfdbfe', background: '#eff6ff', color: '#1e3a8a' }}>{message}</section> : null}

      <section style={cardStyle}>
        <div style={toolbarStyle}>
          <label style={searchStyle}>
            <Search size={18} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Buscar vendedor, ruta o estado..."
              style={searchInputStyle}
            />
          </label>
          <StatusCount label="Pendientes" count={closures.filter((closure) => closure.status === 'pending_closure').length} />
          <StatusCount label="Diferencias" count={closures.filter((closure) => closure.status === 'with_differences').length} />
          <StatusCount label="Listos" count={closures.filter((closure) => closure.status === 'ready_to_close').length} />
          <StatusCount label="Cerrados" count={closures.filter((closure) => closure.status === 'closed').length} />
        </div>
      </section>

      <div style={layoutStyle}>
        <section style={cardStyle}>
          <h3 style={{ marginTop: 0 }}>Vendedores con ruta finalizada</h3>
          {loading ? <p style={mutedTextStyle}>Cargando cierres...</p> : null}
          {!loading && filteredClosures.length === 0 ? <p style={mutedTextStyle}>No hay rutas finalizadas para cierre operativo.</p> : null}
          <div style={listStyle}>
            {filteredClosures.map((closure) => (
              <button
                key={closure.closureId}
                type="button"
                onClick={() => setSelectedId(closure.closureId)}
                style={{
                  ...closureListButtonStyle,
                  borderColor: selectedClosure?.closureId === closure.closureId ? '#2563eb' : '#e2e8f0',
                  background: selectedClosure?.closureId === closure.closureId ? '#eff6ff' : '#ffffff',
                }}
              >
                <span>
                  <strong>{closure.sellerName}</strong>
                  <small style={smallTextStyle}>{closure.routeLabel}</small>
                </span>
                <StatusBadge status={closure.status} />
              </button>
            ))}
          </div>
        </section>

        <section style={{ display: 'grid', gap: '14px' }}>
          {!selectedClosure ? (
            <section style={cardStyle}>
              <p style={mutedTextStyle}>Selecciona un cierre para revisar la liquidacion.</p>
            </section>
          ) : (
            <>
              <section style={cardStyle}>
                <div style={detailHeaderStyle}>
                  <div>
                    <h3 style={{ margin: 0 }}>{selectedClosure.routeLabel}</h3>
                    <p style={mutedTextStyle}>{selectedClosure.sellerName} / Finalizada: {formatDateTime(selectedClosure.finishedAt)}</p>
                  </div>
                  <StatusBadge status={selectedClosure.status} />
                </div>
                <div style={metricGridStyle}>
                  <Metric icon={<UserCheck size={19} />} label="Tiendas" value={`${selectedClosure.visits.visited}/${selectedClosure.visits.assigned}`} />
                  <Metric icon={<PackageCheck size={19} />} label="Mercancia" value={`${selectedClosure.merchandise.reconciliationPercent}%`} />
                  <Metric icon={<Wallet size={19} />} label="Dinero" value={`${selectedClosure.money.reconciliationPercent}%`} />
                  <Metric icon={<FileText size={19} />} label="Documentos" value={`${selectedClosure.documents.reconciliationPercent}%`} />
                  <Metric icon={<ShieldCheck size={19} />} label="Conciliacion" value={`${selectedClosure.totals.overallReconciliationPercent}%`} />
                </div>
              </section>

              <section style={cardStyle}>
                <SectionTitle icon={<PackageCheck size={20} />} title="Validacion de mercancia" />
                <div style={metricGridStyle}>
                  <Metric label="Carga entregada" value={sumQuantity(selectedClosure.merchandise.loadDelivered)} />
                  <Metric label="Piezas vendidas" value={selectedClosure.totals.piecesSold} />
                  <Metric label="Cambios entregados" value={selectedClosure.totals.changedDelivered} />
                  <Metric label="Cambios recibidos" value={selectedClosure.totals.changedReceived} />
                  <Metric label="Diferencia piezas" value={selectedClosure.totals.inventoryDifferenceUnits} />
                  <Metric label="Valor diferencia" value={formatMoney(selectedClosure.totals.inventoryDifferenceValue)} />
                </div>
                <QuantityColumns closure={selectedClosure} />
                <DifferenceList differences={selectedClosure.merchandise.differences} emptyText="La mercancia coincide con la operacion registrada." />
              </section>

              <section style={cardStyle}>
                <SectionTitle icon={<Wallet size={20} />} title="Validacion de dinero" />
                <div style={moneyGridStyle}>
                  <Metric label="Efectivo esperado" value={formatMoney(selectedClosure.money.expectedCash)} />
                  <Metric label="Cobros registrados" value={formatMoney(selectedClosure.money.registeredPayments)} />
                  <Metric label="Creditos / pendiente" value={formatMoney(selectedClosure.money.credits + selectedClosure.money.pendingCollections)} />
                  <label style={inputCardStyle}>
                    <span style={smallTextStyle}>Dinero recibido por supervisor</span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={cashReceived}
                      onChange={(event) => setCashReceived(event.target.value)}
                      disabled={selectedClosure.status === 'closed'}
                      style={moneyInputStyle}
                    />
                  </label>
                  <Metric label="Diferencia" value={formatSignedMoney(liveCashDifference)} tone={liveCashDifference === 0 ? 'success' : 'danger'} />
                </div>
              </section>

              <section style={cardStyle}>
                <SectionTitle icon={<FileText size={20} />} title="Documentos comerciales" />
                <div style={metricGridStyle}>
                  <Metric label="Remisiones" value={selectedClosure.documents.remissions} />
                  <Metric label="Recibos" value={selectedClosure.documents.receipts} />
                  <Metric label="Remisiones faltantes" value={selectedClosure.documents.missingRemissions} />
                  <Metric label="Recibos faltantes" value={selectedClosure.documents.missingReceipts} />
                </div>
                <DifferenceList
                  differences={selectedClosure.differences.filter((difference) => difference.type === 'documents' || difference.type === 'operation')}
                  emptyText="Documentos y estado operativo sin bloqueos detectados."
                />
              </section>

              <section style={cardStyle}>
                <SectionTitle icon={<AlertTriangle size={20} />} title="Investigacion automatica" />
                {selectedClosure.investigations.length === 0 ? (
                  <p style={mutedTextStyle}>No se detectaron causas probables de diferencia.</p>
                ) : (
                  <div style={listStyle}>
                    {selectedClosure.investigations.map((item, index) => (
                      <div key={`${item.cause}-${index}`} style={{ ...noticeStyle, borderColor: getSeverityColor(item.severity), background: getSeverityBackground(item.severity) }}>
                        <strong>{item.cause}</strong>
                        <span style={smallTextStyle}>{item.evidence}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {hasDifferences ? (
                <section style={{ ...cardStyle, borderColor: '#facc15', background: '#fffbeb' }}>
                  <SectionTitle icon={<ClipboardCheck size={20} />} title="Justificacion obligatoria" />
                  <div style={formGridStyle}>
                    <label style={fieldStyle}>
                      <span>Motivo</span>
                      <input
                        value={justificationReason}
                        onChange={(event) => setJustificationReason(event.target.value)}
                        disabled={selectedClosure.status === 'closed'}
                        placeholder="Faltante, sobrante, documento pendiente..."
                        style={textInputStyle}
                      />
                    </label>
                    <label style={fieldStyle}>
                      <span>Observaciones</span>
                      <textarea
                        value={justificationNotes}
                        onChange={(event) => setJustificationNotes(event.target.value)}
                        disabled={selectedClosure.status === 'closed'}
                        placeholder="Describe la revision realizada y el acuerdo con el vendedor."
                        rows={4}
                        style={textareaStyle}
                      />
                    </label>
                  </div>
                </section>
              ) : null}

              {selectedClosure.justification ? (
                <section style={{ ...cardStyle, background: '#f8fafc' }}>
                  <SectionTitle icon={<ShieldCheck size={20} />} title="Trazabilidad del cierre" />
                  <p style={mutedTextStyle}>
                    Justificado por {selectedClosure.justification.userName} el {formatDateTime(selectedClosure.justification.createdAt)}.
                  </p>
                  <p style={{ marginBottom: 0 }}>{selectedClosure.justification.reason}: {selectedClosure.justification.observations}</p>
                </section>
              ) : null}

              <button type="button" onClick={() => void authorizeClosure()} disabled={!canSaveClosure} style={{ ...primaryButtonStyle, ...(canSaveClosure ? {} : disabledButtonStyle) }}>
                <CheckCircle2 size={20} />
                {selectedClosure.status === 'closed' ? 'CIERRE AUTORIZADO' : saving ? 'AUTORIZANDO...' : 'AUTORIZAR CIERRE'}
              </button>
            </>
          )}
        </section>
      </div>
    </div>
  );
}

function StatusCount({ label, count }: { label: string; count: number }) {
  return (
    <div style={countStyle}>
      <span style={smallTextStyle}>{label}</span>
      <strong>{count}</strong>
    </div>
  );
}

function StatusBadge({ status }: { status: DailyClosureCandidate['status'] }) {
  const colors = statusColors[status];
  return <span style={{ ...badgeStyle, ...colors }}>{statusLabels[status]}</span>;
}

function SectionTitle({ icon, title }: { icon: ReactNode; title: string }) {
  return (
    <h3 style={{ marginTop: 0, display: 'flex', gap: '8px', alignItems: 'center' }}>
      {icon}
      {title}
    </h3>
  );
}

function Metric({ icon, label, value, tone = 'neutral' }: { icon?: ReactNode; label: string; value: string | number; tone?: 'neutral' | 'success' | 'danger' }) {
  const color = tone === 'success' ? '#166534' : tone === 'danger' ? '#991b1b' : '#0f172a';
  return (
    <div style={metricStyle}>
      <span style={{ ...smallTextStyle, display: 'inline-flex', alignItems: 'center', gap: '6px' }}>{icon}{label}</span>
      <strong style={{ color, fontSize: '19px' }}>{value}</strong>
    </div>
  );
}

function QuantityColumns({ closure }: { closure: DailyClosureCandidate }) {
  return (
    <div style={columnsStyle}>
      <QuantityList title="Carga" rows={closure.merchandise.loadDelivered} />
      <QuantityList title="Ventas" rows={closure.merchandise.sold} />
      <QuantityList title="Cambios entregados" rows={closure.merchandise.changesDelivered} />
      <QuantityList title="Cambios recibidos" rows={closure.merchandise.changesReceived} />
      <QuantityList title="Existencia final" rows={closure.merchandise.finalStock} />
    </div>
  );
}

function QuantityList({ title, rows }: { title: string; rows: ProductQuantitySummary[] }) {
  return (
    <div style={miniPanelStyle}>
      <strong>{title}</strong>
      {rows.length === 0 ? (
        <span style={smallTextStyle}>Sin registros</span>
      ) : (
        rows.map((row) => (
          <span key={row.productId} style={rowStyle}>
            <span>{row.productName}</span>
            <strong>{row.quantity}</strong>
          </span>
        ))
      )}
    </div>
  );
}

function DifferenceList({ differences, emptyText }: { differences: DailyClosureDifference[]; emptyText: string }) {
  if (differences.length === 0) return <p style={mutedTextStyle}>{emptyText}</p>;

  return (
    <div style={{ ...listStyle, marginTop: '12px' }}>
      {differences.map((difference, index) => (
        <div key={`${difference.code}-${difference.productId ?? index}`} style={differenceStyle}>
          <strong>{difference.message}</strong>
          <span style={smallTextStyle}>
            {difference.productName ? `${difference.productName} / ` : ''}
            {typeof difference.quantityDifference === 'number' ? `Dif. piezas: ${formatSignedNumber(difference.quantityDifference)} ` : ''}
            {typeof difference.amountDifference === 'number' ? `Dif. dinero: ${formatSignedMoney(difference.amountDifference)} ` : ''}
            {typeof difference.estimatedValue === 'number' ? `Valor aprox.: ${formatMoney(difference.estimatedValue)}` : ''}
          </span>
        </div>
      ))}
    </div>
  );
}

function sumQuantity(rows: ProductQuantitySummary[]) {
  return rows.reduce((total, row) => total + row.quantity, 0);
}

function getSeverityColor(severity: 'high' | 'medium' | 'low') {
  if (severity === 'high') return '#fecaca';
  if (severity === 'medium') return '#fde68a';
  return '#bfdbfe';
}

function getSeverityBackground(severity: 'high' | 'medium' | 'low') {
  if (severity === 'high') return '#fef2f2';
  if (severity === 'medium') return '#fffbeb';
  return '#eff6ff';
}

function formatDateTime(value: string | null) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' });
}

function formatMoney(value: number) {
  return value.toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });
}

function formatSignedMoney(value: number) {
  if (value === 0) return formatMoney(0);
  return `${value > 0 ? '+' : '-'}${formatMoney(Math.abs(value))}`;
}

function formatSignedNumber(value: number) {
  if (value === 0) return '0';
  return `${value > 0 ? '+' : ''}${value}`;
}

const cardStyle = {
  background: '#ffffff',
  border: '1px solid #e5e7eb',
  borderRadius: '8px',
  padding: '16px',
  boxShadow: '0 1px 2px rgb(15 23 42 / 4%)',
} satisfies CSSProperties;

const mutedTextStyle = {
  color: '#64748b',
  margin: '6px 0 0',
} satisfies CSSProperties;

const smallTextStyle = {
  color: '#64748b',
  fontSize: '13px',
} satisfies CSSProperties;

const headerStyle = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'flex-start',
  gap: '14px',
} satisfies CSSProperties;

const toolbarStyle = {
  display: 'grid',
  gridTemplateColumns: 'minmax(230px, 1fr) repeat(4, minmax(95px, auto))',
  gap: '10px',
  alignItems: 'stretch',
} satisfies CSSProperties;

const searchStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  minHeight: '42px',
  border: '1px solid #cbd5e1',
  borderRadius: '8px',
  padding: '0 12px',
} satisfies CSSProperties;

const searchInputStyle = {
  width: '100%',
  minWidth: 0,
  border: 0,
  outline: 0,
  font: 'inherit',
} satisfies CSSProperties;

const layoutStyle = {
  display: 'grid',
  gridTemplateColumns: 'minmax(260px, 0.75fr) minmax(0, 1.65fr)',
  gap: '14px',
  alignItems: 'start',
} satisfies CSSProperties;

const listStyle = {
  display: 'grid',
  gap: '10px',
} satisfies CSSProperties;

const closureListButtonStyle = {
  width: '100%',
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: '10px',
  textAlign: 'left',
  border: '1px solid',
  borderRadius: '8px',
  padding: '12px',
  color: '#0f172a',
  cursor: 'pointer',
} satisfies CSSProperties;

const badgeStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  border: '1px solid',
  borderRadius: '999px',
  padding: '6px 10px',
  fontSize: '12px',
  fontWeight: 800,
  whiteSpace: 'nowrap',
} satisfies CSSProperties;

const countStyle = {
  display: 'grid',
  placeItems: 'center',
  minHeight: '42px',
  background: '#f8fafc',
  border: '1px solid #e2e8f0',
  borderRadius: '8px',
  padding: '4px 10px',
} satisfies CSSProperties;

const detailHeaderStyle = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'flex-start',
  gap: '12px',
} satisfies CSSProperties;

const metricGridStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 135px), 1fr))',
  gap: '10px',
  marginTop: '12px',
} satisfies CSSProperties;

const metricStyle = {
  display: 'grid',
  gap: '5px',
  background: '#f8fafc',
  border: '1px solid #e2e8f0',
  borderRadius: '8px',
  padding: '10px',
} satisfies CSSProperties;

const columnsStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 160px), 1fr))',
  gap: '10px',
  marginTop: '12px',
} satisfies CSSProperties;

const miniPanelStyle = {
  display: 'grid',
  gap: '7px',
  alignContent: 'start',
  background: '#f8fafc',
  border: '1px solid #e2e8f0',
  borderRadius: '8px',
  padding: '10px',
} satisfies CSSProperties;

const rowStyle = {
  display: 'flex',
  justifyContent: 'space-between',
  gap: '8px',
  borderBottom: '1px solid #e5e7eb',
  paddingBottom: '5px',
  fontSize: '13px',
} satisfies CSSProperties;

const moneyGridStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 160px), 1fr))',
  gap: '10px',
  marginTop: '12px',
} satisfies CSSProperties;

const inputCardStyle = {
  display: 'grid',
  gap: '6px',
  background: '#ffffff',
  border: '1px solid #cbd5e1',
  borderRadius: '8px',
  padding: '10px',
} satisfies CSSProperties;

const moneyInputStyle = {
  width: '100%',
  minHeight: '36px',
  boxSizing: 'border-box',
  border: '1px solid #cbd5e1',
  borderRadius: '8px',
  padding: '0 10px',
  font: 'inherit',
  fontWeight: 800,
} satisfies CSSProperties;

const differenceStyle = {
  display: 'grid',
  gap: '4px',
  border: '1px solid #fecaca',
  borderRadius: '8px',
  padding: '10px',
  background: '#fef2f2',
  color: '#7f1d1d',
} satisfies CSSProperties;

const noticeStyle = {
  display: 'grid',
  gap: '4px',
  border: '1px solid',
  borderRadius: '8px',
  padding: '10px',
} satisfies CSSProperties;

const formGridStyle = {
  display: 'grid',
  gap: '10px',
} satisfies CSSProperties;

const fieldStyle = {
  display: 'grid',
  gap: '6px',
  fontWeight: 700,
} satisfies CSSProperties;

const textInputStyle = {
  minHeight: '40px',
  border: '1px solid #cbd5e1',
  borderRadius: '8px',
  padding: '0 10px',
  font: 'inherit',
} satisfies CSSProperties;

const textareaStyle = {
  border: '1px solid #cbd5e1',
  borderRadius: '8px',
  padding: '10px',
  font: 'inherit',
  resize: 'vertical',
} satisfies CSSProperties;

const primaryButtonStyle = {
  width: '100%',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: '8px',
  minHeight: '52px',
  border: 0,
  borderRadius: '8px',
  background: '#166534',
  color: '#ffffff',
  fontWeight: 900,
  cursor: 'pointer',
} satisfies CSSProperties;

const secondaryButtonStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: '8px',
  minHeight: '40px',
  border: '1px solid #cbd5e1',
  borderRadius: '8px',
  background: '#ffffff',
  color: '#0f172a',
  padding: '0 12px',
  fontWeight: 800,
} satisfies CSSProperties;

const disabledButtonStyle = {
  background: '#94a3b8',
  cursor: 'not-allowed',
  opacity: 0.75,
} satisfies CSSProperties;
