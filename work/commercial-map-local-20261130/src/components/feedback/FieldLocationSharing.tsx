import { useEffect, useState } from 'react';
import { MapPin, MapPinOff } from 'lucide-react';
import { setLocationPreference, startFieldLocation, type SharingStatus } from '@/features/monitoring/fieldLocation';

const labels: Record<SharingStatus, string> = { off: 'Ubicacion desactivada', locating: 'Buscando GPS…', sharing: 'Compartiendo ubicacion',
  offline: 'Sin internet · ubicacion sin enviar', paused: 'Ubicacion pausada', denied: 'Permiso de ubicacion denegado', unavailable: 'GPS no disponible', error: 'Ubicacion pendiente de confirmar' };
export function FieldLocationSharing({ userId }: { userId: string }) {
  const [state, setState] = useState<SharingStatus>('off');
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => startFieldLocation(userId, (status, value) => { setState(status); setEnabled(value); }), [userId]);
  async function toggle(value: boolean) {
    const previous = enabled;
    setBusy(true); setEnabled(value);
    try { await setLocationPreference(userId, value); setEnabled(value); }
    catch { setEnabled(previous); setState('error'); } finally { setBusy(false); }
  }
  return <aside className={`field-location-sharing ${state}`}>
    {enabled ? <MapPin size={18} /> : <MapPinOff size={18} />}
    <div><strong role="status">{labels[state]}</strong><small>Visible para tu supervisor con MATCA abierta. Puedes pausarla aqui.</small></div>
    <label className="field-location-switch"><input type="checkbox" role="switch" aria-label="Compartir ubicacion con mi supervisor" checked={enabled} disabled={busy} onChange={event => void toggle(event.target.checked)} /><span aria-hidden="true" /></label>
  </aside>;
}
