import { useEffect, useState } from 'react';
import { Pin, Save } from 'lucide-react';
import { supabase } from '@/lib/supabase/client';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { readItineraryControl, saveItineraryControl } from './itineraryRepository';
import type { ItineraryControl } from './itineraryModel';
import './itinerary-settings.css';

type AdminRoute = { id: string; name: string; operator: string; stores: {id: string; name: string}[]; control: ItineraryControl };
export function ProspectorItineraryAdmin({ sellerId }: { sellerId: string }) {
  const [routes, setRoutes] = useState<AdminRoute[]>([]), [message, setMessage] = useState(''), [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true), [reload, setReload] = useState(0);
  const [changedRoutes, setChangedRoutes] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    let alive = true; setRoutes([]); setMessage(''); setLoading(true); setChangedRoutes(new Set());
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
          const [control, fixed, prospects] = await Promise.all([
            readItineraryControl(route.id, sellerId, route.owner_operator_id),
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
          rows.push({ id: route.id, name: route.name, operator: route.owner_operator_id, stores: [...catalog.values()], control });
        }
        assertSyncIdentity(identity); if (alive) setRoutes(rows);
      } catch (error) { if (alive) setMessage(error instanceof Error ? error.message : 'No se pudieron consultar los permisos de recorrido.'); }
      finally { if (alive) setLoading(false); }
    };
    if (sellerId) void load();
    return () => { alive = false; };
  }, [sellerId, reload]);
  const update = (id: string, change: Partial<ItineraryControl>) => {
    setMessage('');setChangedRoutes(current => new Set([...current, id]));
    setRoutes(current => current.map(r => r.id === id ? { ...r, control: { ...r.control, ...change } } : r));
  };
  const save = async (route: AdminRoute) => {
    setBusy(true); setMessage('');
    try { await saveItineraryControl(route.control); setChangedRoutes(current => new Set([...current].filter(id => id !== route.id))); setMessage(`Configuracion guardada para ${route.name}.`); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'No se guardaron los permisos.'); }
    finally { setBusy(false); }
  };
  return <section className="itinerary-controls" aria-label="Permisos de recorrido">
    <p className="itinerary-intro">Elige una ruta. Estos ajustes controlan el recorrido del prospectista.</p>
    {loading && <p role="status" className="itinerary-state">Consultando las rutas…</p>}
    {message && <p role="status" className="itinerary-feedback">{message}</p>}
    {!loading && !routes.length && <div className="itinerary-state"><p>{message ? 'No se pudo confirmar la configuracion.' : 'Este prospectista no tiene rutas activas asignadas.'}</p>
      {message && <button type="button" className="itinerary-secondary" onClick={() => setReload(value => value + 1)}>Reintentar consulta</button>}</div>}
    {routes.map(route => <details key={route.id} className="itinerary-route">
      <summary><strong>{route.name}</strong><span>{route.control.can_optimize ? 'Puede optimizar' : 'Orden fijo'}</span></summary>
      <div className="itinerary-route-body">
      <label className="itinerary-switch"><span><strong>Permitir optimizar el recorrido</strong><small>El prospectista podra recalcular sus visitas pendientes.</small></span><input type="checkbox" role="switch" aria-label={`Permitir optimizar ${route.name}`} checked={route.control.can_optimize} disabled={busy}
        onChange={e => update(route.id, { can_optimize: e.target.checked })} /></label>
      <details className="itinerary-pins"><summary><Pin size={16} /><span>Paradas que conservan su lugar</span><b>{route.control.pinned_store_ids.length}</b></summary>
        <p>Marca solo las tiendas que deben mantener su posicion al recalcular.</p>
        <div className="itinerary-store-list">{route.stores.map(store => <label key={store.id}>
          <input type="checkbox" checked={route.control.pinned_store_ids.includes(store.id)} disabled={busy}
            onChange={e => update(route.id, { pinned_store_ids: e.target.checked ? [...route.control.pinned_store_ids, store.id] : route.control.pinned_store_ids.filter(id => id !== store.id) })} />{store.name}</label>)}</div>
        {!route.stores.length && <p>No hay tiendas disponibles para fijar en esta ruta.</p>}
      </details>
      <div className="itinerary-save-row"><small>{changedRoutes.has(route.id) ? 'Cambios sin guardar' : 'Se aplica al guardar esta ruta.'}</small><button type="button" disabled={busy || !changedRoutes.has(route.id)} onClick={() => void save(route)}><Save size={17} />{busy ? 'Guardando…' : 'Guardar configuracion'}</button></div>
      </div>
    </details>)}
  </section>;
}
