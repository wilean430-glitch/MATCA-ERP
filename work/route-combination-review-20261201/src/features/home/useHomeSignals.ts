import { useEffect, useRef, useState } from 'react';
import { liveQuery } from 'dexie';
import { useAuth } from '@/app/providers/AuthProvider';
import { getSyncIdentity } from '@/lib/offline/syncIdentity';
import { refreshAccessibleSellerActivity } from '@/lib/offline/sharedCommercialData';
import { readHomeSignals, type HomeSignals } from './homeSignals';
import { businessDateKey } from '@/domain/seller-operation/journeyPeriod';

const EMPTY: HomeSignals = { pendingLiquidations: 0, pendingLoads: 0, syncIssues: 0, inventoryRisks: 0, salesToday: 0 };
export function useHomeSignals() {
  const { user, primaryRole, roles, currentOperator, currentMembership } = useAuth();
  const identity = getSyncIdentity();
  const [day, setDay] = useState(() => businessDateKey());
  const scope = JSON.stringify([user?.id, primaryRole, roles, currentOperator?.id, currentMembership?.operator_id, identity.generation, day]);
  const active = useRef(scope); active.current = scope;
  const [state, setState] = useState<{scope: string; data: HomeSignals} | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    const generation = getSyncIdentity().generation;
    const current = () => !cancelled && active.current === scope && getSyncIdentity().generation === generation;
    setFailure(null); setState(null);
    if (primaryRole !== 'Administrador' || !user?.id || identity.userId !== user.id) return;
    const subscription = liveQuery(readHomeSignals).subscribe({
      next(data) {
        if (current()) setState(previous => previous?.scope === scope && JSON.stringify(previous.data) === JSON.stringify(data) ? previous : { scope, data });
      },
      error() { if (current()) { setState(null); setFailure(scope); } },
    });
    // The local summary opens immediately while the shared cycle refreshes it.
    void refreshAccessibleSellerActivity().catch(() => { if (current()) setFailure(scope); });
    return () => { cancelled = true; subscription.unsubscribe(); };
  }, [scope]);
  useEffect(() => {
    const checkDay = () => { if (document.visibilityState !== 'hidden') setDay(businessDateKey()); };
    const timer = window.setInterval(checkDay, 60000);
    document.addEventListener('visibilitychange', checkDay);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', checkDay); };
  }, []);
  const ready = state?.scope === scope;
  return { signals: ready ? state.data : EMPTY, signalsReady: ready, signalsError: failure === scope };
}
