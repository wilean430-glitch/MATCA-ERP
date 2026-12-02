const UPDATE_EVENT = 'matca:pwa-update-available';
export const APP_RELEASE = '2026.11.30-liquidation.historical.reconciliation.1';

let refreshing = false;
let updateRequested = false;

export type MatcaPwaUpdateEvent = CustomEvent<{
  registration: ServiceWorkerRegistration;
}>;

export function registerMatcaPwa() {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return;

  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then((registration) => {
      let lastChecked = 0;
      const checkForUpdate = () => {
        if (!navigator.onLine || document.visibilityState === 'hidden' || Date.now() - lastChecked < 60000) return;
        lastChecked = Date.now();
        void registration.update().catch(() => undefined);
      };
      window.addEventListener('online', checkForUpdate);
      document.addEventListener('visibilitychange', checkForUpdate);
      checkForUpdate();
      if (registration.waiting) {
        notifyUpdateAvailable(registration);
      }

      registration.addEventListener('updatefound', () => {
        const worker = registration.installing;
        if (!worker) return;

        worker.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) {
            notifyUpdateAvailable(registration);
          }
        });
      });
    }).catch(() => undefined);
  });

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing || !updateRequested) return;
    refreshing = true;
    window.location.reload();
  });
}

export function applyMatcaPwaUpdate(registration: ServiceWorkerRegistration) {
  updateRequested = true;
  if (registration.waiting) registration.waiting.postMessage({ type: 'SKIP_WAITING' });
  else window.location.reload();
}

function notifyUpdateAvailable(registration: ServiceWorkerRegistration) {
  window.dispatchEvent(new CustomEvent(UPDATE_EVENT, { detail: { registration } }));
}

export function listenForMatcaPwaUpdate(listener: (event: MatcaPwaUpdateEvent) => void) {
  const typedListener = listener as EventListener;
  window.addEventListener(UPDATE_EVENT, typedListener);
  return () => window.removeEventListener(UPDATE_EVENT, typedListener);
}
