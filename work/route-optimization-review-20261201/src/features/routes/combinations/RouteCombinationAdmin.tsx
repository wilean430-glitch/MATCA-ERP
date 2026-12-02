import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, CalendarCheck, Check, RefreshCw, Route as RouteIcon } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { getSyncIdentity } from '@/lib/offline/syncIdentity';
import { businessDateKey } from '@/domain/seller-operation/journeyPeriod';
import { MAX_ROAD_STOPS } from '@/features/routes/roadRouteModel';
import { combinationCommand, previewCombination, readCombinationAdmin } from './api';
import type { CombinationAdminData, CombinationPreview, CombinationSource, RouteCombination } from './model';
import './route-combinations.css';

export function mostRecentRouteDate(day: string, target: string) {
  const names = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
  const key = day.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const offset = names.indexOf(key); const date = new Date(target + 'T12:00:00Z');
  if (offset < 0 || !Number.isFinite(date.getTime())) return target;
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() - offset + 7) % 7);
  return date.toISOString().slice(0, 10);
}
const dateLabel = (value: string) => new Date(value + 'T12:00:00Z').toLocaleDateString('es-MX', { day: 'numeric', month: 'short', weekday: 'long', timeZone: 'UTC' });
export function RouteCombinationAdmin() {
  const { user, currentOperator, roles } = useAuth();
  const operator = currentOperator?.id ?? '';
  const scope = JSON.stringify([user?.id, operator, roles]);
  const active = useRef(scope); active.current = scope;
  const mounted = useRef(false), request = useRef(0), lock = useRef(false);
  const [snapshot, setSnapshot] = useState<{ scope: string; data: CombinationAdminData } | null>(null);
  const data = snapshot?.scope === scope ? snapshot.data : null;
  const [date, setDate] = useState(businessDateKey); const [seller, setSeller] = useState('');
  const [sources, setSources] = useState<CombinationSource[]>([]); const [reason, setReason] = useState('Lluvia');
  const [preview, setPreview] = useState<CombinationPreview | null>(null); const [excluded, setExcluded] = useState<string[]>([]);
  const [confirmed, setConfirmed] = useState<RouteCombination | null>(null);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    if (!operator || !user?.id) { setLoading(false); return; }
    const token = ++request.current, identity = getSyncIdentity();
    const current = () => mounted.current && active.current === scope && token === request.current && getSyncIdentity().generation === identity.generation;
    try {
      const next = await readCombinationAdmin(operator);
      if (current()) { setSnapshot({ scope, data: next }); setError(''); }
    } catch (e) { if (current()) { setSnapshot(null); setError(e instanceof Error ? e.message : 'No se pudo consultar las rutas.'); } }
    finally { if (current()) setLoading(false); }
  }, [scope, operator, user?.id]);
  useEffect(() => {
    mounted.current = true; setSnapshot(null); setPreview(null); setConfirmed(null); setSeller(''); setSources([]); setError(''); lock.current = false; setBusy(false); setLoading(true); void refresh();
    const update = () => { if (!lock.current && document.visibilityState !== 'hidden') void refresh(); };
    window.addEventListener('focus', update); window.addEventListener('online', update);
    return () => { mounted.current = false; request.current++; window.removeEventListener('focus', update); window.removeEventListener('online', update); };
  }, [refresh]);
  async function perform(action: () => Promise<void>) {
    if (lock.current) return;
    const currentScope = active.current; lock.current = true; setBusy(true); setError('');
    try { await action(); }
    catch (e) { if (mounted.current && active.current === currentScope) setError(e instanceof Error ? e.message : 'No se confirmó la operación.'); }
    finally { if (mounted.current && active.current === currentScope) { lock.current = false; setBusy(false); } }
  }
  async function review() {
    if (!seller || sources.length < 2 || !date) { setError('Selecciona al prospectista, una fecha y por lo menos dos rutas.'); return; }
    await perform(async () => { const identity = getSyncIdentity(), next = await previewCombination(seller, date, sources); if (!mounted.current || active.current !== scope || identity.generation !== getSyncIdentity().generation) return; setPreview(next); setExcluded([]); });
  }
  async function confirm() {
    if (!preview) return;
    await perform(async () => {
      const result = await combinationCommand({ action: 'confirm', seller_id: preview.seller_id, work_date: preview.work_date,
        sources: preview.sources.map(s => ({ route_id: s.route_id, source_date: s.source_date })), fingerprint: preview.fingerprint, excluded: [...excluded].sort(), reason });
      if (!mounted.current || active.current !== scope) return;
      setConfirmed(result.plan); setPreview(null); await refresh();
    });
  }
  const chosen = preview?.stops.filter(s => !excluded.includes(s.store_id)) ?? [];
  function changeDate(value: string) {
    setDate(value); setSources(old => old.map(s => ({ ...s, source_date: mostRecentRouteDate(data?.routes.find(r => r.id === s.route_id)?.visit_day ?? '', value) })));
  }
  return <div className="page rc-page">
    <header className="rc-heading"><div><p className="section-kicker">OPERACIÓN COMERCIAL · RUTAS</p><h1>Combinar por un día</h1><p>Un recorrido especial. Tus rutas habituales se conservan.</p></div><button type="button" className="button-secondary" aria-label="Actualizar combinaciones" disabled={busy || loading} onClick={() => void refresh()}><RefreshCw size={18}/></button></header>
    <Link className="rc-back" to="/rutas"><ArrowLeft size={16}/> Volver a Rutas</Link>
    {!operator && <p className="rc-notice">Selecciona el operador en la app para preparar el recorrido.</p>}
    {loading && <p role="status">Consultando rutas y prospectistas…</p>}
    {error && <p role="alert" className="rc-warning">{error}</p>}
    {data && !confirmed && <><nav className="rc-steps" aria-label="Pasos"><span className={!preview ? 'active' : ''}>1 · Elegir rutas</span><span>›</span><span className={preview ? 'active' : ''}>2 · Revisar</span><span>›</span><span>3 · Compartir</span></nav>
      {!preview ? <>
        <section className="rc-panel rc-grid"><label>¿Quién lo visitará?<select value={seller} disabled={busy} onChange={e => setSeller(e.target.value)}><option value="">Seleccionar prospectista</option>{data.staff.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label>¿Qué día?<input type="date" min={data.today} value={date} disabled={busy} onChange={e => changeDate(e.target.value)}/></label></section>
        <section className="rc-panel"><h2>Rutas que quieres juntar</h2>{data.routes.map(r => {
          const selected = sources.find(s => s.route_id === r.id);
          return <div className="rc-route" key={r.id}><label className="rc-check"><input type="checkbox" disabled={busy} checked={Boolean(selected)} onChange={e => setSources(old => e.target.checked ? [...old, { route_id: r.id, source_date: mostRecentRouteDate(r.visit_day, date) }] : old.filter(s => s.route_id !== r.id))}/><span><strong>{r.name}</strong><small>{r.visit_day} · Se conserva su calendario</small></span></label>{selected && <label className="rc-source-date">Visitas que tocaban el<input type="date" value={selected.source_date} max={date} disabled={busy} onChange={e => setSources(old => old.map(s => s.route_id === r.id ? { ...s, source_date: e.target.value } : s))}/></label>}</div>;
        })}</section>
        <section className="rc-panel"><label>¿Por qué las combinas?<select value={reason} disabled={busy} onChange={e => setReason(e.target.value)}>{['Lluvia', 'No se terminó la ruta', 'Día sin trabajo', 'Otro motivo'].map(r => <option key={r}>{r}</option>)}</select></label></section>
        <div className="rc-actions"><span className="rc-muted">{sources.length} rutas seleccionadas</span><button type="button" className="button-primary" disabled={busy} onClick={() => void review()}><RouteIcon size={17}/>{busy ? 'Revisando…' : 'Revisar recorrido'}</button></div>
      </> : <>
        <section className="rc-panel"><div className="rc-between"><div><strong className="rc-total">{chosen.length}</strong> visitas para {data.staff.find(s => s.id === preview.seller_id)?.name}<p className="rc-muted">{chosen.filter(s => s.stop_kind !== 'prospect').length} tiendas · {chosen.filter(s => s.stop_kind === 'prospect').length} prospectos · {dateLabel(preview.work_date)}</p></div><span className="rc-badge">Solo esta fecha</span></div><p className="rc-notice">{preview.duplicate_count} paradas repetidas se cuentan una sola vez · {preview.attended_count} ya atendidas o en visita no se incluyen.</p></section>
        <section className="rc-panel"><h2>Paradas del recorrido</h2><p className="rc-muted">El prospectista podrá optimizarlas por calles y elegir otra tienda.</p>{preview.stops.map(s => <label className="rc-stop rc-check" key={s.store_id}><input type="checkbox" checked={!excluded.includes(s.store_id)} disabled={busy} onChange={e => setExcluded(old => e.target.checked ? old.filter(id => id !== s.store_id) : [...old, s.store_id])}/><span><strong>{s.stores?.name ?? 'Tienda'}</strong><small>{s.combination_sources.map(o => (o.name ?? 'Ruta') + ' · ' + dateLabel(o.source_date)).join(' / ')}</small></span><span className={'rc-badge' + (s.stop_kind === 'prospect' ? ' trial' : '')}>{s.stop_kind === 'prospect' ? 'Prospecto' : 'Tienda'}</span></label>)}</section>
        {chosen.length > MAX_ROAD_STOPS && <p role="status" className="rc-notice">Seleccionaste {chosen.length} paradas. El cálculo por calles admite hasta {MAX_ROAD_STOPS}. Ajusta la selección antes de confirmar; no se ha quitado ninguna tienda de sus rutas.</p>}
        <div className="rc-actions"><button type="button" className="button-secondary" disabled={busy} onClick={() => setPreview(null)}>Volver a editar</button><button type="button" className="button-primary" disabled={busy || !chosen.length || chosen.length > MAX_ROAD_STOPS} onClick={() => void confirm()}><Check size={17}/>{busy ? 'Confirmando…' : 'Confirmar combinación'}</button></div>
      </>}
    </>}
    {data && confirmed && <section className="rc-panel"><span className="rc-badge">{confirmed.status === 'cancelled' ? 'Cancelada' : 'Compartida'}</span><h2 style={{ marginTop: 16 }}>{confirmed.status === 'cancelled' ? 'Combinación retirada' : 'Recorrido enviado a ' + (data.staff.find(s => s.id === confirmed.seller_id)?.name ?? 'Prospectista')}</h2><p>{confirmed.name}</p><p className="rc-muted">{dateLabel(confirmed.work_date)} · {confirmed.stops.length} visitas</p><div className="rc-notice"><CalendarCheck size={18}/> La próxima semana no cambia. Ninguna tienda se movió de su ruta fija.</div><div className="rc-actions"><Link className="button-primary" to="/monitoreo">Ver en Monitoreo</Link><button className="button-secondary" onClick={() => { setConfirmed(null); setSources([]); }}>Volver a combinaciones</button></div></section>}
    {data && !preview && <section className="rc-panel"><h2>Combinaciones y pendientes</h2>{!data.plans.length && <p className="rc-muted">Todavía no hay combinaciones guardadas.</p>}{data.plans.map(p => {
      const done = p.stops.filter(s => s.combination_completed).length;
      return <article className="rc-history" key={p.id}><div className="rc-between"><strong>{p.name}</strong><span className="rc-badge">{p.status === 'cancelled' ? 'Cancelada' : p.work_date < data.today ? 'Fecha terminada' : p.started_at ? 'En recorrido' : 'Preparada'}</span></div><p className="rc-muted">{data.staff.find(s => s.id === p.seller_id)?.name} · {dateLabel(p.work_date)} · {done} de {p.stops.length} visitas terminadas</p>{p.work_date < data.today && p.status === 'confirmed' && done < p.stops.length && <p className="rc-muted">{p.stops.length - done} pendientes conservadas para revisión y reprogramación.</p>}<details><summary>Ver paradas y origen</summary>{p.stops.map(s => <div className="rc-stop" key={s.id}><span>{s.combination_completed ? '✓ ' : ''}{s.stores?.name}<small>{s.combination_sources.map(o => (o.name ?? 'Ruta') + ' · ' + dateLabel(o.source_date)).join(' / ')}</small></span></div>)}</details>{p.status === 'confirmed' && !p.started_at && <details><summary>Cancelar esta combinación</summary><p className="rc-muted">Las rutas originales se conservan.</p><button className="button-secondary" disabled={busy} onClick={() => void perform(async () => { const result = await combinationCommand({ action: 'cancel', plan_id: p.id, revision: p.revision }); if (active.current !== scope || !mounted.current) return; if (confirmed?.id === p.id) setConfirmed(result.plan); await refresh(); })}>Confirmar cancelación</button></details>}</article>;
    })}</section>}
  </div>;
}
