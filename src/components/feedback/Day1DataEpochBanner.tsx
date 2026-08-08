import { useEffect, useState, type CSSProperties } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import { MATCA_DATA_EPOCH } from '@/config/dataEpoch';
import { DATA_EPOCH_CHANGED_EVENT, deviceRequiresDay1LocalReset, getStoredDataEpoch } from '@/lib/offline/dataEpoch';

export function Day1DataEpochBanner() {
  const navigate = useNavigate();
  const { primaryRole } = useAuth();
  const [requiresReset, setRequiresReset] = useState(() => deviceRequiresDay1LocalReset());
  const [storedEpoch, setStoredEpoch] = useState(() => getStoredDataEpoch());

  useEffect(() => {
    const refreshState = () => {
      setRequiresReset(deviceRequiresDay1LocalReset());
      setStoredEpoch(getStoredDataEpoch());
    };

    window.addEventListener(DATA_EPOCH_CHANGED_EVENT, refreshState);
    window.addEventListener('storage', refreshState);

    return () => {
      window.removeEventListener(DATA_EPOCH_CHANGED_EVENT, refreshState);
      window.removeEventListener('storage', refreshState);
    };
  }, []);

  if (!requiresReset) return null;

  const isAdmin = primaryRole === 'Administrador';

  return (
    <div style={bannerStyle}>
      <div>
        <strong>Restablecimiento local requerido</strong>
        <p style={messageStyle}>
          Este dispositivo contiene datos locales de una version anterior. Antes de sincronizar debes restablecer los datos locales.
        </p>
        <p style={metaStyle}>
          Epoch local: {storedEpoch ?? 'sin confirmar'} | Epoch requerido: {MATCA_DATA_EPOCH}
        </p>
      </div>
      {isAdmin ? (
        <button type="button" style={buttonStyle} onClick={() => navigate('/limpieza-local-day1')}>
          Ir a limpieza Day 1
        </button>
      ) : (
        <span style={roleNoticeStyle}>Contacta a un Administrador. La sincronizacion esta bloqueada.</span>
      )}
    </div>
  );
}

const bannerStyle = {
  marginBottom: '16px',
  padding: '14px',
  borderRadius: '10px',
  border: '1px solid #f59e0b',
  background: '#fffbeb',
  color: '#78350f',
  display: 'flex',
  gap: '12px',
  justifyContent: 'space-between',
  alignItems: 'center',
  flexWrap: 'wrap',
} satisfies CSSProperties;

const messageStyle = {
  margin: '4px 0',
  fontWeight: 700,
} satisfies CSSProperties;

const metaStyle = {
  margin: 0,
  fontSize: '12px',
  color: '#92400e',
} satisfies CSSProperties;

const buttonStyle = {
  border: 'none',
  borderRadius: '8px',
  padding: '10px 12px',
  background: '#92400e',
  color: '#fff',
  fontWeight: 900,
  cursor: 'pointer',
} satisfies CSSProperties;

const roleNoticeStyle = {
  fontWeight: 900,
} satisfies CSSProperties;
