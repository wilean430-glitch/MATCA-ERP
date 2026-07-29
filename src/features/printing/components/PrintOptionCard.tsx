import type { CSSProperties } from 'react';
import type { PrintCenterActionId, PrintCenterOption } from '../types/print-center.types';

const cardStyle = {
  display: 'grid',
  gap: '10px',
  padding: '14px',
  border: '1px solid #dbe3ee',
  borderRadius: '10px',
  background: '#fff',
} satisfies CSSProperties;

const actionButtonStyle = {
  width: '100%',
  padding: '12px',
  border: '1px solid #2563eb',
  borderRadius: '8px',
  background: '#2563eb',
  color: '#fff',
  fontWeight: 800,
  cursor: 'pointer',
} satisfies CSSProperties;

export function PrintOptionCard({
  option,
  loading,
  disabled,
  onAction,
}: {
  option: PrintCenterOption;
  loading: boolean;
  disabled: boolean;
  onAction: (actionId: PrintCenterActionId) => void;
}) {
  return (
    <article style={cardStyle}>
      <div>
        <h3 style={{ margin: 0, fontSize: '15px' }}>{option.title}</h3>
        <p style={{ margin: '6px 0 0', color: '#64748b', lineHeight: 1.35 }}>{option.description}</p>
      </div>
      <button
        type="button"
        onClick={() => onAction(option.id)}
        disabled={disabled}
        style={{ ...actionButtonStyle, opacity: disabled ? 0.65 : 1 }}
      >
        {loading ? getLoadingLabel(option.id) : option.actionLabel}
      </button>
    </article>
  );
}

function getLoadingLabel(actionId: PrintCenterActionId) {
  if (actionId === 'browser-ticket') return 'Preparando ticket...';
  if (actionId === 'rawbt') return 'Abriendo RawBT...';
  if (actionId === 'pdf-preview') return 'Generando PDF...';
  return 'Descargando PDF...';
}
