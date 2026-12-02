import { getIsSyncRunning, processSyncQueue, type SyncRunResult } from '@/lib/offline/syncProcessor';
import { getSyncQueueStats } from '@/lib/offline/sync-engine';
import { getSharedRefreshState, refreshSharedData } from '@/lib/offline/sharedRefresh';
import { getSyncIdentity } from '@/lib/offline/syncIdentity';
import { recordSyncCycle, healthErrorCategory } from '@/lib/offline/deviceTelemetry';
import type { CycleState, HealthCategory } from '@/lib/offline/deviceTelemetryTypes';

export type SyncCycleOptions = {
  includeTeam?: boolean;
  includePlanning?: boolean;
  retryErrors?: boolean;
  errorsOnly?: boolean;
  automatic?: boolean;
};
export type SyncCycleResult = SyncRunResult & {
  complete: boolean;
  remaining?: number;
  download?: Awaited<ReturnType<typeof refreshSharedData>>;
};
type Job = {
  generation: number;
  options: SyncCycleOptions;
  followup?: SyncCycleOptions;
  promise: Promise<SyncCycleResult>;
};
let inFlight: Job | null = null;
let healthyDownload: { generation: number; at: number; team: boolean; planning: boolean } | null = null;

function publish() { window.dispatchEvent(new CustomEvent('offline-cycle-status')); }
function skipped(reason: SyncRunResult['reason']): SyncCycleResult {
  return { started: false, reason, complete: false };
}
function covers(current: SyncCycleOptions, requested: SyncCycleOptions) {
  return (!requested.includeTeam || current.includeTeam) && (!requested.includePlanning || current.includePlanning)
    && (!(requested.retryErrors || requested.errorsOnly) || current.retryErrors || current.errorsOnly)
    && (requested.automatic || !current.automatic);
}
function merge(left: SyncCycleOptions, right: SyncCycleOptions): SyncCycleOptions {
  return { includeTeam: !!(left.includeTeam || right.includeTeam), includePlanning: !!(left.includePlanning || right.includePlanning),
    retryErrors: !!(left.retryErrors || right.retryErrors), errorsOnly: !!(left.errorsOnly || right.errorsOnly),
    automatic: !!left.automatic && !!right.automatic };
}

export function getIsUnifiedSyncRunning() {
  return inFlight?.generation === getSyncIdentity().generation || getIsSyncRunning() || getSharedRefreshState().running;
}

