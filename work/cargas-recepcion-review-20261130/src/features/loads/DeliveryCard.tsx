import { useRef, useState } from 'react';
import type { Delivery, DeliveryLine } from './deliveryApi';
import './deliveries.css';

const date = (value: string) => new Date(value).toLocaleString('es-MX', { timeZone: 'America/Mexico_City', dateStyle: 'medium', timeStyle: 'short' });
const actions: Record<string, string> = { adopted: 'Carga anterior habilitada para revisión', prepared: 'Entrega preparada', difference: 'Diferencia reportada', corrected: 'Cantidades corregidas', receive: 'Recepción confirmada por destinatario', exception: 'Recepción registrada por Administración / Supervisión' };
export function DeliveryCard({ delivery: d, admin = false, stock = {}, onAction, onCorrect }: {
  delivery: Delivery; admin?: boolean; stock?: Record<string, number>;
  onAction: (action: string, delivery: Delivery, extra?: Record<string, unknown>) => Promise<void>;
  onCorrect?: (delivery: Delivery) => void;
}) {
  const [view, setView] = useState<'inventory' | 'review' | 'difference'>('inventory');
  const [note, setNote] = useState(''); const [reason, setReason] = useState(''); const [handed, setHanded] = useState(false);
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const lock = useRef(false);
  const review = d.delivery_review; const state = review?.state ?? (d.received_at ? 'received' : 'legacy');
  const total = d.items.reduce((sum, item) => sum + item.expected_quantity, 0);
  async function act(action: string, extra: Record<string, unknown> = {}) {
    if (lock.current) return; lock.current = true; setBusy(true); setError('');
    try { await onAction(action, d, extra); setView('inventory'); setNote(''); }
    catch (e) { setError(e instanceof Error ? e.message : 'No se pudo confirmar. Actualiza para comprobar la entrega.'); }
    finally { lock.current = false; setBusy(false); }
  }
  return <article className="delivery-card" aria-label="Entrega de mercancía" aria-busy={busy}>
    <div className="delivery-heading"><div><h2>{state === 'received' ? 'Entrega recibida' : state === 'difference' ? 'Requiere revisión' : 'Entrega pendiente'}</h2>
      <p>{date(d.created_at)} · {total} piezas</p></div><span className="delivery-badge">{state === 'received' ? 'Confirmada' : state === 'difference' ? 'Con diferencia' : 'Por confirmar'}</span></div>
    {state === 'legacy' ? <p>Esta carga pertenece al flujo anterior. Actualiza Sync y solicita a Administración revisar su recepción.</p> : null}
    {state === 'legacy' && admin ? <button className="delivery-secondary" disabled={busy} onClick={() => void act('adopt')}>Habilitar revisión de esta carga</button> : null}
    {error ? <p className="delivery-error" role="alert">{error}</p> : null}
    {state === 'difference' ? <p className="delivery-warning">{review?.note}<br />El inventario sigue igual hasta corregir y confirmar.</p> : null}
    {(admin || view !== 'inventory' || state === 'received') ? <table className="delivery-table"><thead><tr><th>Producto</th>{admin && state !== 'received' ? <th>Tiene</th> : null}<th>{state === 'received' ? 'Entregadas' : 'Agregar'}</th>{admin && state !== 'received' ? <th>Quedaría</th> : null}</tr></thead>
      <tbody>{d.items.map(item => <tr key={item.id}><td>{item.name}</td>{admin && state !== 'received' ? <td>{stock[item.product_id] ?? 0}</td> : null}<td>{item.expected_quantity}</td>{admin && state !== 'received' ? <td>{(stock[item.product_id] ?? 0) + item.expected_quantity}</td> : null}</tr>)}</tbody></table> : null}
    {state === 'pending' ? <>
      {admin ? <><p>Esperando a que el destinatario revise y confirme. Bodega y vehículo aún no cambian.</p>
        <details><summary>Registrar recepción por excepción</summary><div className="delivery-fields">
          <label>Motivo<textarea maxLength={1000} value={reason} onChange={e => setReason(e.target.value)} disabled={busy} /></label>
          <label className="delivery-check"><input type="checkbox" checked={handed} onChange={e => setHanded(e.target.checked)} disabled={busy} />Ya conté y entregué estas cantidades.</label>
          <button className="delivery-secondary" disabled={busy || !handed || reason.trim().length < 5} onClick={() => void act('exception', { note: reason, handed })}>Registrar como administrador / supervisor</button>
        </div></details></> : view === 'inventory' ? <button className="delivery-primary" onClick={() => setView('review')}>Revisar entrega</button> : view === 'review' ? <div className="delivery-fields">
          <p>Comprueba las bolsas antes de confirmar. Se descuentan de bodega y se suman a tu vehículo una sola vez.</p>
          <button className="delivery-primary" disabled={busy} onClick={() => void act('receive')}>{busy ? 'Confirmando…' : 'Recibí todo'}</button>
          <button className="delivery-secondary" disabled={busy} onClick={() => setView('difference')}>Las cantidades no coinciden</button>
        </div> : <div className="delivery-fields"><label>Cuéntanos la diferencia<textarea maxLength={1000} value={note} onChange={e => setNote(e.target.value)} disabled={busy} /></label>
          <button className="delivery-primary" disabled={busy || note.trim().length < 3} onClick={() => void act('report', { note })}>Enviar diferencia</button><button className="delivery-secondary" disabled={busy} onClick={() => setView('review')}>Volver</button></div>}
    </> : null}
    {admin && state === 'difference' ? <button className="delivery-primary" disabled={busy} onClick={() => onCorrect?.(d)}>Corregir entrega</button> : null}
    {state === 'received' ? <p className="delivery-success">{review?.receiptKind === 'exception' ? 'Recepción registrada por Administración / Supervisión' : 'El destinatario confirmó la recepción'}{d.received_at ? ` · ${date(d.received_at)}` : ''}.{d.vehicle_settlement_id ? ' Entrega ya liquidada.' : ' Las piezas ya están en el vehículo.'}</p> : null}
    {d.vehicle_settlement_id ? <p className="delivery-muted">Esta entrega ya está incluida en una liquidación. No se volverá a sumar al próximo periodo.</p> : null}
    {review ? <details><summary>Quién hizo cada paso</summary><ol className="delivery-audit">{review.events.map((event, index) => <li key={index}>{actions[event.action] ?? event.action} · {date(event.at)}{event.note ? ` · ${event.note}` : ''}<small>Identificador de quien confirmó: {event.actor}</small></li>)}</ol></details> : null}
  </article>;
}

export type { DeliveryLine };
