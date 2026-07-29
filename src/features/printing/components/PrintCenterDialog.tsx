import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { PrintOptionCard } from './PrintOptionCard';
import { PrintStatusMessage } from './PrintStatusMessage';
import type { PrintCenterActionId, PrintCenterOption, PrintCenterStatusMessage } from '../types/print-center.types';

const overlayStyle = {
  position: 'fixed',
  inset: 0,
  zIndex: 70,
  display: 'grid',
  placeItems: 'center',
  padding: '18px',
  background: 'rgba(15, 23, 42, 0.48)',
} satisfies CSSProperties;

const dialogStyle = {
  width: 'min(720px, 100%)',
  maxHeight: 'min(720px, calc(100vh - 36px))',
  overflow: 'auto',
  display: 'grid',
  gap: '14px',
  padding: '18px',
  borderRadius: '12px',
  background: '#fff',
  border: '1px solid #d6dee8',
} satisfies CSSProperties;

const optionsGridStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
  gap: '12px',
} satisfies CSSProperties;

const closeButtonStyle = {
  padding: '10px 12px',
  border: '1px solid #cbd5e1',
  borderRadius: '8px',
  background: '#fff',
  color: '#17202a',
  fontWeight: 800,
  cursor: 'pointer',
} satisfies CSSProperties;

export function PrintCenterDialog({
  open,
  rawBtAvailable,
  canPrint,
  statusMessage,
  onClose,
  onAction,
}: {
  open: boolean;
  rawBtAvailable: boolean;
  canPrint: boolean;
  statusMessage: PrintCenterStatusMessage | null;
  onClose: () => void;
  onAction: (actionId: PrintCenterActionId) => void | Promise<void>;
}) {
  const [activeAction, setActiveAction] = useState<PrintCenterActionId | null>(null);
  const options = useMemo(() => buildPrintOptions(rawBtAvailable), [rawBtAvailable]);

  useEffect(() => {
    if (!open) setActiveAction(null);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, open]);

  if (!open) return null;

  async function executeAction(actionId: PrintCenterActionId) {
    if (activeAction) return;
    setActiveAction(actionId);
    try {
      await onAction(actionId);
    } finally {
      setActiveAction(null);
    }
  }

  return (
    <div role="presentation" style={overlayStyle} onMouseDown={onClose}>
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="print-center-title"
        style={dialogStyle}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', alignItems: 'flex-start' }}>
          <div>
            <p className="section-kicker">Impresión</p>
            <h2 id="print-center-title" style={{ margin: 0 }}>Centro de impresión</h2>
            <p style={{ margin: '6px 0 0', color: '#64748b' }}>Selecciona el formato que deseas generar.</p>
          </div>
          <button type="button" onClick={onClose} style={closeButtonStyle}>
            Cerrar
          </button>
        </header>

        <PrintStatusMessage message={statusMessage} />

        <div style={optionsGridStyle}>
          {options.filter((option) => option.available).map((option) => (
            <PrintOptionCard
              key={option.id}
              option={option}
              loading={activeAction === option.id}
              disabled={!canPrint || Boolean(activeAction)}
              onAction={(actionId) => void executeAction(actionId)}
            />
          ))}
        </div>
      </section>
    </div>
  );
}

function buildPrintOptions(rawBtAvailable: boolean): PrintCenterOption[] {
  return [
    {
      id: 'browser-ticket',
      title: 'Ticket térmico 58 mm',
      description: 'Imprime la Remisión en formato compacto desde el navegador.',
      actionLabel: 'Imprimir ticket',
      available: true,
    },
    {
      id: 'rawbt',
      title: 'RawBT para Android',
      description: 'Envía el ticket térmico a RawBT para imprimir mediante Bluetooth.',
      actionLabel: 'Abrir RawBT',
      available: rawBtAvailable,
    },
    {
      id: 'pdf-preview',
      title: 'Vista previa PDF',
      description: 'Abre la Remisión profesional tamaño carta en una pestaña nueva.',
      actionLabel: 'Abrir vista previa',
      available: true,
    },
    {
      id: 'pdf-download',
      title: 'PDF tamaño carta',
      description: 'Descarga la Remisión como archivo PDF.',
      actionLabel: 'Descargar PDF',
      available: true,
    },
  ];
}
