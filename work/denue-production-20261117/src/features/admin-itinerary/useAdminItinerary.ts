import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import { offlineDb } from '@/lib/offline/db';
import { withLocalReadDeadline } from '@/lib/offline/localReadDeadline';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { validItinerary, type AdminItinerary, type ItineraryVisit } from './model';
export function useAdminItinerary(userId: string | undefined, operatorId: string | null, enabled: boolean) {
  const [state, setState] = useState<{ scope: string; plan: AdminItinerary | null; remote: ItineraryVisit[]; local: ItineraryVisit[]; loaded: boolean; error: string; cached: boolean }>({ scope: '', plan: null, remote: [], local: [], loaded: false, error: '', cached: false });
  const request = useRef(0), controller = useRef<AbortController>();
  const scope = `${userId ?? ''}:${operatorId ?? ''}`;
  const refresh = useCallback(async () => {
    if (!enabled || !userId || !operatorId) return;
    controller.current?.abort(); const abort = new AbortController(); controller.current = abort;
    const version = ++request.current, identity = getSyncIdentity(), key = `matca:admin-itinerary:v1:${userId}:${operatorId}`;
    const current = () => { assertSyncIdentity(identity); return version === request.current && !abort.signal.aborted && identity.userId === userId; };
    let cached: AdminItinerary | null = null;
    try { const raw = localStorage.getItem(key); if (raw) { const value = JSON.parse(raw); if (validItinerary(value, userId, operatorId)) cached = value; } } catch { /* An unavailable cache must not stop the online read. */ }
    if (cached && current()) setState(s => ({ ...(s.scope === scope ? s : { remote: [], local: [], error: '' }), scope, plan: cached, loaded: false, cached: true }));
    const timer = setTimeout(() => abort.abort(), 15000);
    let plan = cached;
    try {
      if (navigator.onLine) {
        const { data, error } = await supabase.from('admin_visit_itineraries').select('id,user_id,operator_id,title,created_at,active,payload')
          .eq('user_id', userId).eq('operator_id', operatorId).eq('active', true).order('created_at', { ascending: false }).limit(1).abortSignal(abort.signal).maybeSingle();
        if (error) throw error;
        if (!current()) return;
        if (data && !validItinerary(data, userId, operatorId)) throw new Error('El recorrido guardado no es valido.');
        plan = data as AdminItinerary | null;
        try { if (plan) localStorage.setItem(key, JSON.stringify(plan)); else localStorage.removeItem(key); } catch { /* Online use remains available. */ }
      }
      if (!plan) { if (current()) setState({ scope, plan: null, remote: [], local: [], loaded: true, error: navigator.onLine ? '' : 'Conectate una vez para descargar tu recorrido en este dispositivo.', cached: !navigator.onLine }); return; }
      const selected = plan;
      const localResult = await withLocalReadDeadline(offlineDb.visits.where('seller_id').equals(userId).toArray(), 5000).then(data => ({ data, error: false }), () => ({ data: [], error: true }));
      if (!current()) return;
      const local = localResult.data as unknown as ItineraryVisit[];
      if (!navigator.onLine) { setState(s => ({ scope, plan: selected, local, remote: s.scope === scope ? s.remote : [], loaded: true, error: 'Sin conexion: el avance puede estar incompleto. Se muestran las visitas guardadas en este equipo.', cached: true })); return; }
      const { data, error } = await supabase.from('visits').select('id,store_id,seller_id,operator_id,arrival_at,departure_at,status,updated_at,deleted_at')
        .eq('seller_id', userId).eq('operator_id', operatorId).in('store_id', selected.payload.stops.map(s => s.store_id)).gte('arrival_at', selected.created_at).is('deleted_at', null).abortSignal(abort.signal);
      if (error) throw error;
      if (current()) setState({ scope, plan: selected, remote: (data ?? []) as ItineraryVisit[], local, loaded: true, error: localResult.error ? 'No se pudieron leer las visitas locales. El avance muestra solo lo confirmado en el servidor.' : '', cached: false });
    } catch (e) {
      if (version !== request.current || getSyncIdentity().userId !== userId) return;
      setState(s => ({ ...(s.scope === scope ? s : { plan: null, remote: [], local: [] }), scope, plan: plan ?? (s.scope === scope ? s.plan : null), loaded: true, cached: true,
        error: 'No se pudo actualizar el avance. Conservamos el recorrido; revisa Sync antes de repetir una visita.' }));
    } finally { clearTimeout(timer); }
  }, [userId, operatorId, enabled, scope]);
  useEffect(() => {
    void refresh(); const show = () => { if (document.visibilityState === 'visible') void refresh(); };
    window.addEventListener('online', show); document.addEventListener('visibilitychange', show);
    return () => { ++request.current; controller.current?.abort(); window.removeEventListener('online', show); document.removeEventListener('visibilitychange', show); };
  }, [refresh]);
  return { ...(state.scope === scope && enabled ? state : { plan: null, remote: [], local: [], loaded: !enabled, error: '', cached: false }), refresh };
}
