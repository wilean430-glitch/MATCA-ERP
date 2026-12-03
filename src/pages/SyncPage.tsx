import {DenuePendingStatus} from '@/features/denue/DenueSyncBridge';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { AlertTriangle, CheckCircle2, Clock, Database, Download, RefreshCw, RotateCcw, ShieldCheck, Upload, Wifi, WifiOff, X } from 'lucide-react';
import { classifySyncError, retrySyncRecord } from '@/lib/offline/sync-engine';
import { getUnifiedSyncStats as getSyncQueueStats } from '@/lib/offline/unifiedSyncStats';
import { getIsUnifiedSyncRunning, runSyncCycle } from '@/lib/offline/syncCoordinator';
import type { SyncQueueRecord } from '@/lib/offline/offlineTypes';
import { getSyncRecordStatusLabel, getSyncRecordTitle, isOperationalSyncRecord, summarizeSyncHealth } from '@/lib/offline/syncHealth';
import { APP_RELEASE } from '@/lib/pwa/registerPwa';
import { useAuth } from '@/app/providers/AuthProvider';
import { getSharedRefreshState } from '@/lib/offline/sharedRefresh';
import { syncStartFeedback } from '@/lib/offline/syncRunFeedback';
import { createRecoveryBackup, inspectRecoveryBackup, restoreRecoveryBackup, type RecoveryBackup } from '@/lib/offline/localRecovery';
import { getLocalStorageHealth } from '@/lib/offline/localStorageHealth';
import { LocalDeviceHealth } from '@/components/feedback/LocalDeviceHealth';
import { withLocalReadDeadline } from '@/lib/offline/localReadDeadline';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';

type SyncStats = Awaited<ReturnType<typeof getSyncQueueStats>>;

