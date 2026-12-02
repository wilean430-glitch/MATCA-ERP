import { useCallback, useEffect, useRef, useState } from 'react';
import { deliveryAction, type Delivery } from './deliveryApi';
import { DeliveryCard } from './DeliveryCard';
export function WorkerDeliveries({ sellerId, operatorId }: { sellerId: string; operatorId: string | null }) {
  const [rows, setRows] = useState<Delivery[]>([]); const [error, setError] = useState('');
  const lock = useRef(false); const scope = useRef(''); scope.current = `${sellerId}:${operatorId}`;
  const readVersion = useRef(0);
  const refresh = useCallback(async () => {
    if (!operatorId) return; const expected = `${sellerId}:${operatorId}`; const version = ++readVersion.current;
    const next = await deliveryAction('list', { sellerId, operatorId });
    if (scope.current === expected && readVersion.current === version) { setRows(next); setError(''); }
  }, [sellerId, operatorId]);
  useEffect(() => {
    setRows([]);
    const run = () => { if (!lock.current && document.visibilityState === 'visible') void refresh().catch(e => setError(e.message)); };
    run(); const timer = window.setInterval(run, 30000); window.addEventListener('online', run); document.addEventListener('visibilitychange', run);
    return () => { clearInterval(timer); window.removeEventListener('online', run); document.removeEventListener('visibilitychange', run); };
  }, [refresh]);
  async function act(action: string, d: Delivery, extra = {}) {
    if (lock.current) return; lock.current = true;
    readVersion.current++;
    try { setRows(await deliveryAction(action, { id: d.id, revision: d.delivery_review?.revision, ...extra })); }
    finally { lock.current = false; }
  }
  const pending = rows.filter(d => !d.received_at);
  const latest = rows.find(d => d.received_at && d.delivery_review);
  return <section className="delivery-worker" aria-label="Entregas para tu vehículo">
    {error ? <div className="delivery-warning" role="status">{error}<button className="delivery-secondary" onClick={() => void refresh().catch(e => setError(e.message))}>Actualizar entregas</button></div> : null}
    {pending.map(d => <DeliveryCard key={`${d.id}:${d.delivery_review?.revision}`} delivery={d} onAction={act} />)}
    {latest ? <details><summary>Última entrega recibida</summary><DeliveryCard key={latest.id} delivery={latest} onAction={act} /></details> : null}
  </section>;
}
