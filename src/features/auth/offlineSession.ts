import type { Session } from '@supabase/supabase-js';

// Read the SDK's existing project-scoped persistence. Never duplicate credentials.
export function validateOfflineSession(value: unknown, now = Date.now()): Session | null {
  try {
    const session = value as Session;
    if (!session || typeof session.access_token !== 'string' || !session.refresh_token ||
        typeof session.user?.id !== 'string' || !session.user.id ||
        !Number.isFinite(session.expires_at) || session.expires_at! * 1000 <= now) return null;
    const parts = session.access_token.split('.');
    if (parts.length !== 3) return null;
    const payload = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(atob(payload));
    if (claims.sub !== session.user.id || !Number.isFinite(claims.exp) || claims.exp * 1000 <= now) return null;
    return session;
  } catch { return null; }
}

export function readOfflineSession(storage: Pick<Storage, 'getItem'>, supabaseUrl: string, now = Date.now()): Session | null {
  try {
    const project = new URL(supabaseUrl).hostname.split('.')[0];
    const session = validateOfflineSession(JSON.parse(storage.getItem('sb-' + project + '-auth-token') ?? 'null'), now);
    return session && !isOfflineAccessBlocked(storage, supabaseUrl, session.user.id) ? session : null;
  } catch { return null; }
}

function denialKey(supabaseUrl: string, userId: string): string {
  return 'matca-offline-auth-denied-' + new URL(supabaseUrl).hostname.split('.')[0] + '-' + encodeURIComponent(userId);
}

// Non-secret denial marker only: never copy a token/password or change business data.
export function isOfflineAccessBlocked(storage: Pick<Storage, 'getItem'>, supabaseUrl: string, userId: string): boolean {
  try { return storage.getItem(denialKey(supabaseUrl, userId)) === '1'; }
  catch { return true; }
}

export function recordOfflineAccess(storage: Pick<Storage, 'setItem' | 'removeItem'>, supabaseUrl: string, userId: string, allowed: boolean): void {
  if (allowed) storage.removeItem(denialKey(supabaseUrl, userId));
  else storage.setItem(denialKey(supabaseUrl, userId), '1');
}
