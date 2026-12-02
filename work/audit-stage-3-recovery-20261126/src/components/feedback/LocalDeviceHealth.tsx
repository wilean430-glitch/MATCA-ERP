import { useEffect, useState } from 'react';
import { Smartphone } from 'lucide-react';
import { getLocalDeviceHealth } from '@/lib/offline/deviceTelemetry';

export function LocalDeviceHealth({ userId }: { userId: string | undefined }) {
  const [state, setState] = useState<{ userId: string; data: Awaited<ReturnType<typeof getLocalDeviceHealth>> } | null>(null);
  useEffect(() => {
    let disposed = false;
    const read = () => { if (userId) void getLocalDeviceHealth(userId).then(data => { if (!disposed) setState({ userId, data }); }).catch(() => {}); };
    read(); window.addEventListener('offline-telemetry-status', read);
    return () => { disposed = true; window.removeEventListener('offline-telemetry-status', read); };
  }, [userId]);
  const data = state?.userId === userId ? state?.data : null;
  return <section className="local-device-health" aria-label="Diagnóstico del equipo">
    <h2><Smartphone size={20} /> Diagnóstico del equipo</h2>
    <p>Equipo: {data?.deviceId?.slice(0, 8) ?? 'Aún no registrado'}</p>
    <p>Último reporte recibido: {typeof data?.lastSentAt === 'string' ? new Date(data.lastSentAt).toLocaleString('es-MX') : 'Sin confirmación'}</p>
    {data?.reportError ? <p role="status">Diagnóstico pendiente de enviar. Tus operaciones siguen guardadas.</p> : null}
  </section>;
}
