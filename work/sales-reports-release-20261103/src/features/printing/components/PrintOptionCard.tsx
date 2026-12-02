import type { CSSProperties, ReactNode } from 'react';
import { Bluetooth, Download, Eye, Printer, ReceiptText } from 'lucide-react';
import type { PrintCenterActionId, PrintCenterOption } from '../types/print-center.types';

const cardStyle = {
  display: 'grid',
  gap: '14px',
  padding: '16px',
  border: '1px solid #dbe3ee',
  borderRadius: '16px',
  background: '#fff',
  boxShadow: '0 12px 30px rgba(15, 23, 42, 0.05)',
} satisfies CSSProperties;

const actionButtonStyle = {
  width: '100%',
  minHeight: '50px',
  padding: '12px',
  border: '1px solid #2563eb',
  borderRadius: '12px',
  background: '#2563eb',
  color: '#fff',
  fontWeight: 800,
  cursor: 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: '8px',
} satisfies CSSProperties;

const iconWrapStyle = {
  width: '48px',
  height: '48px',
  borderRadius: '16px',
  display: 'grid',
  placeItems: 'center',
  color: '#fff',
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
  const meta = getOptionMeta(option.id);

  return (
    <article
      style={{
        ...cardStyle,
        borderColor: meta.recommended ? '#86efac' : '#dbe3ee',
        background: meta.recommended ? 'linear-gradient(135deg, #f0fdf4, #ffffff)' : '#fff',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', alignItems: 'flex-start' }}>
        <div style={iconWrapStyle}>
          <span style={{ ...iconWrapStyle, background: meta.color }}>{meta.icon}</span>
        </div>
        {meta.recommended ? (
          <span style={{ padding: '6px 9px', borderRadius: '999px', background: '#dcfce7', color: '#166534', fontSize: '12px', fontWeight: 900 }}>
            Campo
          </span>
        ) : null}
      </div>
      <div>
        <h3 style={{ margin: 0, fontSize: '18px', lineHeight: 1.15 }}>{option.title}</h3>
        <p style={{ margin: '6px 0 0', color: '#64748b', lineHeight: 1.35 }}>{option.description}</p>
      </div>
      <button
        type="button"
        onClick={() => onAction(option.id)}
        disabled={disabled}
        style={{
          ...actionButtonStyle,
          background: meta.recommended ? '#16a34a' : '#2563eb',
          borderColor: meta.recommended ? '#16a34a' : '#2563eb',
          opacity: disabled ? 0.65 : 1,
          cursor: disabled ? 'not-allowed' : 'pointer',
        }}
      >
        {meta.buttonIcon}
        {loading ? getLoadingLabel(option.id) : option.actionLabel}
      </button>
    </article>
  );
}

function getOptionMeta(actionId: PrintCenterActionId): {
  icon: ReactNode;
  buttonIcon: ReactNode;
  color: string;
  recommended: boolean;
} {
  if (actionId === 'browser-ticket') {
    return {
      icon: <ReceiptText size={24} />,
      buttonIcon: <Printer size={18} />,
      color: 'linear-gradient(135deg, #16a34a, #0f766e)',
      recommended: true,
    };
  }
  if (actionId === 'rawbt') {
    return {
      icon: <Bluetooth size={24} />,
      buttonIcon: <Bluetooth size={18} />,
      color: 'linear-gradient(135deg, #0ea5e9, #2563eb)',
      recommended: true,
    };
  }
  if (actionId === 'pdf-preview') {
    return {
      icon: <Eye size={24} />,
      buttonIcon: <Eye size={18} />,
      color: 'linear-gradient(135deg, #2563eb, #4f46e5)',
      recommended: false,
    };
  }
  return {
    icon: <Download size={24} />,
    buttonIcon: <Download size={18} />,
    color: 'linear-gradient(135deg, #475569, #0f172a)',
    recommended: false,
  };
}

function getLoadingLabel(actionId: PrintCenterActionId) {
  if (actionId === 'browser-ticket') return 'Preparando ticket...';
  if (actionId === 'rawbt') return 'Abriendo RawBT...';
  if (actionId === 'pdf-preview') return 'Generando PDF...';
  return 'Descargando PDF...';
}
