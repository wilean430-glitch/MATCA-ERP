import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@/app/providers/AuthProvider';
import { readCompensation, type CompensationSnapshot } from './compensationApi';

export function useCompensation(target: string | null, enabled = true) {
  const { user, roles, currentOperator } = useAuth();
  const key = `${user?.id}:${roles.join(',')}:${currentOperator?.id}:${target}:${enabled}`;
  const [state, setState] = useState<{key: string; data: CompensationSnapshot | null; error: string; busy: boolean}>({key:'',data:null,error:'',busy:false});
  const action = useRef<(force?: boolean) => Promise<void>>(async () => {});
  useEffect(() => {
    let disposed = false, running: Promise<void> | null = null;
    setState({key,data:null,error:'',busy:enabled});
    if (!enabled || !user) { action.current = async () => {}; return; }
    const load = async (force = false): Promise<void> => {
      if (disposed) return;
      if (running) { if (force) { await running; return load(); } return running; }
      const task = (async () => {
        setState(s => ({...s,key,busy:true}));
        try { const data = await readCompensation(target,key,force); if (!disposed) setState({key,data,error:'',busy:false}); }
        catch (e) { if (!disposed) setState(s => ({key,data:(e as {code?:string})?.code==='42501'?null:s.data,
          error:(e as Error)?.message || 'No se pudo confirmar el saldo.',busy:false})); }
        finally { running = null; }
      })();
      running = task; return task;
    };
    action.current = load; void load();
    const refresh = () => { if (document.visibilityState !== 'hidden') void load(); };
    const interval = window.setInterval(refresh,30000);
    const changed = () => { void load(true); };
    window.addEventListener('matca:compensation-updated',changed);
    window.addEventListener('online',refresh);window.addEventListener('offline',refresh);window.addEventListener('focus',refresh);
    document.addEventListener('visibilitychange',refresh);
    return () => { disposed=true;window.clearInterval(interval);window.removeEventListener('matca:compensation-updated',changed);window.removeEventListener('online',refresh);window.removeEventListener('offline',refresh);
      window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh); };
  }, [key]);
  const current = state.key===key ? state : {data:null,error:'',busy:enabled};
  const account = current.data?.people.find(p => p.userId===target) ?? null;
  return {...current,account,ready:Boolean(account && !current.error && account.incompleteSales===0),refresh:useCallback(() => action.current(true),[])};
}
