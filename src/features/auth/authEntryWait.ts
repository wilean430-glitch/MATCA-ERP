export class AuthEntryWaitError extends Error {
  constructor(public readonly reason: 'timeout' | 'cancelled') {
    super(reason === 'timeout' ? 'Authentication check deadline' : 'Authentication check cancelled');
    this.name = 'AuthEntryWaitError';
  }
}

/** Bounds only the check. It never clears a session, storage or authorizes entry. */
export function waitForAuthEntry<T>(work: PromiseLike<T>, milliseconds: number, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let finished = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (settle: () => void) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      settle();
    };
    const cancel = () => finish(() => reject(new AuthEntryWaitError('cancelled')));
    signal.addEventListener('abort', cancel, { once: true });
    timer = setTimeout(() => finish(() => reject(new AuthEntryWaitError('timeout'))), milliseconds);
    Promise.resolve(work).then(value => finish(() => resolve(value)), error => finish(() => reject(error)));
    if (signal.aborted) cancel();
  });
}