// A manual request may need a second pass after a narrower automatic cycle.
export async function runSyncCycle(userId: string, options: SyncCycleOptions = {}): Promise<SyncCycleResult> {
  // Normalize before coalescing so automatic callers cannot request error retries.
  options = { ...options, retryErrors: !options.automatic && !!options.retryErrors, errorsOnly: !options.automatic && !!options.errorsOnly };
  const identity = getSyncIdentity();
  const current = () => getSyncIdentity().generation === identity.generation && getSyncIdentity().userId === userId;
  if (identity.userId !== userId || !userId) return skipped('session');
  if (!navigator.onLine) return skipped('offline');
  while (inFlight) {
    const pending = inFlight;
    if (pending.generation === identity.generation && !covers(pending.options, options)) {
      pending.followup = pending.followup ? merge(pending.followup, options) : options;
    }
    let result: SyncCycleResult | undefined;
    try { result = await pending.promise; } catch (error) {
      if (pending.generation === identity.generation && covers(pending.options, options)) throw error;
    }
    if (!current()) return skipped('session');
    if (!navigator.onLine) return skipped('offline');
    if (result && pending.generation === identity.generation && covers(pending.options, options)) return result;
    if (pending.generation === identity.generation && pending.followup) options = merge(options, pending.followup);
  }
  if (getIsSyncRunning()) return skipped('busy');
  // Automatic work never inherits an explicit error retry from a caller.
  const effective = { ...options, retryErrors: !options.automatic && !!options.retryErrors,
    errorsOnly: !options.automatic && !!options.errorsOnly };
  const job: Job = { generation: identity.generation, options: effective, promise: Promise.resolve(skipped('busy')) };
  inFlight = job;
  job.promise = Promise.resolve().then(async (): Promise<SyncCycleResult> => {
    const cycleId = crypto.randomUUID(), startedAt = Date.now();
    let outcome: CycleState = 'error', category: HealthCategory | undefined;
    recordSyncCycle(userId, { id: cycleId, state: 'running', durationMs: null });
    const finish = (result: SyncCycleResult) => {
      outcome = !result.started ? 'blocked' : result.complete ? 'success' : result.download?.error ? 'error' : 'incomplete';
      if (result.download?.error) category = healthErrorCategory({code:result.download.errorCode,message:result.download.error});
      return result;
    };
    try {
      if (!current()) return finish(skipped('session'));
      if (!navigator.onLine) return finish(skipped('offline'));
      const upload = await processSyncQueue({ retryErrors: effective.retryErrors, errorsOnly: effective.errorsOnly });
      if (!current()) return finish(skipped('session'));
      if (!upload.started) return finish({ ...upload, complete: false });
      if (!navigator.onLine) return finish({ ...upload, complete: false, reason: 'offline' });
      const refreshState = getSharedRefreshState();
      const recent = !refreshState.error && !refreshState.warnings.length
        && healthyDownload?.generation === identity.generation && Date.now() - healthyDownload.at < 30000
        && (!effective.includeTeam || healthyDownload.team) && (!effective.includePlanning || healthyDownload.planning);
      let download: SyncCycleResult['download'];
      if (!effective.automatic || !recent) {
        download = await refreshSharedData(userId, !!effective.includeTeam, !!effective.includePlanning);
        if (!current()) return finish(skipped('session'));
        if (download.errorCode === 'SYNC_BUSY') {
          healthyDownload = null;
          return finish({ ...upload, ...skipped('busy'), download });
        }
        if (!download.error && !download.warnings.length && navigator.onLine && download.lastSuccessAt) {
          healthyDownload = { generation: identity.generation, at: Date.now(), team: !!effective.includeTeam, planning: !!effective.includePlanning };
        } else healthyDownload = null;
      }
      const stats = await getSyncQueueStats();
      if (!current()) return finish(skipped('session'));
      const remaining = stats.pending + stats.errors;
      return finish({ ...upload, download, remaining, complete: navigator.onLine && remaining === 0
        && !getIsSyncRunning() && !download?.error && !download?.warnings.length });
    } catch (error) {
      category = healthErrorCategory(error);
      if (!current()) return skipped('session');
      throw error;
    } finally {
      recordSyncCycle(userId, { id: cycleId, state: outcome, durationMs: Math.min(86400000, Math.max(0, Date.now() - startedAt)), category });
      if (inFlight === job) inFlight = null;
      publish();
    }
  });
  publish();
  return job.promise;
}

export function startUnifiedSync(userId: string, includeTeam = false, includePlanning = false) {
  const identity = getSyncIdentity();
  let stopped = false;
  let scheduled = false;
  let completionTimer: number | undefined;
  const run = () => {
    if (stopped || scheduled || inFlight || !navigator.onLine || document.visibilityState === 'hidden'
      || getSyncIdentity().generation !== identity.generation) return;
    scheduled = true;
    void Promise.resolve().then(async () => {
      try {
        if (!stopped && navigator.onLine && document.visibilityState !== 'hidden') {
          await runSyncCycle(userId, { includeTeam, includePlanning, automatic: true });
        }
      } catch (error) {
        console.warn('[sync] cycle failed; pending data retained', error);
      } finally { scheduled = false; }
    });
  };
  // The processor emits this synchronously before resolving our own upload.
  const onUploadFinished = () => {
    if (inFlight || completionTimer !== undefined) return;
    // A direct upload's completion event precedes release of its cross-tab lease.
    completionTimer = window.setTimeout(() => {
      completionTimer = undefined;
      healthyDownload = null;
      run();
    }, 50);
  };
  const timer = window.setInterval(run, 15000);
  window.addEventListener('online', run);
  window.addEventListener('focus', run);
  window.addEventListener('offline-sync-finished', onUploadFinished);
  document.addEventListener('visibilitychange', run);
  run();
  return () => {
    stopped = true;
    window.clearInterval(timer);
    if (completionTimer !== undefined) window.clearTimeout(completionTimer);
    window.removeEventListener('online', run);
    window.removeEventListener('focus', run);
    window.removeEventListener('offline-sync-finished', onUploadFinished);
    document.removeEventListener('visibilitychange', run);
  };
}
