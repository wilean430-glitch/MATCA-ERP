import { useEffect, useState } from 'react';
import { useAuth } from '@/app/providers/AuthProvider';
import { getSyncIdentity } from '@/lib/offline/syncIdentity';
import type { SalesSource } from './salesReportModel';
import type { SalesDateRange } from './reportDateRange';
import type { createReportArchiveReader } from './reportArchiveReader';

export function useReportArchive<T extends SalesDateRange>(selection: T, refresh: number, read: ReturnType<typeof createReportArchiveReader>, valid = true) {
  const { user } = useAuth(), identity = getSyncIdentity();
  const scope = JSON.stringify([user?.id, identity.userId, identity.generation]);
  const [state, setState] = useState<{ scope: string; source: SalesSource | null; selection: T; loading: boolean; error: string }>({ scope, source: null, selection, loading: true, error: '' });
  useEffect(() => {
    if (!valid) return;
    let active = true;
    const current = () => active && getSyncIdentity().generation === identity.generation;
    setState(previous => previous.scope === scope ? { ...previous, loading: true, error: '' } : { scope, source: null, selection, loading: true, error: '' });
    const subscription = read(selection);
    subscription.promise.then(source => {
      if (current()) setState({ scope, source, selection, loading: false, error: '' });
    }).catch(error => {
      if (current()) setState(previous => ({ ...previous, loading: false, error: String(error?.message ?? 'No fue posible consultar las ventas.') }));
    });
    return () => { active = false; subscription.release(); };
  }, [scope, selection, refresh, read, valid]);
  return state.scope === scope ? state : { scope, source: null, selection, loading: true, error: '' };
}
