import { offlineDb } from '@/lib/offline/db';
import { getSyncIdentity, assertSyncIdentity } from '@/lib/offline/syncIdentity';
import { supabase } from '@/lib/supabase/client';

export type SharingStatus = 'off' | 'locating' | 'sharing' | 'offline' | 'paused' | 'denied' | 'unavailable' | 'error';
const preferenceKey = (id: string) => 'location:preference:' + id;
export async function readLocationPreference(userId: string) {
  return (await offlineDb.syncMetadata.get(preferenceKey(userId)))?.value?.enabled === true;
}
export async function setLocationPreference(userId: string, enabled: boolean) {
  const identity = getSyncIdentity();
  if (identity.userId !== userId) throw new Error('Cambio la cuenta.');
  await offlineDb.transaction('rw', offlineDb.syncMetadata, async () => {
    assertSyncIdentity(identity);
    await offlineDb.syncMetadata.put({ key: preferenceKey(userId), owner: userId, expiresAt: 0, value: { enabled } });
    assertSyncIdentity(identity);
  });
  window.dispatchEvent(new CustomEvent('field-location-preference'));
}

export function normalizePosition(position: GeolocationPosition) {
  const { latitude, longitude, accuracy } = position.coords;
  const age = Date.now() - position.timestamp;
  if (![latitude, longitude, accuracy, age].every(Number.isFinite) || latitude < -90 || latitude > 90
    || longitude < -180 || longitude > 180 || accuracy < 0 || accuracy > 10000 || age < -5000 || age > 60000) throw new Error('GPS obsoleto o invalido.');
  return { p_latitude: latitude, p_longitude: longitude, p_accuracy_m: accuracy, p_fix_age_ms: Math.round(Math.max(0, age)) };
}

/** Foreground-only GPS. No coordinates enter IndexedDB, recovery backups or the business outbox. */
export function startFieldLocation(userId: string, onStatus: (status: SharingStatus, enabled: boolean) => void) {
  const identity = getSyncIdentity();
  let stopped = false, generation = 0, lastEnabled = false;
  const current = (version: number) => !stopped && identity.userId === userId && generation === version && getSyncIdentity().generation === identity.generation;
  const refresh = () => { const version = ++generation; void run(version).catch(() => { if (current(version)) onStatus('error', lastEnabled); }); };
  async function run(version: number) {
    const enabled = await readLocationPreference(userId);
    if (!current(version)) return;
    lastEnabled = enabled;
    if (!navigator.onLine) { onStatus(enabled ? 'offline' : 'off', enabled); return; }
    const visible = document.visibilityState !== 'hidden';
    if (!enabled || !visible) { onStatus(enabled ? 'paused' : 'off', enabled); await report('paused', {}, version); return; }
    if (!navigator.geolocation) { onStatus('unavailable', true); await report('unavailable', {}, version); return; }
    onStatus('locating', true);
    try {
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        const timeout = setTimeout(() => reject({ code: 3 }), 10000);
        navigator.geolocation.getCurrentPosition(value => { clearTimeout(timeout); resolve(value); }, error => { clearTimeout(timeout); reject(error); },
          { enableHighAccuracy: true, maximumAge: 0, timeout: 8000 });
      });
      if (!current(version) || document.visibilityState === 'hidden' || !navigator.onLine || !await readLocationPreference(userId)) return;
      const point = normalizePosition(position);
      if (await report('active', point, version) && current(version)) onStatus('sharing', true);
    } catch (error) {
      if (!current(version)) return;
      const state = (error as { code?: number })?.code === 1 ? 'denied' : 'unavailable';
      onStatus(state, true); await report(state, {}, version);
    }
  }
  async function report(state: 'active' | 'paused' | 'denied' | 'unavailable', point: Record<string, number>, version: number) {
    if (!current(version) || !navigator.onLine) return false;
    const send = await offlineDb.transaction('rw', offlineDb.syncMetadata, async () => {
      assertSyncIdentity(identity);
      if (!current(version) || state === 'active' && (await offlineDb.syncMetadata.get(preferenceKey(userId)))?.value?.enabled !== true) return null;
      let device = await offlineDb.syncMetadata.get('telemetry:device');
      if (!device) { device = { key: 'telemetry:device', owner: crypto.randomUUID(), expiresAt: 0 }; await offlineDb.syncMetadata.put(device); }
      const key = 'location:sequence:' + userId, old = await offlineDb.syncMetadata.get(key);
      const sequence = (old?.sequence ?? 0) + 1;
      await offlineDb.syncMetadata.put({ key, owner: userId, sequence, expiresAt: 0 });
      return { deviceId: device.owner, sequence };
    });
    if (!send || !current(version)) return false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const { data, error } = await Promise.race([
        Promise.resolve(supabase.rpc('report_field_location', { p_user_id: userId, p_device_id: send.deviceId, p_sequence: send.sequence, p_state: state, ...point })),
        new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error('Location report timeout')), 8000); }),
      ]);
      assertSyncIdentity(identity);
      if (error) throw error;
      const ack = data as { protocol?: number; userId?: string; deviceId?: string; sequence?: number; receivedAt?: string };
      if (ack?.protocol !== 1 || ack.userId !== userId || ack.deviceId !== send.deviceId || (ack.sequence ?? 0) < send.sequence
        || !Number.isFinite(Date.parse(ack.receivedAt ?? ''))) throw new Error('Invalid location acknowledgement');
      return ack.sequence === send.sequence;
    } catch { if (current(version) && state === 'active') onStatus('error', true); return false; }
    finally { if (timeout !== undefined) clearTimeout(timeout); }
  }
  refresh();
  const timer = window.setInterval(refresh, 30000);
  window.addEventListener('online', refresh); window.addEventListener('offline', refresh);
  document.addEventListener('visibilitychange', refresh); window.addEventListener('field-location-preference', refresh);
  return () => { stopped = true; generation++; window.clearInterval(timer);
    window.removeEventListener('online', refresh); window.removeEventListener('offline', refresh);
    document.removeEventListener('visibilitychange', refresh); window.removeEventListener('field-location-preference', refresh); };
}
