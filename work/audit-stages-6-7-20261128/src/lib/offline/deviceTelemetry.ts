import { offlineDb } from '@/lib/offline/db';
import { getSyncIdentity, assertSyncIdentity } from '@/lib/offline/syncIdentity';
import { getSyncRecordOwner, classifySyncError } from '@/lib/offline/sync-engine';
import { getUnifiedSyncStats as getSyncQueueStats } from '@/lib/offline/unifiedSyncStats';
import { getLocalStorageHealth } from '@/lib/offline/localStorageHealth';
import { APP_RELEASE } from '@/lib/pwa/registerPwa';
import { supabase } from '@/lib/supabase/client';
import type { CycleHealth, DeviceHealthStatus, HealthCategory } from '@/lib/offline/deviceTelemetryTypes';

const stateKey = (userId: string) => 'telemetry:state:' + userId;
const leaseKey = (userId: string) => 'telemetry:send:' + userId;
type LocalHealth = { deviceId: string | null; cycle?: CycleHealth; observed?: DeviceHealthStatus; lastSentAt?: string; reportError?: HealthCategory | null };
let cycleWrites: Promise<unknown> = Promise.resolve();
const changed = () => window.dispatchEvent(new CustomEvent('offline-telemetry-status'));

export function healthErrorCategory(error: unknown): HealthCategory {
  const classified = classifySyncError(error);
  const code = classified.code;
  const message = classified.message.toLowerCase();
  if (code === 'SYNC_RECOVERY_REVIEW') return 'recovery';
  if (code === 'SYNC_OWNER_UNKNOWN' || code === '42501' || code?.startsWith('PGRST30')) return 'auth';
  if (code === 'PT409' || code === '40001' || code === '40P01' || code === '55P03') return 'conflict';
  if (code === 'SYNC_DEPENDENCY_PENDING') return 'dependency';
  if (message.includes('quota') || message.includes('disk full')) return 'storage';
  if (code === 'SYNC_DOWNLOAD_TIMEOUT' || classified.retryable) return 'network';
  if (code?.startsWith('22') || code?.startsWith('23')) return 'validation';
  return 'other';
}

export function recordSyncCycle(userId: string, cycle: CycleHealth) {
  const identity = getSyncIdentity();
  if (identity.userId !== userId) return;
  // Bookkeeping is serialized, local-only and never awaited by a sale or sync.
  cycleWrites = cycleWrites.catch(() => {}).then(() => offlineDb.transaction('rw', offlineDb.syncMetadata, async () => {
    assertSyncIdentity(identity);
    const key = stateKey(userId), old = await offlineDb.syncMetadata.get(key);
    await offlineDb.syncMetadata.put({ key, owner: userId, expiresAt: 0, value: { ...old?.value, cycle } });
    assertSyncIdentity(identity);
  })).then(changed).catch(() => {});
}

export async function getLocalDeviceHealth(userId: string): Promise<LocalHealth> {
  const identity = getSyncIdentity(); assertSyncIdentity(identity);
  if (identity.userId !== userId) throw new Error('Cambio la cuenta del dispositivo.');
  await cycleWrites;
  const [device, state] = await Promise.all([
    offlineDb.syncMetadata.get('telemetry:device'), offlineDb.syncMetadata.get(stateKey(userId)),
  ]);
  assertSyncIdentity(identity);
  return { deviceId: device?.owner ?? null, ...state?.value } as LocalHealth;
}

function dateOrNull(value: unknown) {
  const date = typeof value === 'string' ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) && date.getUTCFullYear() >= 2000 && date.getUTCFullYear() < 2100 ? date.toISOString() : null;
}
export async function collectDeviceHealth(userId: string): Promise<DeviceHealthStatus> {
  const identity = getSyncIdentity();
  if (identity.userId !== userId) throw new Error('Cambio la cuenta del dispositivo.');
  const [stats, state, pulls, storage] = await Promise.all([
    getSyncQueueStats(), getLocalDeviceHealth(userId), offlineDb.syncPullState.where('userId').equals(userId).toArray(),
    getLocalStorageHealth().catch(() => ({ persistent: null, warning: false })),
  ]);
  const owned = [], unknown = [];
  for (const record of stats.records) {
    if (record.status === 'synced') continue;
    const owner = await getSyncRecordOwner(record);
    if (owner === userId) owned.push(record); else if (!owner) unknown.push(record);
  }
  assertSyncIdentity(identity);
  const cycle = state.cycle as CycleHealth | undefined;
  const categories = new Set<HealthCategory>();
  for (const row of owned) {
    if (row.status === 'waiting_for_dependency') categories.add('dependency');
    if (row.errorMessage) categories.add(healthErrorCategory(row.errorMessage));
  }
  if (cycle?.category) categories.add(cycle.category);
  if (stats.supplemental.pending) categories.add('dependency');
  if (stats.supplemental.errors) categories.add('recovery');
  if (unknown.length) categories.add('auth');
  if (storage.warning) categories.add('storage');
  const ua = navigator.userAgent ?? '';
  return {
    protocol: 1, release: APP_RELEASE,
    platform: /android/i.test(ua) ? 'android' : /iphone|ipad|ipod/i.test(ua) ? 'ios' : ua ? 'desktop' : 'unknown',
    visibility: document.visibilityState === 'hidden' ? 'hidden' : 'visible', online: navigator.onLine,
    pending: owned.filter(row => row.status === 'pending').length + stats.supplemental.pending,
    syncing: owned.filter(row => row.status === 'syncing').length,
    waiting: owned.filter(row => row.status === 'waiting_for_dependency').length,
    errors: owned.filter(row => row.status === 'error').length + stats.supplemental.errors, unknown_owner: unknown.length,
    oldest_pending_at: owned.map(row => dateOrNull(row.createdAt)).filter((value): value is string => !!value).sort()[0] ?? null,
    last_download_at: pulls.map(row => dateOrNull(row.snapshotAt)).filter((value): value is string => !!value).sort().at(-1) ?? null,
    storage_persistent: storage.persistent, storage_warning: storage.warning,
    cycle_id: cycle?.id ?? null, cycle_state: cycle?.state ?? 'unknown', cycle_duration_ms: cycle?.durationMs ?? null,
    error_categories: [...categories],
  };
}

