import type { ErrorNote } from './reportError';
import type { ErrorEvent, ExhaustiveDataCollection } from '@sentry/react';

type NoteAccess = { readNotes: () => ErrorNote[]; sanitizeNote: (value: unknown) => ErrorNote | null };
type Sdk = typeof import('@sentry/react');
type Envelope = Parameters<ReturnType<Sdk['makeFetchTransport']>['send']>[0];
const DELIVERY_KEY = 'matca-error-delivery-v1';
const MAX_NOTES = 20;
const DEADLINE_MS = 2000;
const RETRY_MS = 30000;
const ids = /^[a-f0-9]{32}$/;
const noCollection = {
  userInfo: false, cookies: false, httpHeaders: { request: false, response: false }, httpBodies: [], urlQueryParams: false,
  graphQL: { document: false, variables: false }, genAI: { inputs: false, outputs: false }, mcp: { inputs: false, outputs: false },
  databaseQueryData: false, queues: false, stackFrameVariables: false, frameContextLines: 0,
} satisfies ExhaustiveDataCollection;

function configuredDsn(): string | null {
  try {
    const raw: unknown = import.meta.env.VITE_SENTRY_DSN;
    if (typeof raw !== 'string' || !raw.trim() || raw.length > 2048) return null;
    const dsn = raw.trim(), parsed = new URL(dsn);
    return parsed.protocol === 'https:' && /^[a-zA-Z0-9]+$/.test(parsed.username) && !parsed.password
      && /\/\d+$/.test(parsed.pathname) && !parsed.search && !parsed.hash ? dsn : null;
  } catch { return null; }
}
function deadline<T>(work: PromiseLike<T>, milliseconds = DEADLINE_MS): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Diagnostic deadline')), milliseconds);
    Promise.resolve(work).then(value => { clearTimeout(timer); resolve(value); }, () => { clearTimeout(timer); reject(new Error('Diagnostic unavailable')); });
  });
}
function eventFor(note: ErrorNote, id: string, version?: string): ErrorEvent {
  return {
    type: undefined, event_id: id, timestamp: Date.parse(note.occurredAt) / 1000, platform: 'javascript', level: 'error',
    message: note.name + ': ' + note.message,
    exception: { values: [{ type: note.name, value: note.message }] },
    fingerprint: [note.name, note.message, note.path], extra: { matca_note: note },
    ...(version ? { sdk: { name: 'sentry.javascript.browser', version, settings: { infer_ip: 'never' } } } : {}),
  };
}

