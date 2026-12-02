import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import {
  getDay1LocalResetPlan,
  resetDay1LocalOperationalData,
  type Day1LocalResetResult,
} from '@/lib/offline/day1LocalReset';
import { MATCA_DATA_EPOCH } from '@/config/dataEpoch';

const CONFIRMATION_TEXT = 'RESTABLECER DAY 1';

const panelStyle = {
  background: '#fff',
  border: '1px solid #e2e8f0',
  borderRadius: '10px',
  padding: '18px',
  marginTop: '16px',
} satisfies React.CSSProperties;

const primaryButtonStyle = {
  padding: '14px 16px',
  border: 'none',
  borderRadius: '10px',
  background: '#b91c1c',
  color: '#fff',
  fontWeight: 900,
  cursor: 'pointer',
} satisfies React.CSSProperties;

const secondaryButtonStyle = {
  padding: '12px 14px',
  border: '1px solid #cbd5e1',
  borderRadius: '10px',
  background: '#fff',
  color: '#17202a',
  fontWeight: 800,
} satisfies React.CSSProperties;

const inputStyle = {
  width: '100%',
  padding: '12px',
  border: '1px solid #cbd5e1',
  borderRadius: '8px',
  fontSize: '15px',
} satisfies React.CSSProperties;

export function Day1LocalResetPage() {
  const { user } = useAuth();
  const [confirmation, setConfirmation] = useState('');
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState('');
  const [result, setResult] = useState<Day1LocalResetResult | null>(null);
  const plan = useMemo(() => getDay1LocalResetPlan(), []);
  const canRun = confirmation.trim() === CONFIRMATION_TEXT && !running && Boolean(user?.id);

  async function executeReset() {
    if (!user?.id || !canRun) return;

    setRunning(true);
    setMessage('Pausando sincronizacion y limpiando datos locales operativos...');
    setResult(null);

    try {
      const resetResult = await resetDay1LocalOperationalData(user.id);
      setResult(resetResult);
      setMessage('Limpieza local completada. El dispositivo quedo preparado para operar desde Day-1.');
      setConfirmation('');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No fue posible completar la limpieza local.');
    } finally {
      setRunning(false);
    }
  }

  if (!import.meta.env.DEV) return (
    <main className="page">
      <h1>Datos locales protegidos</h1>
      <p>La limpieza antigua esta deshabilitada. Tus movimientos y capturas permanecen en este dispositivo.</p>
      <Link to="/sync">Ir a Sync</Link>
    </main>
  );
  return (
    <div className="page">
      <p className="section-kicker">DAY-1 RESET</p>
      <h2>Restablecer datos locales</h2>
      <p className="page-description">
        Herramienta temporal para limpiar IndexedDB, cola de sincronizacion y datos operativos locales despues del reset de Supabase.
      </p>

      <section style={{ ...panelStyle, borderColor: '#f59e0b', background: '#fffbeb' }}>
        <h3>Sincronizacion bloqueada hasta completar limpieza</h3>
        <p>
          Este dispositivo contiene datos locales de una version anterior. Antes de sincronizar debes restablecer los datos locales.
        </p>
        <p><strong>Epoch requerido:</strong> {MATCA_DATA_EPOCH}</p>
      </section>

      <section style={panelStyle}>
        <h3>Datos que se conservan</h3>
        <p>Perfil/autenticacion local para no cerrar la sesion actual.</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          {plan.preservedTables.map((table) => (
            <span key={table} style={pillStyle('ok')}>{table}</span>
          ))}
        </div>
      </section>

      <section style={panelStyle}>
        <h3>Datos que se reconstruyen desde Supabase</h3>
        <p>La copia local se elimina primero para evitar tiendas obsoletas; despues se descarga nuevamente desde Supabase.</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          {plan.regeneratedTables.map((table) => (
            <span key={table} style={pillStyle('info')}>{table}</span>
          ))}
        </div>
      </section>

      <section style={panelStyle}>
        <h3>Datos que se limpian</h3>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          {plan.operationalTables.map((table) => (
            <span key={table} style={pillStyle('danger')}>{table}</span>
          ))}
        </div>
      </section>

      <section style={panelStyle}>
        <h3>Confirmacion obligatoria</h3>
        <p>Escribe exactamente: <strong>{CONFIRMATION_TEXT}</strong></p>
        <input
          value={confirmation}
          onChange={(event) => setConfirmation(event.target.value)}
          disabled={running}
          style={inputStyle}
          autoComplete="off"
        />
        <div style={{ marginTop: '14px', display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
          <button type="button" onClick={() => void executeReset()} disabled={!canRun} style={{ ...primaryButtonStyle, opacity: canRun ? 1 : 0.55 }}>
            {running ? 'RESTABLECIENDO...' : 'RESTABLECER DATOS LOCALES'}
          </button>
          <button type="button" onClick={() => setConfirmation('')} disabled={running} style={secondaryButtonStyle}>
            Cancelar
          </button>
        </div>
        {message ? <p style={{ marginTop: '12px', fontWeight: 700 }}>{message}</p> : null}
      </section>

      {result ? (
        <section style={panelStyle}>
          <h3>Resultado</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 160px), 1fr))', gap: '10px' }}>
            <Metric label="IndexedDB" value={result.databaseName} />
            <Metric label="Version Dexie" value={result.dexieVersion} />
            <Metric label="Productos descargados" value={result.bootstrap.products} />
            <Metric label="Tiendas descargadas" value={result.bootstrap.stores} />
            <Metric label="Rutas asignadas" value={result.bootstrap.routeAssignments} />
            <Metric label="SyncQueue final" value={getTableResult(result, 'syncQueue')} />
            <Metric label="Epoch confirmado" value={result.confirmedDataEpoch} />
          </div>

          {result.bootstrap.stores === 0 ? (
            <p style={{ marginTop: '12px', padding: '12px', border: '1px solid #f0b429', borderRadius: '8px', background: '#fff8e6', color: '#704800', fontWeight: 700 }}>
              El dispositivo ya quedo restablecido. Este perfil no recibio tiendas generales durante la limpieza; entra a Ruta o Sync para descargar las tiendas que tenga asignadas.
            </p>
          ) : null}

          <h4>LocalStorage operativo eliminado</h4>
          <p>{result.removedLocalStorageKeys.length ? result.removedLocalStorageKeys.join(', ') : 'No habia llaves operativas en localStorage.'}</p>

          <h4>PWA</h4>
          <p>
            Service Worker: {result.pwa.serviceWorkerPresent ? 'detectado' : 'no detectado'}.
            {' '}Caches: {result.pwa.cacheNames.length ? result.pwa.cacheNames.join(', ') : 'sin caches detectados'}.
          </p>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th style={cellStyle}>Tabla</th>
                  <th style={cellStyle}>Clasificacion</th>
                  <th style={cellStyle}>Antes</th>
                  <th style={cellStyle}>Despues limpiar</th>
                  <th style={cellStyle}>Despues sync</th>
                </tr>
              </thead>
              <tbody>
                {result.tables.map((row) => (
                  <tr key={row.table}>
                    <td style={cellStyle}>{row.table}</td>
                    <td style={cellStyle}>{row.classification}</td>
                    <td style={cellStyle}>{row.before}</td>
                    <td style={cellStyle}>{row.afterClear}</td>
                    <td style={cellStyle}>{row.afterBootstrap}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return (
    <div style={{ padding: '12px', background: '#f8fafc', borderRadius: '8px' }}>
      <p style={{ margin: 0, color: '#64748b', fontSize: '13px' }}>{label}</p>
      <strong>{value}</strong>
    </div>
  );
}

function getTableResult(result: Day1LocalResetResult, table: string) {
  return result.tables.find((row) => row.table === table)?.afterBootstrap ?? 0;
}

function pillStyle(kind: 'ok' | 'danger' | 'info') {
  return {
    display: 'inline-flex',
    padding: '6px 9px',
    borderRadius: '999px',
    background: kind === 'ok' ? '#ecfdf5' : kind === 'info' ? '#eff6ff' : '#fef2f2',
    color: kind === 'ok' ? '#065f46' : kind === 'info' ? '#1d4ed8' : '#991b1b',
    border: kind === 'ok' ? '1px solid #a7f3d0' : kind === 'info' ? '1px solid #bfdbfe' : '1px solid #fecaca',
    fontSize: '13px',
    fontWeight: 800,
  } satisfies React.CSSProperties;
}

const cellStyle = {
  borderBottom: '1px solid #e2e8f0',
  padding: '8px',
  textAlign: 'left',
} satisfies React.CSSProperties;
