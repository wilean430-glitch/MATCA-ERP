export async function boundedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  const abort = () => controller.abort(signal?.reason);
  let rejectAborted: () => void = () => undefined;
  const aborted = new Promise<never>((_, reject) => {
    rejectAborted = () => reject(controller.signal.reason ?? new DOMException('Request aborted', 'AbortError'));
    controller.signal.addEventListener('abort', rejectAborted, { once: true });
  });
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
  const timer = setTimeout(() => controller.abort(new DOMException('Network timeout', 'TimeoutError')), 25000);
  try {
    return await Promise.race([aborted, (async () => {
      controller.signal.throwIfAborted();
      const response = await fetch(input, { ...init, signal: controller.signal });
      controller.signal.throwIfAborted();
      // Some mobile fetch implementations expose an empty stream for these
      // statuses. Reconstructing even zero bytes as their body is forbidden.
      if (!response.body || [101, 103, 204, 205, 304].includes(response.status)) return response;
      // Supabase reads JSON after fetch resolves. Keep the deadline through the
      // body too, so partial headers/JSON cannot hold the durable outbox forever.
      const body = await response.arrayBuffer();
      controller.signal.throwIfAborted();
      const buffered = new Response(body, {
        status: response.status, statusText: response.statusText, headers: response.headers,
      });
      Object.defineProperties(buffered, {
        url: { value: response.url }, redirected: { value: response.redirected }, type: { value: response.type },
      });
      return buffered;
    })()]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    controller.signal.removeEventListener('abort', rejectAborted);
  }
}
