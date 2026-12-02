const pending = new Map<string, Promise<unknown>>();

export async function withLocalOrderLock<T>(key: string, operation: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    return await navigator.locks.request(`matca-order:${key}`, operation);
  }

  // Older browsers still serialize concurrent actions within this tab.
  const previous = pending.get(key) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(operation);
  pending.set(key, current);
  void current.then(() => cleanup(), () => cleanup());
  function cleanup() {
    if (pending.get(key) === current) pending.delete(key);
  }
  return current;
}