// This adapter is reachable only from the existing local error reporter. It never
// reads business data or installs Sentry's automatic capture/instrumentation.
export function createSentryDelivery(access: NoteAccess) {
  const dsn = configuredDsn();
  const enabled = Boolean(dsn) && typeof window !== 'undefined';
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false, dirty = false, nextAttempt = 0, epoch = 0;
  let clientPromise: Promise<{ client: InstanceType<Sdk['BrowserClient']>; scope: InstanceType<Sdk['Scope']> }> | null = null;
  const acknowledged = new Set<string>();
  const sent = new Set<string>();
  const memory = new Map<string, ErrorNote>();
  const controllers = new Set<AbortController>();

  function remember(set: Set<string>, id: string) {
    set.delete(id); set.add(id);
    while (set.size > MAX_NOTES) set.delete(set.values().next().value!);
  }
  function restoreSent() {
    try {
      const raw = window.localStorage.getItem(DELIVERY_KEY);
      if (!raw || raw.length > 2000) return;
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) for (const id of parsed.slice(-MAX_NOTES)) if (typeof id === 'string' && ids.test(id)) remember(sent, id);
    } catch { /* Best effort metadata; local notes remain the source. */ }
  }
  function confirm(id: string) {
    remember(sent, id);
    try { window.localStorage.setItem(DELIVERY_KEY, JSON.stringify([...sent])); } catch { /* Memory still prevents immediate repeat. */ }
  }
  function notes(): ErrorNote[] {
    let saved: ErrorNote[] = [];
    try { saved = access.readNotes(); } catch { /* Keep any current in-memory note. */ }
    const queue = new Map<string, ErrorNote>();
    for (const raw of [...saved.slice(-MAX_NOTES), ...memory.values()]) {
      const note = access.sanitizeNote(raw);
      if (note) queue.set(JSON.stringify(note), note);
    }
    return [...queue.values()].slice(-MAX_NOTES);
  }
  async function boundedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const controller = new AbortController(); controllers.add(controller);
    try {
      return await new Promise<Response>((resolve, reject) => {
        const timeout = setTimeout(() => {
          try { controller.abort(); } catch { /* The independent rejection still ends the attempt. */ }
          reject(new Error('Diagnostic request deadline'));
        }, DEADLINE_MS);
        Promise.resolve().then(() => fetch(input, { ...init, signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: false }))
          .then(response => { clearTimeout(timeout); resolve(response); }, () => { clearTimeout(timeout); reject(new Error('Diagnostic network unavailable')); });
      });
    } finally { controllers.delete(controller); }
  }
  function loadClient() {
    if (!clientPromise) clientPromise = (async () => {
      const sdk = await deadline(import('@sentry/react'));
      const client = new sdk.BrowserClient({
        dsn: dsn!, stackParser: sdk.defaultStackParser, integrations: [],
        debug: false, sampleRate: 1.0, sendClientReports: false, attachStacktrace: false, maxBreadcrumbs: 0,
        dataCollection: noCollection, tracePropagationTargets: [], replaysSessionSampleRate: 0, replaysOnErrorSampleRate: 0,
        profileSessionSampleRate: 0, _flushInterval: 0, beforeSendLog: () => null, beforeSendMetric: () => null,
        beforeSend(event) {
          try {
            const note = access.sanitizeNote(event.extra?.matca_note);
            return note && event.event_id && ids.test(event.event_id) ? eventFor(note, event.event_id) : null;
          } catch { return null; }
        },
        transport(options) {
          const transport = sdk.makeFetchTransport({ ...options, bufferSize: 1, fetchOptions: { credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: false } }, boundedFetch);
          return {
            async send(envelope: Envelope) {
              // A final allowlist AFTER SDK processing also excludes envelope trace/DSN,
              // arbitrary global scope data, sessions, logs, metrics and attachments.
              const item = envelope[1].find(([header]) => header.type === 'event');
              const candidate = item?.[1] as ErrorEvent | undefined;
              const note = access.sanitizeNote(candidate?.extra?.matca_note);
              const id = candidate?.event_id;
              if (!note || !id || !ids.test(id)) return { statusCode: 0 };
              const clean: Envelope = [{ event_id: id, sent_at: new Date().toISOString() }, [[{ type: 'event' }, eventFor(note, id, sdk.SDK_VERSION)]]];
              const result = await transport.send(clean);
              if (result.statusCode && result.statusCode >= 200 && result.statusCode < 300) remember(acknowledged, id);
              return result;
            },
            flush: (timeout?: number) => transport.flush(Math.min(timeout ?? DEADLINE_MS, DEADLINE_MS)),
          };
        },
      });
      const scope = new sdk.Scope(); scope.setClient(client); client.init();
      return { client, scope };
    })().catch(() => { clientPromise = null; throw new Error('Diagnostic client unavailable'); });
    return clientPromise;
  }
  function stop() {
    epoch++; dirty = false; if (timer !== undefined) clearTimeout(timer); timer = undefined;
    for (const controller of controllers) { try { controller.abort(); } catch { /* Cleanup is best effort. */ } }
  }
  function online() { return typeof navigator === 'undefined' || navigator.onLine !== false; }
  function schedule(note?: ErrorNote) {
    try {
      if (!enabled) return;
      dirty = true;
      if (note) {
        const clean = access.sanitizeNote(note);
        if (clean) memory.set(JSON.stringify(clean), clean);
        while (memory.size > MAX_NOTES) memory.delete(memory.keys().next().value!);
      }
      if (running || timer !== undefined || !online()) return;
      timer = setTimeout(() => { timer = undefined; void pump().catch(() => {}); }, Math.max(0, nextAttempt - Date.now()));
    } catch { /* Scheduling never participates in an operation's success/failure. */ }
  }
  async function pump() {
    if (running || !enabled || !online()) return;
    running = true; dirty = false; const generation = epoch; let failed = false;
    try {
      restoreSent();
      const queue = notes();
      if (!queue.length) return;
      // Hash only the already sanitized note; no user/device identifier is added.
      for (const note of queue) {
        if (generation !== epoch || !online()) return;
        const bytes = await deadline(crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(note))));
        if (generation !== epoch) return;
        const id = [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('').slice(0, 32);
        if (sent.has(id) || acknowledged.has(id)) { confirm(id); memory.delete(JSON.stringify(note)); continue; }
        const { client, scope } = await loadClient();
        if (generation !== epoch) return;
        scope.captureEvent(eventFor(note, id));
        await deadline(client.flush(DEADLINE_MS));
        if (generation !== epoch) return;
        if (!acknowledged.has(id)) { failed = true; break; }
        confirm(id); memory.delete(JSON.stringify(note));
      }
    } catch { failed = true; }
    finally {
      running = false;
      if (generation === epoch) {
        nextAttempt = failed ? Date.now() + RETRY_MS : 0;
        if (failed || dirty || memory.size) schedule();
      } else if (dirty) schedule();
    }
  }
  return { enabled, schedule, stop };
}
