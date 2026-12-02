import { calculateRoadRoute, RouteError, validateRequest } from '../server/road-routing.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Vary', 'Authorization');
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Metodo no permitido.' }); }
  try {
    const requestDeadline = Date.now() + 47000;
    if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) throw new RouteError(415, 'Se requiere JSON.');
    const auth = req.headers.authorization;
    if (typeof auth !== 'string' || !/^Bearer [\w.-]{20,6000}$/.test(auth)) throw new RouteError(401, 'Inicia sesion para calcular el recorrido.');
    const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    if (!raw || raw.length > 16000) throw new RouteError(413, 'El recorrido excede el limite.');
    let body; try { body = JSON.parse(raw); } catch { throw new RouteError(400, 'Solicitud no valida.'); }
    const input = validateRequest(body);
    const key = process.env.OPENROUTESERVICE_API_KEY;
    if (!key) throw new RouteError(503, 'El servicio de calles aun no esta configurado. El recorrido no cambio.');
    const base = process.env.VITE_SUPABASE_URL, anon = process.env.VITE_SUPABASE_ANON_KEY;
    if (!base || !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(base) || !anon) throw new RouteError(503, 'El servicio no esta disponible.');
    async function timedFetch(url, options, timeout, phase) {
      const started = Date.now();
      try { const remaining = requestDeadline - Date.now(); if (remaining <= 0) throw Error('deadline'); return await fetch(url, { ...options, signal: AbortSignal.timeout(Math.min(timeout, remaining)) }); }
      catch {
        console.warn(JSON.stringify({ event: 'road-route-request-failed', phase, elapsedMs: Date.now() - started }));
        throw new RouteError(504, phase === 'context'
          ? 'No se pudo confirmar la ruta con el servidor. Conservamos el recorrido; intenta de nuevo.'
          : 'El servicio de calles no respondió a tiempo. Conservamos el recorrido; intenta de nuevo.');
      }
    }
    const contextResponse = await timedFetch(base + '/rest/v1/rpc/road_route_context', {
      method: 'POST', headers: { 'Content-Type': 'application/json', apikey: anon, Authorization: auth },
      body: JSON.stringify({ p_route: input.routeId, p_seller: input.sellerId, p_operator: input.operatorId,
        p_day: input.workDate, p_mode: input.mode, p_stores: input.storeIds }),
    }, 12000, 'context');
    const context = await contextResponse.json();
    if (!contextResponse.ok) throw new RouteError([401, 403, 409, 429].includes(contextResponse.status) ? contextResponse.status : 409,
      typeof context.message === 'string' ? context.message : 'No se pudo autorizar el recorrido.');
    const result = await calculateRoadRoute(context, input.origin, async (url, payload) => {
      const response = await timedFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: key },
        body: JSON.stringify(payload) }, url.includes('/vroom/') ? 20000 : 14000, url.includes('/vroom/') ? 'optimization' : 'geometry');
      if (!response.ok) {
        if ([403, 429].includes(response.status)) throw new RouteError(503, 'El servicio de calles no esta disponible o alcanzo su limite de uso. Intenta mas tarde.');
        throw new RouteError(502, 'No se pudo calcular el recorrido por calles. Revisa las ubicaciones e intenta de nuevo.');
      }
      return response.json();
    });
    return res.status(200).json({ ...result, routeId: input.routeId, sellerId: input.sellerId,
      operatorId: input.operatorId, workDate: input.workDate, mode: input.mode });
  } catch (error) {
    // Provider responses and credentials must never reach logs or clients.
    const safe = error instanceof RouteError;
    return res.status(safe ? error.status : 504).json({ error: safe ? error.message : 'El calculo por calles no se completo. El recorrido no cambio.' });
  }
}
