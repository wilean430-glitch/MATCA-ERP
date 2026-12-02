import { AlertTriangle, ClipboardCheck } from 'lucide-react';

export function PreviousJourneyNotice({ startedAt, onReview, disabled = false }: {
  startedAt: string;
  onReview: () => void;
  disabled?: boolean;
}) {
  const date = new Intl.DateTimeFormat('es-MX', {
    timeZone: 'America/Mexico_City', weekday: 'long', day: 'numeric', month: 'long',
  }).format(new Date(startedAt));
  return (
    <section role="alert" style={{ background: '#fffbeb', border: '1px solid #f59e0b', borderRadius: 8, padding: 16, marginBottom: 16, color: '#78350f' }}>
      <strong style={{ display: 'flex', alignItems: 'center', gap: 8 }}><AlertTriangle size={22} style={{ flexShrink: 0 }} />Jornada de otro dia sin terminar</strong>
      <p>La jornada del {date} sigue abierta. Esta es su ruta, no la ruta de hoy.</p>
      <p>Para trabajar la ruta de hoy, termina la jornada anterior y comienza una nueva. Tus ventas, cobros y movimientos se conservan.</p>
      <button type="button" disabled={disabled} onClick={onReview} style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '12px 16px', borderRadius: 8, border: '1px solid #b45309', background: '#fff', color: '#78350f', fontWeight: 700, cursor: 'pointer' }}>
        <ClipboardCheck size={20} />Revisar cierre de jornada anterior
      </button>
    </section>
  );
}
