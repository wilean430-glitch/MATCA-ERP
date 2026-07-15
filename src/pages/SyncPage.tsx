import { useCallback, useEffect, useState } from 'react';
import { classifySyncError, discardSyncRecord, getSyncQueueStats, retrySyncRecord } from '@/lib/offline/sync-engine';
import { getIsSyncRunning, processSyncQueue, retryErroredSyncQueue } from '@/lib/offline/syncProcessor';
import { SyncQueueRecord } from '@/lib/offline/offlineTypes';

type SyncStats = Awaited<ReturnType<typeof getSyncQueueStats>>;

const panelStyle = {
  background: '#fff',
  border: '1px solid #ddd',
  borderRadius: '12px',
  padding: '18px',
  marginTop: '16px',
} satisfies React.CSSProperties;

const primaryButtonStyle = {
  padding: '12px 14px',
  border: 'none',
  borderRadius: '10px',
  background: '#2563eb',
  color: '#fff',
  fontWeight: 800,
  cursor: 'pointer',
} satisfies React.CSSProperties;

const secondaryButtonStyle = {
  padding: '12px 14px',
  border: '1px solid #cbd5e1',
  borderRadius: '10px',
  background: '#fff',
  color: '#17202a',
  fontWeight: 800,
  cursor: 'pointer',
} satisfies React.CSSProperties;

