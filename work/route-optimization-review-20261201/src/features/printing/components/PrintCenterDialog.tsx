import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Printer, X } from 'lucide-react';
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
  background: 'rgba(15, 23, 42, 0.56)',
  backdropFilter: 'blur(5px)',
} satisfies CSSProperties;

const dialogStyle = {
  width: 'min(820px, 100%)',
  maxHeight: 'min(720px, calc(100vh - 36px))',
  overflow: 'auto',
  display: 'grid',
  gap: '16px',
  padding: '20px',
  borderRadius: '20px',
  background: '#fff',
  border: '1px solid #dbeafe',
  boxShadow: '0 28px 80px rgba(15, 23, 42, 0.28)',
} satisfies CSSProperties;

const optionsGridStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 230px), 1fr))',
  gap: '12px',
} satisfies CSSProperties;

const closeButtonStyle = {
  width: '44px',
  height: '44px',
  padding: 0,
  border: '1px solid #cbd5e1',
  borderRadius: '14px',
  background: '#fff',
  color: '#17202a',
  cursor: 'pointer',
  display: 'grid',
  placeItems: 'center',
} satisfies CSSProperties;

const printHeaderIconStyle = {
  width: '56px',
  height: '56px',
  borderRadius: '18px',
  display: 'grid',
  placeItems: 'center',
  color: '#fff',
  background: 'linear-gradient(135deg, #2563eb, #0f766e)',
  boxShadow: '0 16px 34px rgba(37, 99, 235, 0.24)',
} satisfies CSSProperties;

export function PrintCenterDialog({
  open,
  rawBtAvailable,
  canPrint,
  statusMessage,
  documentLabel = 'Remisión',
  onClose,
  onAction,
}: {
  open: boolean;
  rawBtAvailable: boolean;
  canPrint: boolean;
  statusMessage: PrintCenterStatusMessage | null;
  documentLabel?: string;
  onClose: () => void;
  onAction: (actionId: PrintCenterActionId) => void | Promise<void>;
}) {
  const [activeAction, setActiveAction] = useState<PrintCenterActionId | null>(null);
  const options = useMemo(() => buildPrintOptions(rawBtAvailable, documentLabel), [documentLabel, rawBtAvailable]);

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
        <header style={{ display: 'flex', justifyContent: 'space-between', gap: '14px', alignItems: 'flex-start' }}>
          <div style={{ display: 'flex', gap: '14px', alignItems: 'center', minWidth: 0 }}>
            <div style={printHeaderIconStyle}>
              <Printer size={28} />
            </div>
            <div style={{ minWidth: 0 }}>
              <p className="section-kicker" style={{ margin: 0 }}>
                Impresion
              </p>
              <h2 id="print-center-title" style={{ margin: '4px 0 0', fontSize: '30px', lineHeight: 1.05 }}>
                Centro de impresion
              </h2>
              <p style={{ margin: '8px 0 0', color: '#64748b' }}>
                Elige como quieres entregar o guardar este documento.
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} style={closeButtonStyle} aria-label="Cerrar centro de impresion">
            <X size={22} />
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

function buildPrintOptions(rawBtAvailable: boolean, documentLabel: string): PrintCenterOption[] {
  return [
    {
      id: 'browser-ticket',
      title: 'Ticket térmico 58 mm',
      description: `Imprime ${documentLabel} en formato compacto desde el navegador.`,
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
      description: `Abre ${documentLabel} profesional tamaño carta en una pestaña nueva.`,
      actionLabel: 'Abrir vista previa',
      available: true,
    },
    {
      id: 'pdf-download',
      title: 'PDF tamaño carta',
      description: `Descarga ${documentLabel} como archivo PDF.`,
      actionLabel: 'Descargar PDF',
      available: true,
    },
  ];
}
