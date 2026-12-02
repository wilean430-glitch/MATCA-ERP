import { useEffect, useState } from 'react';
import { Pin, Save } from 'lucide-react';
import { supabase } from '@/lib/supabase/client';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { businessDateKey } from '@/domain/seller-operation/journeyPeriod';
import { readItineraryControl, readProspectorItinerary, saveItineraryControl } from './itineraryRepository';
import type { ItineraryControl } from './itineraryModel';

type AdminRoute = { id: string; name: string; operator: string; stores: {id: string; name: string}[]; order: string[]; control: ItineraryControl };
export function ProspectorItineraryAdmin({ sellerId }: { sellerId: string }) {
  const [routes, setRoutes] = useState<AdminRoute[]>([]), [message, setMessage] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true; setRoutes([]); setMessage('');
    const identity = getSyncIdentity();
    const load = async () => {
      try {
        const assignments = await supabase.from('route_assignments').select('route_id').eq('user_id', sellerId).eq('is_active', true);
        if (assignments.error) throw assignments.error;
        const ids = (assignments.data ?? []).map(a => a.route_id);
        const result = await supabase.from('routes').select('id,name,owner_operator_id').is('deleted_at', null).eq('is_active', true)
          .or(`default_seller_id.eq.${sellerId}${ids.length ? `,id.in.(${ids.join(',')})` : ''}`);
        if (result.error) throw result.error;
        const rows: AdminRoute[] = [];
        for (const route of result.data ?? []) {
          const [control, plan, fixed, prospects] = await Promise.all([
            readItineraryControl(route.id, sellerId, route.owner_operator_id), readProspectorItinerary(route.id, sellerId, businessDateKey()),
            supabase.from('route_stores').select('store_id,stores(id,name)').eq('route_id', route.id).eq('is_active', true).order('sequence'),
            supabase.from('prospects').select('store_id,commercial_name,name').eq('prospectist_user_id', sellerId).eq('suggested_route_id', route.id).eq('status', 'EN_PRUEBA').is('deleted_at', null),
          ]);
          if (fixed.error || prospects.error) throw fixed.error ?? prospects.error;
          const catalog = new Map<string, {id: string; name: string}>();
          for (const stop of fixed.data ?? []) {
            const store = stop.stores as unknown as {id: string; name: string} | null;
            if (store) catalog.set(stop.store_id, store);
          }
          for (const prospect of prospects.data ?? []) if (prospect.store_id && !catalog.has(prospect.store_id))
            catalog.set(prospect.store_id, { id: prospect.store_id, name: prospect.commercial_name ?? prospect.name });
          rows.push({ id: route.id, name: route.name, operator: route.owner_operator_id, stores: [...catalog.values()], order: plan?.store_ids ?? [], control });
        }
        assertSyncIdentity(identity); if (alive) setRoutes(rows);
      } catch (error) { if (alive) setMessage(error instanceof Error ? error.message : 'No se pudieron consultar los permisos de recorrido.'); }
    };
    if (sellerId) void load();
    return () => { alive = false; };
  }, [sellerId]);
  const update = (id: string, change: Partial<ItineraryControl>) => setRoutes(current => current.map(r => r.id === id ? { ...r, control: { ...r.control, ...change } } : r));
  const save = async (route: AdminRoute) => {
    setBusy(true); setMessage('');
    try { await saveItineraryControl(route.control); setMessage('Permiso y paradas fijadas guardados.'); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'No se guardaron los permisos.'); }
    finally { setBusy(false); }
  };
  return <section className="prospectist-panel" aria-label="Permisos de recorrido">
    <h3>Recorrido del prospectista</h3>
    {message && <p role="status">{message}</p>}
    {routes.map(route => <div key={route.id} className="prospector-day-plan">
      <h4>{route.name}</h4>
      <label><input type="checkbox" checked={route.control.can_optimize} disabled={busy}
        onChange={e => update(route.id, { can_optimize: e.target.checked })} /> Optimizar recorrido del dia</label>
      <details><summary><Pin size={15} /> Paradas fijadas · {route.control.pinned_store_ids.length}</summary>
        {route.stores.map(store => <label key={store.id} style={{ display: 'flex', gap: 8, padding: '8px 0', overflowWrap: 'anywhere' }}>
          <input type="checkbox" checked={route.control.pinned_store_ids.includes(store.id)} disabled={busy}
            onChange={e => update(route.id, { pinned_store_ids: e.target.checked ? [...route.control.pinned_store_ids, store.id] : route.control.pinned_store_ids.filter(id => id !== store.id) })} />{store.name}</label>)}
      </details>
      {route.order.length > 0 && <details><summary>Recorrido confirmado de hoy</summary><ol>{route.order.map(id => <li key={id}>{route.stores.find(s => s.id === id)?.name ?? 'Tienda no disponible'}</li>)}</ol></details>}
      <div className="itinerary-actions"><button type="button" disabled={busy} onClick={() => void save(route)}><Save size={17} />Guardar permiso</button></div>
    </div>)}
  </section>;
}
