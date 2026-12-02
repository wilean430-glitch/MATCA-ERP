export async function getLocalStorageHealth(requestPersistence = false) {
  const storage = navigator.storage;
  if (!storage) return { persistent: null, usage: null, quota: null, warning: false };
  const persistent = requestPersistence && storage.persist ? await storage.persist() : storage.persisted ? await storage.persisted() : null;
  const estimate = storage.estimate ? await storage.estimate() : {};
  const usage = estimate.usage ?? null, quota = estimate.quota ?? null;
  if (requestPersistence) window.dispatchEvent(new CustomEvent('offline-storage-status'));
  return { persistent, usage, quota, warning: usage !== null && quota !== null && quota > 0 && usage / quota >= 0.85 };
}
