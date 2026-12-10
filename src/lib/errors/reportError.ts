import { createSentryDelivery } from './sentryDelivery';
export const ERROR_LOG_KEY = 'matca-error-log-v1';
const MAX_NOTES = 20;
const names = new Set(['Error', 'TypeError', 'ReferenceError', 'RangeError', 'SyntaxError', 'URIError', 'EvalError', 'AggregateError']);
const messages: Record<string, string> = {
  Error: 'Falló la ejecución de una pantalla.',
  TypeError: 'Un dato no tuvo el formato esperado.',
  ReferenceError: 'No se encontró un dato necesario para la pantalla.',
  RangeError: 'Una operación superó el límite esperado.',
  SyntaxError: 'No se pudo interpretar un dato de la pantalla.',
  URIError: 'No se pudo interpretar una dirección.',
  EvalError: 'No se pudo ejecutar una instrucción de la pantalla.',
  AggregateError: 'Varias operaciones de pantalla no se completaron.',
};
const allowedMessages = new Set([...Object.values(messages), 'No se pudo cargar el código de una pantalla.']);
const routeSegments = new Set(('login visit revision jornadas reprogramaciones operacion ruta prospectos nuevo nueva tienda editar seguimientos historial visitas inventario liquidaciones cierre recepcion sync limpieza-local-day1 monitoreo vendedores alertas productos planeacion socios socio tiendas mi-recorrido mapa-comercial solicitudes-cesion integridad-multioperador antiguas rutas combinar asignaciones-ruta prospectistas permisos-edicion-tiendas carga ventas cambios produccion pedido equipo pagos equipo-produccion anteriores insumos orden recetas compras usuarios reportes configuracion 404').split(' '));
const componentNames = new Set(['Componente', 'ErrorBoundary', 'RouteErrorBoundary', 'AppProviders', 'AuthProvider', 'RouterProvider', 'RenderedRoute', 'RenderErrorBoundary', 'AppShell', 'AuthGuard', 'RequireRole', 'VisitPage', 'LoginPage', 'DeferredPage', 'PageDownloadBoundary', 'Suspense', 'StrictMode']);
export type ErrorContext = { path?: string; componentStack?: string | null };
export type ErrorNote = { occurredAt: string; name: string; message: string; path: string; componentStack?: string };
const installations = new WeakMap<Window, () => void>();

function safePath(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.startsWith('/')) return '/:id';
  return '/' + raw.slice(0, 2048).split(/[?#]/, 1)[0].split('/').filter(Boolean).slice(0, 8)
    .map(part => routeSegments.has(part) ? part : ':id').join('/');
}
function safeStack(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  return raw.slice(0, 5000).split('\n').filter(line => line.trim()).slice(0, 12).map(line => {
    const name = line.match(/\bat\s+([A-Za-z][A-Za-z0-9_]*)/)?.[1];
    return '\n at ' + (name && componentNames.has(name) ? name : 'Componente');
  }).join('');
}
function priorNotes(raw: string | null): ErrorNote[] {
  if (!raw || raw.length > 30000) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(parsed)) return [];
  return parsed.slice(-MAX_NOTES).flatMap((row: unknown): ErrorNote[] => {
    const note = savedNote(row); return note ? [note] : [];
  });
}
function savedNote(row: unknown): ErrorNote | null {
  if (!row || typeof row !== 'object') return null;
  const r = row as Record<string, unknown>;
  if (typeof r.occurredAt !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(r.occurredAt) || !Number.isFinite(Date.parse(r.occurredAt))) return null;
  const name = typeof r.name === 'string' && names.has(r.name) ? r.name : 'Error';
  const stack = safeStack(r.componentStack);
  return { occurredAt: r.occurredAt, name, message: typeof r.message === 'string' && allowedMessages.has(r.message) ? r.message : messages[name], path: safePath(r.path), ...(stack ? { componentStack: stack } : {}) };
}
function readSavedNotes(): ErrorNote[] {
  try { return typeof window === 'undefined' ? [] : priorNotes(window.localStorage.getItem(ERROR_LOG_KEY)); } catch { return []; }
}
const delivery = createSentryDelivery({ readNotes: readSavedNotes, sanitizeNote: savedNote });


// Never persist the raw error/message/JS stack: they can contain business data or credentials.
// Save locally first; only the optional delivery adapter sees this sanitized note.
// No business repository or IndexedDB participates in diagnostics.
export function reportError(error: unknown, context: ErrorContext = {}): void {
  try {
    const candidate = error && typeof error === 'object' ? error as { name?: unknown; message?: unknown } : null;
    const name = typeof candidate?.name === 'string' && names.has(candidate.name) ? candidate.name : 'Error';
    const rawMessage = typeof candidate?.message === 'string' ? candidate.message.slice(0, 1000) : '';
    const message = /Failed to fetch dynamically imported module|Loading chunk|ChunkLoadError/i.test(rawMessage)
      ? 'No se pudo cargar el código de una pantalla.' : messages[name];
    const host = typeof window === 'undefined' ? null : window;
    const stack = safeStack(context.componentStack);
    const note: ErrorNote = { occurredAt: new Date().toISOString(), name, message, path: safePath(context.path ?? host?.location.pathname ?? '/'), ...(stack ? { componentStack: stack } : {}) };
    if (import.meta.env.DEV) { try { console.error('MATCA: error de pantalla', note); } catch { /* Logging cannot break recovery. */ } }
    if (!host) return;
    try {
      const storage = host.localStorage;
      storage.setItem(ERROR_LOG_KEY, JSON.stringify([...priorNotes(storage.getItem(ERROR_LOG_KEY)).slice(-MAX_NOTES + 1), note]));
    } catch { /* Quota, security restrictions and unavailable storage never block work. */ }
    delivery.schedule(note);
  } catch { /* Even hostile error getters must not throw while reporting another failure. */ }
}

// Observers only: do not cancel browser events or change an operation's result.
export function installGlobalErrorReporting(): () => void {
  if (typeof window === 'undefined') return () => {};
  const host = window;
  const existing = installations.get(host);
  if (existing) return existing;
  const onError = (event: ErrorEvent) => { try { reportError(event.error); } catch { /* Passive observer. */ } };
  const onRejection = (event: PromiseRejectionEvent) => { try { reportError(event.reason); } catch { /* Passive observer. */ } };
  const onOnline = () => { delivery.schedule(); };
  const stop = () => {
    try { host.removeEventListener('error', onError); host.removeEventListener('unhandledrejection', onRejection); if (delivery.enabled) host.removeEventListener('online', onOnline); delivery.stop(); } catch { /* Best effort cleanup. */ }
    installations.delete(host);
  };
  try {
    host.addEventListener('error', onError);
    host.addEventListener('unhandledrejection', onRejection);
    if (delivery.enabled) host.addEventListener('online', onOnline);
    delivery.schedule();
    installations.set(host, stop);
  } catch { stop(); }
  return stop;
}
