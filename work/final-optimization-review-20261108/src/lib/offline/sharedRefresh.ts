import { pullSharedSnapshot } from '@/lib/offline/incrementalPull';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';

type RefreshState = { userId: string | null; running: boolean; lastSuccessAt: string | null; error: string | null; errorCode?: string; warnings: string[] };
let state: RefreshState = { userId: null, running: false, lastSuccessAt: null, error: null, warnings: [] };
type RefreshJob = { generation: number; version: number; includeTeam: boolean; includePlanning: boolean; promise: Promise<RefreshState> };
let inFlight: RefreshJob | null = null;
let stateGeneration = getSyncIdentity().generation;
let lastAttempt = 0;
let confirmationVersion = 0;
let confirmed: { generation: number; includeTeam: boolean; includePlanning: boolean; at: number } | null = null;

// A completed upload makes a preceding download unsuitable for reuse.
export function invalidateSharedRefresh() {
  confirmed = null;
  confirmationVersion += 1;
}

export function getSharedRefreshState() {
  const identity = getSyncIdentity();
  if (stateGeneration !== identity.generation) {
    state = { userId: identity.userId, running: false, lastSuccessAt: null, error: null, warnings: [] };
    stateGeneration = identity.generation;
    lastAttempt = 0;
    invalidateSharedRefresh();
  }
  return state;
}
function publish() { window.dispatchEvent(new CustomEvent('offline-refresh-status')); }

export async function refreshSharedData(userId: string, includeTeam = false, includePlanning = false,
  options: { maxAgeMs?: number } = {}): Promise<RefreshState> {
  const identity = getSyncIdentity();
  getSharedRefreshState();
  if (identity.userId !== userId) throw new Error('La cuenta cambio durante la descarga.');
  if (!navigator.onLine) return state;
  while (inFlight) {
    const pending = inFlight;
    try { await pending.promise; } catch (error) {
      if (pending.generation === identity.generation) throw error;
    }
    assertSyncIdentity(identity);
    if (!navigator.onLine) return getSharedRefreshState();
    if (pending.generation === identity.generation && pending.version === confirmationVersion
      && (!includeTeam || pending.includeTeam) && (!includePlanning || pending.includePlanning)) return state;
  }
  const maxAge = Number.isFinite(options.maxAgeMs) ? Math.min(30000, Math.max(0, options.maxAgeMs ?? 0)) : 0;
  // Reuse only an exact scope. A smaller role scope must revalidate with the server.
  if (maxAge > 0 && confirmed?.generation === identity.generation
    && confirmed.includeTeam === includeTeam && confirmed.includePlanning === includePlanning
    && Date.now() >= confirmed.at && Date.now() - confirmed.at < maxAge
    && !state.error && state.warnings.length === 0) return state;
  state = { ...getSharedRefreshState(), userId, running: true, error: null, errorCode: undefined };
  publish(); lastAttempt = Date.now();
  const job: RefreshJob = { generation: identity.generation, version: confirmationVersion, includeTeam, includePlanning, promise: Promise.resolve(state) };
  inFlight = job;
  job.promise = (async () => {
    try {
      const result = await pullSharedSnapshot(userId, { includeTeam, includePlanning });
      assertSyncIdentity(identity);
      state = { ...state, lastSuccessAt: new Date().toISOString(), warnings: result.warnings ?? [] };
      confirmed = !state.warnings.length && job.version === confirmationVersion
        ? { generation: identity.generation, includeTeam, includePlanning, at: Date.now() } : null;
      window.dispatchEvent(new CustomEvent('offline-data-refreshed'));
    } catch (error) {
      assertSyncIdentity(identity);
      confirmed = null;
      if (getSyncIdentity().generation === identity.generation) state = { ...state,
        error: error instanceof Error ? error.message : String((error as { message?: string })?.message ?? error),
        errorCode: (error as { code?: string } | null)?.code };
    } finally {
      getSharedRefreshState();
      if (stateGeneration === identity.generation) state = { ...state, running: false };
      if (inFlight === job) inFlight = null;
      publish();
    }
    return state;
  })();
  return job.promise;
}

export function startSharedRefresh(userId: string, includeTeam: boolean, includePlanning = false) {
  let stopped = false;
  const run = () => {
    getSharedRefreshState();
    if (stopped || document.visibilityState === 'hidden' || Date.now() - lastAttempt < 60000 && state.userId === userId) return;
    void refreshSharedData(userId, includeTeam, includePlanning).catch(() => {});
  };
  const reconnect = () => { lastAttempt = 0; run(); };
  const timer = window.setInterval(run, 60000);
  window.addEventListener('online', reconnect);
  window.addEventListener('focus', run);
  window.addEventListener('offline-sync-finished', reconnect);
  document.addEventListener('visibilitychange', run);
  run();
  return () => {
    stopped = true; window.clearInterval(timer);
    window.removeEventListener('online', reconnect);
    window.removeEventListener('focus', run);
    window.removeEventListener('offline-sync-finished', reconnect);
    document.removeEventListener('visibilitychange', run);
  };
}
