import { applyMatcaPwaUpdate } from './registerPwa';

// Explicit user action only: never refresh during a sale or erase offline data.
export async function reloadApplicationCode() {
  if (!navigator.onLine) return;
  try {
    const registration = await Promise.race([
      navigator.serviceWorker?.getRegistration(),
      new Promise<undefined>(resolve => setTimeout(resolve, 1500)),
    ]);
    if (registration) {
      await Promise.race([registration.update().catch(() => undefined), new Promise(resolve => setTimeout(resolve, 2000))]);
      applyMatcaPwaUpdate(registration);
      return;
    }
  } catch { /* A failed worker check must not trap the recovery button. */ }
  window.location.reload();
}
