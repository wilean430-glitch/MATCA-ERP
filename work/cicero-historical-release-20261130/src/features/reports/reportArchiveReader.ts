import { getSyncIdentity } from '@/lib/offline/syncIdentity';
import { readSalesArchive } from './salesReportApi';
import type { SalesDateRange } from './reportDateRange';
import type { SalesSource } from './salesReportModel';

// Lives only inside one mounted report. Share in-flight reads, never cache old
// results across accounts or keep a growing collection of visited months.
export function createReportArchiveReader() {
  type Pending = { controller: AbortController; readers: number; promise: Promise<SalesSource> };
  const pending = new Map<string, Pending>();
  return (dates: SalesDateRange) => {
    const identity = getSyncIdentity();
    const key = JSON.stringify([identity.userId, identity.generation, dates.from || '', dates.to || '']);
    let entry = pending.get(key);
    if (!entry) {
      const controller = new AbortController();
      entry = { controller, readers: 0, promise: readSalesArchive(dates, controller.signal) };
      pending.set(key, entry);
      const current = entry;
      const cleanup = () => { if (pending.get(key) === current) pending.delete(key); };
      entry.promise.then(cleanup, cleanup);
    }
    entry.readers++;
    const current = entry;
    let released = false;
    return { promise: current.promise, release() {
      if (released) return;
      released = true;
      if (--current.readers === 0) {
        if (pending.get(key) === current) pending.delete(key);
        current.controller.abort();
      }
    } };
  };
}
