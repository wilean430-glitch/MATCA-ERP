// A single timer starts all current subscribers in the same turn, allowing
// their API reads to share an in-flight promise even on a very fast network.
const callbacks = new Set<() => void>();
let timer: number | undefined;
export function queueCompensationRefresh(callback: () => void) {
  callbacks.add(callback);
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    timer = undefined;
    const pending = [...callbacks]; callbacks.clear();
    pending.forEach(run => run());
  },100);
}
export function cancelCompensationRefresh(callback: () => void) {
  callbacks.delete(callback);
  if (!callbacks.size) { window.clearTimeout(timer); timer = undefined; }
}