export function SyncPage() {
  const [stats, setStats] = useState<SyncStats | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [selectedRecord, setSelectedRecord] = useState<SyncQueueRecord | null>(null);

  const refresh = useCallback(async () => {
    setOnline(navigator.onLine);
    setStats(await getSyncQueueStats());
    setSyncing(getIsSyncRunning());
  }, []);

  useEffect(() => {
    const refreshFromEvent = () => {
      void refresh();
    };

    window.addEventListener('online', refreshFromEvent);
    window.addEventListener('offline', refreshFromEvent);
    window.addEventListener('offline-sync-finished', refreshFromEvent);
    void refresh();

    return () => {
      window.removeEventListener('online', refreshFromEvent);
      window.removeEventListener('offline', refreshFromEvent);
      window.removeEventListener('offline-sync-finished', refreshFromEvent);
    };
  }, [refresh]);

  async function syncNow(errorsOnly = false) {
    if (getIsSyncRunning()) return;

    setSyncing(true);
    try {
      if (errorsOnly) {
        await retryErroredSyncQueue();
      } else {
        await processSyncQueue();
      }
    } finally {
      setSyncing(false);
      await refresh();
    }
  }

  async function retryRecord(record: SyncQueueRecord) {
    if (getIsSyncRunning()) return;

    setSyncing(true);
    try {
      await retrySyncRecord(record);
      await processSyncQueue();
    } finally {
      setSyncing(false);
      await refresh();
    }
  }

  async function discardRecord(record: SyncQueueRecord) {
    await discardSyncRecord(record);
    if (selectedRecord?.id === record.id) setSelectedRecord(null);
    await refresh();
  }

  const lastSync = stats?.lastSyncAt ? new Date(stats.lastSyncAt).toLocaleString() : 'Sin sincronizaciones';
  const errorRecords = stats?.records.filter((record) => record.status === 'error') ?? [];

  return (
    <div className="page">
      <p className="section-kicker">SYNC</p>
      <h2>Sincronizacion</h2>
      <p className="page-description">{online ? 'Conexion disponible' : 'Sin conexion. La cola se sincronizara cuando vuelva internet.'}</p>

      <section style={panelStyle}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: '12px' }}>
          <Metric label="Pendientes" value={stats?.pending ?? 0} />
          <Metric label="Sincronizados" value={stats?.synced ?? 0} />
          <Metric label="Errores" value={stats?.errors ?? 0} />
          <Metric label="Ultima sincronizacion" value={lastSync} />
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginTop: '16px' }}>
          <button type="button" onClick={() => void syncNow(false)} disabled={!online || syncing} style={primaryButtonStyle}>
            {syncing ? 'Sincronizando...' : 'Sincronizar ahora'}
          </button>
          <button type="button" onClick={() => void syncNow(true)} disabled={!online || syncing || !stats?.errors} style={secondaryButtonStyle}>
            Reintentar errores
          </button>
        </div>
      </section>

      {!!stats?.records.length && (
        <section style={panelStyle}>
          <h3>Cola</h3>
          <div style={{ display: 'grid', gap: '8px' }}>
            {stats.records.slice(0, 30).map((record) => (
              <div
                key={record.id}
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'minmax(120px,1fr) minmax(90px,120px) minmax(80px,120px)',
                  gap: '8px',
                  padding: '10px',
                  border: '1px solid #e5e7eb',
                  borderRadius: '8px',
                }}
              >
                <strong>{record.entityName}</strong>
                <span>{record.tableName}</span>
                <span>{record.retryCount} intentos</span>
                <span style={{ gridColumn: '1 / -1', color: '#475569' }}>
                  {record.operation} · {record.status}
                </span>
                <span style={{ gridColumn: '1 / -1', color: '#475569', fontSize: '12px', wordBreak: 'break-word' }}>
                  Payload: {formatValue(record.payload)}
                </span>
                {record.errorMessage && (
                  <span style={{ gridColumn: '1 / -1', color: '#b91c1c', wordBreak: 'break-word' }}>{formatValue(record.errorMessage)}</span>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {!!errorRecords.length && (
        <section style={panelStyle}>
          <h3>Errores de sincronizacion</h3>
          <div style={{ display: 'grid', gap: '10px' }}>
            {errorRecords.map((record) => {
              const classification = classifySyncError(record.errorMessage);

              return (
                <div
                  key={record.id}
                  style={{
                    border: '1px solid #fecaca',
                    borderRadius: '8px',
                    padding: '12px',
                    background: '#fff7f7',
                    display: 'grid',
                    gap: '8px',
                  }}
                >
                  <div style={{ display: 'grid', gridTemplateColumns: 'minmax(110px,1fr) minmax(90px,120px) minmax(140px,1fr)', gap: '8px' }}>
                    <strong>{record.entityName}</strong>
                    <span>{record.operation}</span>
                    <span>{new Date(record.updatedAt ?? record.createdAt).toLocaleString()}</span>
                  </div>
                  <span style={{ color: '#991b1b' }}>
                    {classification.label}: {summarizeError(record.errorMessage)}
                  </span>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                    <button type="button" style={secondaryButtonStyle} onClick={() => setSelectedRecord(record)}>
                      Ver detalle
                    </button>
                    <button type="button" style={secondaryButtonStyle} disabled={!online || syncing} onClick={() => void retryRecord(record)}>
                      Reintentar
                    </button>
                    <button
                      type="button"
                      style={{ ...secondaryButtonStyle, borderColor: '#fecaca', color: '#991b1b' }}
                      disabled={syncing}
                      onClick={() => void discardRecord(record)}
                    >
                      Descartar
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {selectedRecord && <SyncDetailModal record={selectedRecord} onClose={() => setSelectedRecord(null)} />}
    </div>
  );
}

function summarizeError(errorMessage: unknown) {
  const classification = classifySyncError(errorMessage);
  return classification.message.length > 160 ? `${classification.message.slice(0, 160)}...` : classification.message;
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

function Metric({ label, value }: { label: string; value: string | number }) {
  return (
    <div style={{ padding: '12px', background: '#f8fafc', borderRadius: '8px' }}>
      <p style={{ margin: 0, color: '#64748b', fontSize: '13px' }}>{label}</p>
      <strong style={{ fontSize: '18px' }}>{value}</strong>
    </div>
  );
}

function SyncDetailModal({ record, onClose }: { record: SyncQueueRecord; onClose: () => void }) {
  const classification = classifySyncError(record.errorMessage);
  const detailRows: Array<[string, unknown]> = [
    ['entityName', record.entityName],
    ['tableName', record.tableName],
    ['operation', record.operation],
    ['localId', record.localId],
    ['remoteId', record.payload.remote_id ?? record.payload.id ?? '-'],
    ['codigo PostgreSQL', classification.code ?? '-'],
    ['message', classification.message],
    ['details', classification.details ?? '-'],
    ['hint', classification.hint ?? '-'],
    ['endpoint', classification.endpoint ?? '-'],
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15,23,42,0.45)',
        display: 'grid',
        placeItems: 'center',
        padding: '20px',
        zIndex: 50,
      }}
    >
      <div style={{ background: '#fff', borderRadius: '8px', padding: '18px', width: 'min(760px, 100%)', maxHeight: '86vh', overflow: 'auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', alignItems: 'center' }}>
          <h3 style={{ margin: 0 }}>Detalle del error</h3>
          <button type="button" style={secondaryButtonStyle} onClick={onClose}>
            Cerrar
          </button>
        </div>

        <div style={{ display: 'grid', gap: '8px', marginTop: '14px' }}>
          {detailRows.map(([label, value]) => (
            <div key={label} style={{ display: 'grid', gridTemplateColumns: '160px 1fr', gap: '10px' }}>
              <strong>{label}</strong>
              <span style={{ wordBreak: 'break-word' }}>{formatValue(value)}</span>
            </div>
          ))}
        </div>

        <h4>Payload completo</h4>
        <pre style={{ background: '#f8fafc', padding: '12px', borderRadius: '8px', overflow: 'auto' }}>{JSON.stringify(record.payload, null, 2)}</pre>
      </div>
    </div>
  );
}
