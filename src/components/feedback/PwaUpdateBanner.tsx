import { useEffect, useState } from 'react';
import { applyMatcaPwaUpdate, listenForMatcaPwaUpdate, type MatcaPwaUpdateEvent } from '@/lib/pwa/registerPwa';
import { getPendingSyncCount } from '@/lib/offline/sync-engine';

export function PwaUpdateBanner() {
  const [registration, setRegistration] = useState<ServiceWorkerRegistration | null>(null);
  const [pendingSync, setPendingSync] = useState(0);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    return listenForMatcaPwaUpdate((event: MatcaPwaUpdateEvent) => {
      setRegistration(event.detail.registration);
      setChecking(true);
      getPendingSyncCount()
        .then(setPendingSync)
        .catch(() => setPendingSync(1))
        .finally(() => setChecking(false));
    });
  }, []);

  if (!registration) return null;

  const blocked = checking || pendingSync > 0 || window.location.pathname.startsWith('/visit/');

  return (
    <div
      role="status"
      style={{
        position: 'fixed',
        left: '12px',
        right: '12px',
        bottom: '12px',
        zIndex: 1000,
        display: 'grid',
        gap: '8px',
        padding: '12px',
        borderRadius: '10px',
        background: '#111827',
        color: '#fff',
        boxShadow: '0 12px 30px rgba(15, 23, 42, 0.28)',
      }}
    >
      <strong>Nueva version disponible</strong>
      <span style={{ fontSize: '14px', color: '#d1d5db' }}>
        {blocked
          ? 'Termina la visita actual y sincroniza pendientes antes de actualizar.'
          : 'Puedes actualizar la aplicacion sin borrar datos locales.'}
      </span>
      <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={() => setRegistration(null)}
          style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #374151', background: 'transparent', color: '#fff' }}
        >
          Despues
        </button>
        <button
          type="button"
          disabled={blocked}
          onClick={() => applyMatcaPwaUpdate(registration)}
          style={{
            padding: '8px 10px',
            borderRadius: '8px',
            border: 'none',
            background: blocked ? '#64748b' : '#f59e0b',
            color: blocked ? '#e5e7eb' : '#111827',
            fontWeight: 800,
            cursor: blocked ? 'not-allowed' : 'pointer',
          }}
        >
          Actualizar
        </button>
      </div>
    </div>
  );
}
