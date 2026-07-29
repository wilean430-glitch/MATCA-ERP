const UPDATE_EVENT = 'matca:pwa-update-available';

let refreshing = false;

export type MatcaPwaUpdateEvent = CustomEvent<{
  registration: ServiceWorkerRegistration;
}>;

export function registerMatcaPwa() {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return;

  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').then((registration) => {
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
    });
  });

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });
}

export function applyMatcaPwaUpdate(registration: ServiceWorkerRegistration) {
  registration.waiting?.postMessage({ type: 'SKIP_WAITING' });
}

function notifyUpdateAvailable(registration: ServiceWorkerRegistration) {
  window.dispatchEvent(new CustomEvent(UPDATE_EVENT, { detail: { registration } }));
}

export function listenForMatcaPwaUpdate(listener: (event: MatcaPwaUpdateEvent) => void) {
  const typedListener = listener as EventListener;
  window.addEventListener(UPDATE_EVENT, typedListener);
  return () => window.removeEventListener(UPDATE_EVENT, typedListener);
}
