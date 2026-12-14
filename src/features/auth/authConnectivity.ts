import { AuthEntryWaitError, waitForAuthEntry } from './authEntryWait';

export class AuthConnectionUnavailable extends Error {
  constructor() { super('No hay conexión disponible para comprobar la sesión.'); this.name = 'AuthConnectionUnavailable'; }
}

export function isAuthNetworkFailure(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const value = error as { name?: string; message?: string; status?: number; reason?: string };
  if (typeof value.status === 'number' && value.status >= 400) return false;
  return value.name === 'AuthConnectionUnavailable'
    || value.name === 'AuthRetryableFetchError' && !value.status
    || value.name === 'AuthEntryWaitError' && value.reason === 'timeout'
    || ['AbortError', 'TimeoutError'].includes(value.name ?? '')
    || /failed to fetch|network request failed|load failed/i.test(value.message ?? '');
}

// A network indicator alone cannot establish that the authentication server is reachable.
export async function probeAuthConnection(url: string, apiKey: string, signal: AbortSignal): Promise<void> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.addEventListener('abort', cancel, { once: true });
  if (signal.aborted) cancel();
  try {
    const response = await waitForAuthEntry(fetch(url.replace(/\/+$/, '') + '/auth/v1/health', {
      headers: { apikey: apiKey }, cache: 'no-store', signal: controller.signal,
    }), 5000, signal);
    if (!response.ok) throw new Error('El servidor de acceso no está disponible. Intenta de nuevo.');
  } catch (error) {
    if (error instanceof AuthEntryWaitError && error.reason === 'cancelled') throw error;
    if (isAuthNetworkFailure(error)) throw new AuthConnectionUnavailable();
    throw error;
  } finally { signal.removeEventListener('abort', cancel); controller.abort(); }
}
