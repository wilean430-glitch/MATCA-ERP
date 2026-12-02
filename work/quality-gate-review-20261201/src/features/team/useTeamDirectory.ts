import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@/app/providers/AuthProvider';
import { getSyncIdentity } from '@/lib/offline/syncIdentity';
import { useStableDataState } from '@/lib/react/useStableDataState';
import { STAFF_WORKSPACE_CHANGED } from '@/features/production/staffApi';
import { loadTeamDirectory, type TeamSnapshot } from './teamApi';

export function useTeamDirectory() {
  const { user, roles, currentOperator, currentMembership } = useAuth();
  const identity = getSyncIdentity();
  const scope = JSON.stringify([user?.id, roles, currentOperator?.id, currentMembership?.operator_id, identity.generation]);
  const activeScope = useRef(scope); activeScope.current = scope;
  const mounted = useRef(false), sequence = useRef(0);
  const pending = useRef<{ scope: string; promise: Promise<void> } | null>(null);
  const [snapshot, setSnapshot] = useStableDataState<{ scope: string; data: TeamSnapshot } | null>(null);
  const [error, setError] = useState(''), [loading, setLoading] = useState(true), [loadedAt, setLoadedAt] = useState('');
  const refresh = useCallback((force = false): Promise<void> => {
    if (!mounted.current || activeScope.current !== scope || !user?.id) return Promise.resolve();
    if (!force && pending.current?.scope === scope) return pending.current.promise;
    const request = ++sequence.current, generation = getSyncIdentity().generation;
    const current = () => mounted.current && activeScope.current === scope && request === sequence.current && getSyncIdentity().generation === generation;
    setLoading(true); setError('');
    const promise = (async () => {
      try {
        const data = await loadTeamDirectory();
        if (current()) { setSnapshot({ scope, data }); setLoadedAt(new Date().toISOString()); }
      } catch (error) {
        if (!current()) return;
        const code = String((error as {code?:string})?.code ?? '');
        if (code === '42501' || code.startsWith('PGRST30')) setSnapshot(null);
        setError(error instanceof Error ? error.message : 'No fue posible consultar Equipo.');
      } finally { if (current()) setLoading(false); }
    })();
    pending.current = { scope, promise };
    void promise.finally(() => { if (pending.current?.promise === promise) pending.current = null; });
    return promise;
  }, [scope, user?.id, setSnapshot]);
  useEffect(() => {
    mounted.current = true; setSnapshot(null); setError(''); setLoadedAt(''); setLoading(Boolean(user?.id));
    void refresh();
    let timer: number | undefined, dirty = false;
    const confirmed = () => {
      dirty = true; window.clearTimeout(timer);
      if (document.visibilityState !== 'hidden') timer = window.setTimeout(() => { dirty = false; void refresh(true); }, 100);
    };
    const visible = () => { if (dirty && document.visibilityState !== 'hidden') confirmed(); };
    const online = () => { void refresh(); };
    window.addEventListener(STAFF_WORKSPACE_CHANGED, confirmed);
    window.addEventListener('online', online);
    document.addEventListener('visibilitychange', visible);
    return () => {
      mounted.current = false; sequence.current++; pending.current = null; window.clearTimeout(timer);
      window.removeEventListener(STAFF_WORKSPACE_CHANGED, confirmed); window.removeEventListener('online', online);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [refresh, setSnapshot, user?.id]);
  return { data: snapshot?.scope === scope && snapshot.data.actor_id === user?.id ? snapshot.data : null, error, loading, loadedAt, refresh, scope };
}
