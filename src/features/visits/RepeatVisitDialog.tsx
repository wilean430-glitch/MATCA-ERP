import './visit-review.css';

export function RepeatVisitDialog({open, busy, onCancel, onConfirm}: {open: boolean; busy: boolean; onCancel: () => void; onConfirm: () => void}) {
  if (!open) return null;
  return <div className="visit-review-backdrop"><section className="visit-review-dialog" role="dialog" aria-modal="true" aria-label="Otra visita en la misma tienda">
    <p className="section-kicker">Nueva visita</p><h2>¿Vas a atender esta tienda otra vez?</h2>
    <p>La venta, el cobro y la remisión anteriores quedan guardados. Esta visita tendrá su propio registro.</p>
    <p>Después pulsa «Ya llegué» para iniciar, como siempre.</p>
    <div className="visit-review-actions"><button className="visit-review-primary" disabled={busy} type="button" onClick={onConfirm}>Preparar otra visita</button>
      <button disabled={busy} type="button" onClick={onCancel}>Volver al resumen</button></div>
  </section></div>;
}
