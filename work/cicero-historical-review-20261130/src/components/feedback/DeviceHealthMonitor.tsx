import { useEffect, useRef, useState } from 'react';
import { RefreshCw, Smartphone } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { listDeviceHealth, describeDeviceHealth } from '@/lib/offline/deviceHealthApi';
import type { HealthCategory } from '@/lib/offline/deviceTelemetryTypes';

const categories: Record<HealthCategory, string> = {
  network: 'Conexión', auth: 'Sesión o permisos', conflict: 'Conflicto de versión', validation: 'Validación',
  dependency: 'Datos relacionados', recovery: 'Respaldo por revisar', storage: 'Almacenamiento', other: 'Otro aviso',
};
const date = (value: string | null) => value ? new Date(value).toLocaleString('es-MX') : 'Sin reporte';

export function DeviceHealthMonitor() {
  const { user } = useAuth();
  const [result, setResult] = useState<{ userId: string; data: Awaited<ReturnType<typeof listDeviceHealth>>; at: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => performance.now());
  const [query, setQuery] = useState('');
  const reload = useRef<() => void>(() => {});
  useEffect(() => {
    let disposed = false, running = false;
    setResult(null); setError(null);
    const load = async () => {
      if (disposed || running) return;
      running = true; setBusy(true);
      try {
        const data = await listDeviceHealth();
        if (!disposed && user) { const at = performance.now(); setResult({ userId: user.id, data, at }); setNow(at); setError(null); }
      } catch (failure) {
        if (!disposed) {
          const source = failure as { message?: unknown; code?: string } | null;
          setError(typeof source?.message === 'string' ? source.message.slice(0, 400) : 'No se pudieron consultar los dispositivos.');
          if (source?.code === '42501' || source?.code?.startsWith('PGRST30')) setResult(null);
        }
      } finally { running = false; if (!disposed) setBusy(false); }
    };
    const refresh = () => { if (document.visibilityState !== 'hidden') void load(); };
    reload.current = refresh;
    void load();
    const timer = window.setInterval(refresh, 30000);
    const age = window.setInterval(() => setNow(performance.now()), 5000);
    window.addEventListener('online', refresh); document.addEventListener('visibilitychange', refresh);
    return () => {
      disposed = true; window.clearInterval(timer); window.clearInterval(age);
      window.removeEventListener('online', refresh); document.removeEventListener('visibilitychange', refresh);
    };
  }, [user?.id]);
  const snapshot = result?.userId === user?.id ? result : null;
  const rows = snapshot?.data.devices.filter(row => `${row.display_name} ${row.device_id}`.toLowerCase().includes(query.toLowerCase())) ?? [];
  return <section className="device-health" aria-label="Dispositivos y sincronización">
    <header className="device-health-heading"><h2><Smartphone size={22} /> Dispositivos y sincronización</h2>
      <button type="button" title="Actualizar dispositivos" aria-label="Actualizar dispositivos" disabled={busy} onClick={() => reload.current()}><RefreshCw size={20} /></button>
    </header>
    <label className="device-health-search">Buscar usuario o equipo<input value={query} onChange={event => setQuery(event.target.value)} type="search" /></label>
    {error ? <p role="alert" className="device-health-error">{error}{snapshot ? ' Se conserva el último listado consultado.' : ''}</p> : null}
    {!snapshot && busy ? <p role="status">Consultando dispositivos…</p> : null}
    {snapshot && !rows.length ? <p>{query ? 'Sin coincidencias.' : 'Todavía no hay equipos con reportes visibles para esta cuenta.'}</p> : null}
    <ul className="device-health-list">{rows.map(row => {
      const state = describeDeviceHealth(row, snapshot!.data.serverNow, now - snapshot!.at), s = row.status;
      return <li key={`${row.user_id}:${row.device_id}`}>
        <div className="device-health-person"><strong>{row.display_name}</strong><span>{s.platform} · {row.device_id.slice(0, 8)}</span><small>{s.release}</small></div>
        <div><span className={`device-health-badge ${state.tone}`}>{state.label}</span><small>Último reporte: {date(row.received_at)}</small></div>
        <dl><div><dt>Pendientes</dt><dd>{s.pending + s.syncing + s.waiting}</dd></div><div><dt>Errores</dt><dd>{s.errors}</dd></div><div><dt>Sin cuenta identificada</dt><dd>{s.unknown_owner}</dd></div></dl>
        <div className="device-health-details"><span>Último ciclo completo reportado: {date(row.last_success_at)}</span>
          <span>Última descarga: {date(s.last_download_at)}</span>
          <span>{s.cycle_duration_ms === null ? 'Sin duración registrada' : `Duración del último ciclo: ${(s.cycle_duration_ms / 1000).toFixed(1)} s`}</span>
          <span>{s.error_categories.length ? s.error_categories.map(item => categories[item]).join(' · ') : 'Sin alertas reportadas'}</span>
          <span>Almacenamiento persistente: {s.storage_persistent === null ? 'No informado' : s.storage_persistent ? 'Sí' : 'No'}</span>
        </div>
      </li>;
    })}</ul>
  </section>;
}
