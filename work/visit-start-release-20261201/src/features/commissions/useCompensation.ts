import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@/app/providers/AuthProvider';
import { getSyncIdentity } from '@/lib/offline/syncIdentity';
import { getCompensationRevision, readCompensation, type CompensationSnapshot } from './compensationApi';
import { cancelCompensationRefresh, queueCompensationRefresh } from './compensationRefreshQueue';

export function useCompensation(target: string | null, enabled = true) {
  const { user, roles, currentOperator, currentMembership } = useAuth();
  const identity = getSyncIdentity();
  const scope = JSON.stringify([user?.id, roles, currentOperator?.id, currentMembership?.operator_id, identity.generation]);
  const key = JSON.stringify([scope, target, enabled]);
  const active = useRef(key); active.current = key;
  const [state, setState] = useState<{key: string; data: CompensationSnapshot | null; error: string; busy: boolean}>({key:'',data:null,error:'',busy:false});
  const action = useRef<(force?: boolean) => Promise<void>>(async () => {});
  useEffect(() => {
    let disposed = false, sequence = 0, dirty = false;
    let running: {promise: Promise<void>; forced: boolean; revision: number} | null = null;
    const generation = getSyncIdentity().generation;
    const currentScope = () => !disposed && active.current === key && getSyncIdentity().generation === generation;
    setState({key,data:null,error:'',busy:enabled && Boolean(user) && identity.userId === user?.id});
    if (!enabled || !user || identity.userId !== user.id) { action.current = async () => {}; return; }
    const load = (force = false): Promise<void> => {
      if (!currentScope()) return Promise.resolve();
      if (force) { cancelCompensationRefresh(scheduled); dirty = false; }
      const revision = getCompensationRevision();
      if (running && running.revision === revision && (!force || running.forced)) return running.promise;
      const request = ++sequence;
      const current = () => currentScope() && request === sequence && revision === getCompensationRevision();
      setState(s => ({...s,key,busy:true}));
      const promise = (async () => {
        try {
          const data = await readCompensation(target,scope,force);
          if (current()) setState({key,data,error:'',busy:false});
        } catch (e) {
          if (!current()) return;
          const code = String((e as {code?:string})?.code ?? '');
          setState(s => ({key,data:code==='42501'||code.startsWith('PGRST30')?null:s.data,
            error:(e as Error)?.message || 'No se pudo confirmar el saldo.',busy:false}));
        } finally { if (request === sequence) running = null; }
      })();
      running = {promise, forced:force, revision}; return promise;
    };
    const scheduled = () => { if (document.visibilityState !== 'hidden') void load(true); };
    action.current = load; void load();
    const refresh = () => { if (document.visibilityState !== 'hidden') void load(dirty); };
    const changed = () => {
      // Discard pre-payment responses before grouping confirmed notifications.
      sequence++; running = null; dirty = true;
      setState(s => ({...s,key,busy:true}));
      cancelCompensationRefresh(scheduled);
      if (document.visibilityState !== 'hidden') queueCompensationRefresh(scheduled);
    };
    const interval = window.setInterval(refresh,30000);
    window.addEventListener('matca:compensation-updated',changed);
    window.addEventListener('online',refresh);window.addEventListener('offline',refresh);window.addEventListener('focus',refresh);
    document.addEventListener('visibilitychange',refresh);
    return () => { disposed=true;sequence++;cancelCompensationRefresh(scheduled);window.clearInterval(interval);
      window.removeEventListener('matca:compensation-updated',changed);window.removeEventListener('online',refresh);window.removeEventListener('offline',refresh);
      window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh); };
  }, [key]);
  const current = state.key===key ? state : {data:null,error:'',busy:enabled && Boolean(user)};
  const account = current.data?.people.find(p => p.userId===target) ?? null;
  return {...current,account,ready:Boolean(account && !current.error && !current.busy && account.incompleteSales===0),refresh:useCallback(() => action.current(true),[])};
}