export function SyncPage() {
  const { user, roles } = useAuth();
  const [storedDownloadState, setDownloadState] = useState(getSharedRefreshState);
  const downloadState = storedDownloadState.userId === user?.id ? storedDownloadState
    : { userId: user?.id ?? null, running: false, lastSuccessAt: null, error: null, warnings: [] };
  const [stats, setStats] = useState<SyncStats | null>(null);
  const [statsError, setStatsError] = useState('');
  const statsRead = useRef<Promise<void> | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [selectedRecord, setSelectedRecord] = useState<SyncQueueRecord | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [messageWarning, setMessageWarning] = useState(false);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [backupPreview, setBackupPreview] = useState<{ backup: RecoveryBackup; summary: Awaited<ReturnType<typeof inspectRecoveryBackup>> } | null>(null);
  const [storageHealth, setStorageHealth] = useState<Awaited<ReturnType<typeof getLocalStorageHealth>> | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const actionBusy = useRef(false);

  useEffect(() => {
    const read = () => { void getLocalStorageHealth().then(setStorageHealth).catch(() => setStorageHealth(null)); };
    read(); window.addEventListener('offline-storage-status',read);
    return () => window.removeEventListener('offline-storage-status',read);
  }, []);

  const refresh = useCallback(async () => {
    setOnline(navigator.onLine);
    setSyncing(actionBusy.current || getIsUnifiedSyncRunning());
    setDownloadState(getSharedRefreshState());
    if (statsRead.current) return statsRead.current;
    const identity = getSyncIdentity();
    const read = (async () => {
      try {
        const next = await withLocalReadDeadline(getSyncQueueStats());
        assertSyncIdentity(identity);
        setStats(next); setStatsError('');
      } catch (error) {
        if (getSyncIdentity().generation === identity.generation) {
          setStatsError(error instanceof Error ? error.message : 'No se pudo leer el estado local.');
        }
      }
    })();
    statsRead.current = read;
    try { await read; } finally { if (statsRead.current === read) statsRead.current = null; }
  }, []);

  useEffect(() => {
    const refreshFromEvent = () => {
      void refresh();
    };

    window.addEventListener('online', refreshFromEvent);
    window.addEventListener('offline', refreshFromEvent);
    window.addEventListener('offline-sync-finished', refreshFromEvent);
    window.addEventListener('offline-refresh-status', refreshFromEvent);
    window.addEventListener('offline-cycle-status', refreshFromEvent);
    void refresh();
    const timer = window.setInterval(refreshFromEvent, 3000);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', refreshFromEvent);
      window.removeEventListener('offline', refreshFromEvent);
      window.removeEventListener('offline-sync-finished', refreshFromEvent);
      window.removeEventListener('offline-refresh-status', refreshFromEvent);
      window.removeEventListener('offline-cycle-status', refreshFromEvent);
    };
  }, [refresh]);

  async function syncNow(errorsOnly = false) {
    if (actionBusy.current || getIsUnifiedSyncRunning()) return;
    actionBusy.current = true;

    setMessage(null);
    setSyncing(true);
    try {
      const result = await runSyncCycle(user?.id ?? '', { retryErrors: true, errorsOnly,
        includeTeam: roles.includes('Administrador') || roles.includes('Supervisor'),
        includePlanning: roles.includes('Administrador') || roles.includes('Produccion') });
      const downloaded = result.download;
      const next = await getSyncQueueStats();
      const remaining = next.pending + next.errors;
      setMessageWarning(!result.complete || remaining > 0);
      setMessage(!result.started
        ? syncStartFeedback(result)
        : remaining > 0
          ? `${result.uploaded ?? 0} movimientos subidos. Quedan ${remaining} por sincronizar; los datos siguen guardados en este equipo.`
          : !result.complete || downloaded?.error || downloaded?.warnings.length
            ? 'Envios confirmados. La descarga tiene avisos pendientes de revision.'
            : 'Envios confirmados y datos compartidos actualizados.');
    } catch (error) {
      setMessageWarning(true);
      setMessage(`No se completo la sincronizacion: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      actionBusy.current = false;
      setSyncing(false);
      await refresh().catch(() => {});
    }
  }

  async function retryRecord(record: SyncQueueRecord) {
    if (actionBusy.current || getIsUnifiedSyncRunning()) return;
    actionBusy.current = true;

    setMessage(null);
    setSyncing(true);
    try {
      await retrySyncRecord(record);
      const result = await runSyncCycle(user?.id ?? '', {
        includeTeam: roles.includes('Administrador') || roles.includes('Supervisor'),
        includePlanning: roles.includes('Administrador') || roles.includes('Produccion') });
      const latest = record.id ? (await getSyncQueueStats()).records.find(row => row.id === record.id) : null;
      setMessageWarning(!result.started || latest?.status !== 'synced');
      setMessage(!result.started ? syncStartFeedback(result) : latest?.status === 'synced'
        ? 'Movimiento confirmado en el servidor.' : 'El movimiento sigue guardado y pendiente de confirmacion. Revisa su detalle.');
    } catch (error) {
      setMessageWarning(true);
      setMessage(`No se completo el reintento: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      actionBusy.current = false;
      setSyncing(false);
      await refresh().catch(() => {});
    }
  }

  async function downloadBackup() {
    setRecoveryBusy(true);
    try {
      const backup = await createRecoveryBackup(APP_RELEASE);
      const blob = new Blob([JSON.stringify(backup)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url; link.download = `matca-respaldo-${backup.userId}-${new Date().toISOString().slice(0, 10)}.json`;
      try { link.click(); } finally { window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
      setMessageWarning(false); setMessage('Respaldo preparado con movimientos, capturas y contexto de esta cuenta. El archivo contiene informacion comercial.');
    } catch (error) { setMessageWarning(true); setMessage(error instanceof Error ? error.message : String(error)); }
    finally { setRecoveryBusy(false); }
  }

  async function previewBackup(file: File) {
    setRecoveryBusy(true); setBackupPreview(null);
    try {
      if (file.size > 25 * 1024 * 1024) throw new Error('El respaldo supera el limite de 25 MB. Conserva el archivo para revision.');
      const backup = JSON.parse(await file.text()) as RecoveryBackup;
      const summary = await inspectRecoveryBackup(backup);
      setBackupPreview({ backup, summary });
      setMessage(null);
    } catch (error) { setMessageWarning(true); setMessage(error instanceof Error ? error.message : String(error)); }
    finally { setRecoveryBusy(false); if (fileInput.current) fileInput.current.value = ''; }
  }

  async function recoverBackup() {
    if (!backupPreview || recoveryBusy || actionBusy.current || getIsUnifiedSyncRunning()) return;
    setRecoveryBusy(true);
    try {
      const result = await restoreRecoveryBackup(backupPreview.backup);
      setBackupPreview(null); setMessageWarning(false);
      setMessage(`Recuperacion completa: ${result.added} registros agregados. Los envios recuperados requieren revision antes de sincronizar; no se sobrescribieron datos.`);
      await refresh();
    } catch (error) { setMessageWarning(true); setMessage(error instanceof Error ? error.message : String(error)); }
    finally { setRecoveryBusy(false); }
  }

  async function protectStorage() {
    try { setStorageHealth(await getLocalStorageHealth(true)); }
    catch { setMessageWarning(true); setMessage('No se pudo confirmar la proteccion del navegador. Los datos no se borraron.'); }
  }

  const records = stats?.records ?? [];
  const activeRecords = records.filter((record) => record.status !== 'synced');
  const errorRecords = activeRecords.filter((record) => record.status === 'error');
  const pendingRecords = activeRecords.filter((record) => record.status !== 'error');
  const health = useMemo(() => {
    const base = summarizeSyncHealth(records, online), extra = stats?.supplemental;
    if (!extra || !extra.pending && !extra.errors) return base;
    return { ...base, severity: extra.errors ? 'error' as const : base.severity === 'ready' ? 'pending' as const : base.severity,
      title: 'Recorridos extra por confirmar',
      description: 'Los resultados y primeras ventas pendientes también cuentan. Se conservan hasta recibir confirmación del servidor.',
      pending: base.pending + extra.pending, errors: base.errors + extra.errors };
  }, [online, records, stats?.supplemental]);
  const lastSync = !stats ? 'Por confirmar' : stats.lastSyncAt ? formatDateTime(stats.lastSyncAt) : 'Sin envios';

  return (
    <main className="sync-page" style={styles.page}><DenuePendingStatus />
      <header style={styles.header}>
        <div style={{ flex: '1 1 260px', minWidth: 0 }}>
          <p style={styles.kicker}>SINCRONIZACION</p>
          <h1 style={styles.title}>Estado local</h1>
          <p style={styles.subtitle}>Revisa que la informacion guardada en este equipo suba correctamente al servidor.</p>
          <p style={styles.recordMeta}>Version {APP_RELEASE} · {window.location.host}</p>
          <LocalDeviceHealth userId={user?.id} />
        </div>
        <button type="button" onClick={() => void refresh()} style={styles.secondaryButton}>
          <RefreshCw size={22} />
          Actualizar
        </button>
      </header>

      <section className="sync-hero" style={{ ...styles.hero, ...(stats && !statsError ? heroTone[health.severity] : {}) }}>
        <div style={styles.heroIcon}>{online ? <Wifi size={34} /> : <WifiOff size={34} />}</div>
        <div style={{ flex: '1 1 240px', minWidth: 0 }}>
          <p style={styles.kicker}>{online ? 'CONEXION DISPONIBLE' : 'SIN INTERNET'}</p>
          <h2 style={styles.heroTitle}>{statsError ? 'Lectura local pendiente' : !stats ? 'Leyendo estado local...' : health.title}</h2>
          <p style={styles.heroText}>{statsError || (!stats ? 'Los contadores aun no estan confirmados.' : health.description)}</p>
        </div>
      </section>

      {message ? (
        <section role="status" style={messageWarning ? { ...styles.messageBox, background: '#fff7ed', color: '#9a3412', borderColor: '#fed7aa' } : styles.messageBox}>
          {messageWarning ? <AlertTriangle size={21} /> : <CheckCircle2 size={21} />}
          {message}
        </section>
      ) : null}
      {(downloadState.error || downloadState.warnings.length > 0) && <section role="status" style={styles.errorText}>
        <strong>Descarga pendiente de revision</strong>
        {downloadState.error && <p>{downloadState.error}</p>}
        {downloadState.warnings.map(warning => <p key={warning}>{warning}</p>)}
      </section>}
      {!!stats?.otherAccounts && <p role="status">Hay {stats.otherAccounts} movimientos de otra cuenta conservados en este equipo. Se enviaran al iniciar sesion con su cuenta.</p>}
      <p style={styles.recordMeta}>Ultima descarga: {downloadState.lastSuccessAt ? formatDateTime(downloadState.lastSuccessAt) : 'Aun no confirmada'}</p>

      <section className="sync-metrics" style={styles.metricGrid}>
        <Metric icon={<Clock size={21} />} label="Pendientes" value={stats ? health.pending + health.waiting + health.syncing : 'Por confirmar'} />
        <Metric icon={<AlertTriangle size={21} />} label="Errores" value={stats ? health.errors : 'Por confirmar'} tone={health.errors > 0 ? 'red' : 'green'} />
        <Metric icon={<Database size={21} />} label="Sincronizados" value={stats?.synced ?? 'Por confirmar'} tone="green" />
        <Metric icon={<RefreshCw size={21} />} label="Ultima sincronizacion" value={lastSync} />
      </section>

      <section style={styles.actionsBar}>
        <button type="button" onClick={() => void syncNow(false)} disabled={!online || syncing || recoveryBusy} style={styles.primaryButton}>
          <RefreshCw size={22} />
          {syncing ? 'Sincronizando...' : 'Sincronizar ahora'}
        </button>
        <button type="button" onClick={() => void syncNow(true)} disabled={!online || syncing || recoveryBusy || errorRecords.length === 0} style={styles.secondaryButton}>
          <RotateCcw size={22} />
          Reintentar errores
        </button>
        <button type="button" disabled={recoveryBusy} onClick={() => void downloadBackup()} style={styles.secondaryButton}><Download size={22} />Descargar respaldo</button>
        <button type="button" disabled={recoveryBusy || syncing} onClick={() => fileInput.current?.click()} style={styles.secondaryButton}><Upload size={22} />Recuperar respaldo</button>
        <input ref={fileInput} type="file" accept=".json,application/json" hidden aria-label="Archivo de respaldo" onChange={event => { const file = event.currentTarget.files?.[0]; if (file) void previewBackup(file); }} />
      </section>

      {backupPreview && <section style={styles.explainBox} aria-label="Confirmar recuperacion">
        <strong>Respaldo del {formatDateTime(backupPreview.summary.exportedAt)}</strong>
        <p>{backupPreview.summary.added} registros por agregar; {backupPreview.summary.pending} envios pendientes. Los datos existentes no se reemplazan.</p>
        {backupPreview.summary.legacyDocuments > 0 && <p role="status">{backupPreview.summary.legacyDocuments} documentos antiguos quedaran archivados para revision, sin aplicarse a inventario.</p>}
        <div style={styles.actionsBar}>
          <button type="button" disabled={recoveryBusy || syncing} onClick={() => void recoverBackup()} style={styles.primaryButton}><Upload size={20} />Confirmar recuperacion</button>
          <button type="button" disabled={recoveryBusy} onClick={() => setBackupPreview(null)} style={styles.secondaryButton}><X size={20} />Cancelar</button>
        </div>
      </section>}
      <section style={styles.explainBox} aria-label="Estado del almacenamiento">
        <strong>{storageHealth?.persistent === true ? 'Almacenamiento protegido por el navegador' : storageHealth?.persistent === false ? 'Almacenamiento sin proteccion persistente' : 'Proteccion de almacenamiento no confirmada'}</strong>
        {storageHealth?.warning && <p role="alert">Queda poco espacio disponible. Sincroniza y conserva un respaldo.</p>}
        {storageHealth?.persistent !== true && <button type="button" onClick={() => void protectStorage()} style={styles.secondaryButton}><ShieldCheck size={20} />Proteger almacenamiento</button>}
      </section>

      <section className="sync-content" style={styles.contentGrid}>
        <Panel title="Pendientes por subir" count={stats ? pendingRecords.length + stats.supplemental.pending : undefined}>
          {pendingRecords.length === 0 ? (
            <EmptyState text={!stats ? 'Lectura local pendiente.' : stats.supplemental.pending ? `${stats.supplemental.pending===1?'El pendiente corresponde a un recorrido extra.':`Los ${stats.supplemental.pending} pendientes corresponden a recorridos extra.`} Consulta el aviso de resultados y primeras ventas de arriba.` : 'No hay movimientos esperando sincronizacion.'} />
          ) : (
            <RecordList records={pendingRecords.slice(0, 12)} syncing={syncing} online={online} onSelect={setSelectedRecord} onRetry={retryRecord} />
          )}
        </Panel>

        <Panel title="Requieren atencion" count={stats ? errorRecords.length + stats.supplemental.errors : undefined}>
          {errorRecords.length === 0 ? (
            <div style={stats?.supplemental.errors ? styles.errorText : styles.readyState}>
              {stats?.supplemental.errors ? <AlertTriangle size={22} /> : stats ? <CheckCircle2 size={22} /> : <Clock size={22} />}
              <span>{stats?.supplemental.errors ? 'Hay resultados de recorridos extra que necesitan revisión. Se conservaron en este dispositivo.' : stats ? 'Sin errores de sincronizacion.' : 'Lectura local pendiente.'}</span>
            </div>
          ) : (
            <RecordList records={errorRecords.slice(0, 12)} syncing={syncing} online={online} onSelect={setSelectedRecord} onRetry={retryRecord} />
          )}
        </Panel>
      </section>

      <section style={styles.explainBox}>
        <strong>Como leer esta pantalla</strong>
        <p>Los pendientes solo significan “guardado en este equipo, falta subir”. Los errores tecnicos no deben bloquear ventas, visitas o liquidaciones si la operacion esta cuadrada.</p>
      </section>

      {selectedRecord && <SyncDetailModal record={selectedRecord} onClose={() => setSelectedRecord(null)} />}
    </main>
  );
}

function RecordList({
  records,
  syncing,
  online,
  onSelect,
  onRetry,
}: {
  records: SyncQueueRecord[];
  syncing: boolean;
  online: boolean;
  onSelect: (record: SyncQueueRecord) => void;
  onRetry: (record: SyncQueueRecord) => Promise<void>;
}) {
  return (
    <div style={styles.recordList}>
      {records.map((record) => {
        const classification = classifySyncError(record.errorMessage);
        const operational = isOperationalSyncRecord(record);
        return (
          <article className="sync-record" key={record.id ?? record.localId} style={styles.recordCard}>
            <div style={styles.recordMain}>
              <div>
                <h3 style={styles.recordTitle}>{getSyncRecordTitle(record)}</h3>
                <p style={styles.recordMeta}>
                  {getSyncRecordStatusLabel(record)} · {operational ? 'Operacion' : 'Tecnico'} · {formatDateTime(record.updatedAt ?? record.createdAt)}
                </p>
              </div>
              <span style={getStatusStyle(record)}>{getSyncRecordStatusLabel(record)}</span>
            </div>
            {record.errorMessage ? (
              <p style={styles.errorText}>{classification.label}: {summarizeError(record.errorMessage)}</p>
            ) : null}
            <div style={styles.recordActions}>
              <button type="button" style={styles.smallButton} onClick={() => onSelect(record)}>
                Ver detalle
              </button>
              <button type="button" style={styles.smallButton} disabled={!online || syncing} onClick={() => void onRetry(record)}>
                Reintentar
              </button>
            </div>
          </article>
        );
      })}
    </div>
  );
}

function Panel({ title, count, children }: { title: string; count?: number; children: React.ReactNode }) {
  return (
    <section style={styles.panel}>
      <header style={styles.panelHeader}>
        <h2 style={styles.panelTitle}>{title}</h2>
        {count !== undefined ? <span style={styles.countPill}>{count}</span> : null}
      </header>
      {children}
    </section>
  );
}

function Metric({ icon, label, value, tone = 'blue' }: { icon: React.ReactNode; label: string; value: string | number; tone?: 'blue' | 'green' | 'red' }) {
  return (
    <article className="sync-metric" style={styles.metricCard}>
      <div style={{ ...styles.metricIcon, ...metricTone[tone] }}>{icon}</div>
      <div>
        <p style={styles.metricLabel}>{label}</p>
        <strong style={styles.metricValue}>{value}</strong>
      </div>
    </article>
  );
}

function EmptyState({ text }: { text: string }) {
  return <div style={styles.emptyState}>{text}</div>;
}

function SyncDetailModal({ record, onClose }: { record: SyncQueueRecord; onClose: () => void }) {
  const classification = classifySyncError(record.errorMessage);
  const detailRows: Array<[string, unknown]> = [
    ['Movimiento', getSyncRecordTitle(record)],
    ['Estado', getSyncRecordStatusLabel(record)],
    ['Tipo', isOperationalSyncRecord(record) ? 'Operacion' : 'Tecnico'],
    ['Tabla', record.tableName],
    ['Intentos', record.retryCount],
    ['Codigo', classification.code ?? '-'],
    ['Mensaje', classification.message],
    ['Detalle', classification.details ?? '-'],
  ];

  return (
    <div role="dialog" aria-modal="true" style={styles.modalBackdrop}>
      <div className="sync-modal" style={styles.modal}>
        <div style={styles.modalHeader}>
          <h3 style={styles.modalTitle}>Detalle de sincronizacion</h3>
          <button type="button" style={styles.smallButton} onClick={onClose}>
            Cerrar
          </button>
        </div>

        <div style={styles.detailGrid}>
          {detailRows.map(([label, value]) => (
            <div key={label} style={styles.detailRow}>
              <strong>{label}</strong>
              <span>{formatValue(value)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function getStatusStyle(record: SyncQueueRecord): CSSProperties {
  if (record.status === 'error') return { ...styles.statusPill, ...styles.statusRed };
  if (record.status === 'synced') return { ...styles.statusPill, ...styles.statusGreen };
  return { ...styles.statusPill, ...styles.statusAmber };
}

function summarizeError(errorMessage: unknown) {
  const classification = classifySyncError(errorMessage);
  return classification.message.length > 150 ? `${classification.message.slice(0, 150)}...` : classification.message;
}

function formatValue(value: unknown) {
  if (value === null || value === undefined) return '-';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);

  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function formatDateTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Sin fecha';
  return new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

const heroTone: Record<string, CSSProperties> = {
  ready: { background: 'linear-gradient(135deg, #ecfdf3 0%, #eff6ff 100%)', borderColor: '#bbf7d0' },
  pending: { background: 'linear-gradient(135deg, #eff6ff 0%, #f8fafc 100%)', borderColor: '#bfdbfe' },
  warning: { background: 'linear-gradient(135deg, #fffbeb 0%, #f8fafc 100%)', borderColor: '#fde68a' },
  error: { background: 'linear-gradient(135deg, #fef2f2 0%, #fff7ed 100%)', borderColor: '#fecaca' },
};

const metricTone: Record<string, CSSProperties> = {
  blue: { background: '#eff6ff', color: '#2563eb' },
  green: { background: '#ecfdf3', color: '#16a34a' },
  red: { background: '#fef2f2', color: '#b91c1c' },
};

const styles: Record<string, CSSProperties> = {
  page: { display: 'grid', gap: 18, padding: '20px 16px 32px', minWidth: 0, width: '100%' },
  header: { alignItems: 'flex-start', borderBottom: '1px solid #d8e0ea', display: 'flex', flexWrap: 'wrap', gap: 16, justifyContent: 'space-between', paddingBottom: 18 },
  kicker: { color: '#5ee7a8', fontSize: 14, fontWeight: 900, letterSpacing: 0, margin: '0 0 6px', textTransform: 'uppercase' },
  title: { color: '#06162c', fontSize: 30, lineHeight: 1.15, margin: 0 },
  subtitle: { color: '#526783', fontSize: 17, lineHeight: 1.45, margin: '8px 0 0' },
  hero: { alignItems: 'center', border: '1px solid #d8e0ea', borderRadius: 8, display: 'flex', flexWrap: 'wrap', gap: 16, padding: 18 },
  heroIcon: { alignItems: 'center', background: '#ffffff', borderRadius: 8, color: '#17365f', display: 'flex', height: 66, justifyContent: 'center', width: 66 },
  heroTitle: { color: '#06162c', fontSize: 24, lineHeight: 1.2, margin: 0 },
  heroText: { color: '#526783', fontSize: 17, lineHeight: 1.45, margin: '7px 0 0' },
  messageBox: { alignItems: 'center', background: '#ecfdf3', border: '1px solid #bbf7d0', borderRadius: 8, color: '#166534', display: 'flex', fontSize: 18, fontWeight: 800, gap: 10, padding: 16 },
  metricGrid: { display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))' },
  metricCard: { alignItems: 'flex-start', background: '#ffffff', border: '1px solid #d8e0ea', borderRadius: 8, display: 'flex', flexDirection: 'column', gap: 10, minHeight: 112, padding: 14 },
  metricIcon: { alignItems: 'center', borderRadius: 8, display: 'flex', height: 44, justifyContent: 'center', width: 44 },
  metricLabel: { color: '#526783', fontSize: 15, fontWeight: 700, margin: '0 0 5px' },
  metricValue: { color: '#06162c', fontSize: 22, lineHeight: 1.1 },
  actionsBar: { display: 'flex', flexWrap: 'wrap', gap: 12 },
  primaryButton: { alignItems: 'center', background: '#2563eb', border: '1px solid #2563eb', borderRadius: 8, color: '#ffffff', cursor: 'pointer', display: 'inline-flex', fontSize: 18, fontWeight: 900, gap: 10, minHeight: 52, padding: '0 18px' },
  secondaryButton: { alignItems: 'center', background: '#ffffff', border: '1px solid #cbd6e5', borderRadius: 8, color: '#06162c', cursor: 'pointer', display: 'inline-flex', fontSize: 18, fontWeight: 900, gap: 10, minHeight: 52, padding: '0 18px' },
  contentGrid: { display: 'grid', gap: 18, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 440px), 1fr))' },
  panel: { background: '#ffffff', border: '1px solid #d8e0ea', borderRadius: 8, minHeight: 250, padding: 20 },
  panelHeader: { alignItems: 'center', display: 'flex', justifyContent: 'space-between', marginBottom: 16 },
  panelTitle: { color: '#06162c', fontSize: 24, lineHeight: 1.1, margin: 0 },
  countPill: { alignItems: 'center', background: '#facc15', borderRadius: 999, color: '#06162c', display: 'inline-flex', fontSize: 18, fontWeight: 900, height: 36, justifyContent: 'center', minWidth: 36, padding: '0 10px' },
  recordList: { display: 'grid', gap: 10 },
  recordCard: { border: '1px solid #e3eaf3', borderRadius: 8, display: 'grid', gap: 12, padding: 16 },
  recordMain: { alignItems: 'flex-start', display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'space-between' },
  recordTitle: { color: '#06162c', fontSize: 19, lineHeight: 1.15, margin: 0 },
  recordMeta: { color: '#526783', fontSize: 15, margin: '5px 0 0' },
  statusPill: { borderRadius: 999, fontSize: 13, fontWeight: 900, padding: '6px 10px', whiteSpace: 'nowrap' },
  statusGreen: { background: '#dcfce7', color: '#15803d' },
  statusAmber: { background: '#fef3c7', color: '#b45309' },
  statusRed: { background: '#fee2e2', color: '#b91c1c' },
  errorText: { background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, color: '#991b1b', margin: 0, padding: 12, overflowWrap: 'anywhere' },
  recordActions: { display: 'flex', flexWrap: 'wrap', gap: 8 },
  smallButton: { alignItems: 'center', background: '#ffffff', border: '1px solid #cbd6e5', borderRadius: 8, color: '#06162c', cursor: 'pointer', display: 'inline-flex', fontSize: 15, fontWeight: 900, gap: 7, minHeight: 38, padding: '0 12px' },
  dangerButton: { alignItems: 'center', background: '#fff7f7', border: '1px solid #fecaca', borderRadius: 8, color: '#991b1b', cursor: 'pointer', display: 'inline-flex', fontSize: 15, fontWeight: 900, gap: 7, minHeight: 38, padding: '0 12px' },
  readyState: { alignItems: 'center', background: '#ecfdf3', border: '1px solid #bbf7d0', borderRadius: 8, color: '#166534', display: 'flex', fontSize: 18, fontWeight: 800, gap: 10, padding: 18 },
  emptyState: { alignItems: 'center', border: '1px dashed #cbd6e5', borderRadius: 8, color: '#526783', display: 'flex', fontSize: 18, justifyContent: 'center', minHeight: 150, padding: 20, textAlign: 'center' },
  explainBox: { background: '#ffffff', border: '1px solid #d8e0ea', borderRadius: 8, color: '#526783', fontSize: 17, lineHeight: 1.45, padding: 18 },
  modalBackdrop: { background: 'rgba(15,23,42,0.45)', display: 'grid', inset: 0, padding: 20, placeItems: 'center', position: 'fixed', zIndex: 50 },
  modal: { background: '#ffffff', borderRadius: 8, maxHeight: '86vh', overflow: 'auto', padding: 20, width: 'min(740px, 100%)' },
  modalHeader: { alignItems: 'center', display: 'flex', gap: 12, justifyContent: 'space-between' },
  modalTitle: { color: '#06162c', fontSize: 24, margin: 0 },
  detailGrid: { display: 'grid', gap: 8, marginTop: 18 },
  detailRow: { display: 'grid', gap: 10, gridTemplateColumns: '150px 1fr', wordBreak: 'break-word' },
};
