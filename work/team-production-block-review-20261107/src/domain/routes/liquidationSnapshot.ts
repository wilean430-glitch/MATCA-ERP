import type { DailyClosureCandidate } from '@/domain/routes/routeClosure';

export function readLiquidationSnapshot(closure: Record<string, unknown>) {
  if (closure.daily_closure_status !== 'closed') return null;
  const raw = closure.daily_closure_snapshot;
  if (!raw || typeof raw !== 'object') return null;
  const snapshot = raw as Record<string, unknown>;
  const merchandise = snapshot.merchandise as DailyClosureCandidate['merchandise'] | undefined;
  if (!Array.isArray(merchandise?.finalStock) || !Array.isArray(merchandise.expectedFinalStock)
    || !snapshot.money || !snapshot.totals || !snapshot.documents || !Array.isArray(snapshot.differences)) return null;
  return {
    merchandise, money: snapshot.money as DailyClosureCandidate['money'],
    totals: snapshot.totals as DailyClosureCandidate['totals'],
    documents: snapshot.documents as DailyClosureCandidate['documents'],
    differences: snapshot.differences as DailyClosureCandidate['differences'],
    investigations: (snapshot.investigations ?? []) as DailyClosureCandidate['investigations'],
    justification: (snapshot.justification ?? null) as DailyClosureCandidate['justification'],
    ...(snapshot.visits ? {visits: snapshot.visits as DailyClosureCandidate['visits']} : {}),
  };
}