export async function reportDeviceHealth(userId: string) {
  const identity = getSyncIdentity();
  if (!userId || identity.userId !== userId) return;
  const status = await collectDeviceHealth(userId);
  assertSyncIdentity(identity);
  // Save the newest observation only, not an unbounded diagnostic outbox.
  const report = await offlineDb.transaction('rw', offlineDb.syncMetadata, async () => {
    assertSyncIdentity(identity);
    const key = stateKey(userId), state = await offlineDb.syncMetadata.get(key);
    await offlineDb.syncMetadata.put({ key, owner: userId, expiresAt: 0, value: { ...state?.value, observed: status } });
    const lock = await offlineDb.syncMetadata.get(leaseKey(userId));
    const remaining = (lock?.expiresAt ?? 0) - Date.now();
    if (!navigator.onLine || remaining > 0 && remaining <= 15000) return null;
    let device = await offlineDb.syncMetadata.get('telemetry:device');
    if (!device) {
      device = { key: 'telemetry:device', owner: crypto.randomUUID(), expiresAt: 0 };
      await offlineDb.syncMetadata.put(device);
    }
    const sequence = (lock?.sequence ?? 0) + 1;
    await offlineDb.syncMetadata.put({ key: leaseKey(userId), owner: device.owner, expiresAt: Date.now() + 15000, sequence });
    assertSyncIdentity(identity);
    return { deviceId: device.owner, sequence };
  });
  if (!report) { changed(); return; }
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const { data, error } = await Promise.race([
      Promise.resolve(supabase.rpc('report_sync_health', { p_user_id: userId, p_device_id: report.deviceId, p_sequence: report.sequence, p_status: status })),
      new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error('Network timeout')), 8000); }),
    ]);
    if (error) throw error;
    const ack = data as { protocol?: number; userId?: string; deviceId?: string; sequence?: number; receivedAt?: string } | null;
    if (ack?.protocol !== 1 || ack.userId !== userId || ack.deviceId !== report.deviceId || ack.sequence !== report.sequence || !dateOrNull(ack.receivedAt)) {
      throw new Error('Invalid telemetry acknowledgement');
    }
    await updateReportState({ lastSentAt: ack.receivedAt, reportError: null });
  } catch (error) {
    await updateReportState({ reportError: healthErrorCategory(error) }).catch(() => {});
  } finally { if (timeout !== undefined) clearTimeout(timeout); changed(); }

  async function updateReportState(patch: Record<string, unknown>) {
    await offlineDb.transaction('rw', offlineDb.syncMetadata, async () => {
      assertSyncIdentity(identity);
      if ((await offlineDb.syncMetadata.get(leaseKey(userId)))?.sequence !== report!.sequence) return;
      const key = stateKey(userId), state = await offlineDb.syncMetadata.get(key);
      await offlineDb.syncMetadata.put({ key, owner: userId, expiresAt: 0, value: { ...state?.value, ...patch } });
      assertSyncIdentity(identity);
    });
  }
}

export function startDeviceTelemetry(userId: string) {
  const identity = getSyncIdentity();
  let stopped = false, busy = false, debounce: number | undefined;
  const run = () => {
    if (stopped || busy || getSyncIdentity().generation !== identity.generation) return;
    busy = true;
    void reportDeviceHealth(userId).catch(() => {}).finally(() => { busy = false; });
  };
  const schedule = () => {
    if (debounce !== undefined) window.clearTimeout(debounce);
    debounce = window.setTimeout(() => { debounce = undefined; run(); }, 500);
  };
  const tick = () => { if (document.visibilityState !== 'hidden') run(); };
  const events = ['online', 'offline', 'offline-cycle-status', 'offline-sync-finished', 'offline-storage-status'];
  for (const event of events) window.addEventListener(event, schedule);
  document.addEventListener('visibilitychange', schedule);
  const interval = window.setInterval(tick, 30000);
  run();
  return () => {
    stopped = true; window.clearInterval(interval);
    if (debounce !== undefined) window.clearTimeout(debounce);
    for (const event of events) window.removeEventListener(event, schedule);
    document.removeEventListener('visibilitychange', schedule);
  };
}
