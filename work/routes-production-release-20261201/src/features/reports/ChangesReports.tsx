import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { businessDateKey } from '@/domain/seller-operation/journeyPeriod';
import { getSyncIdentity } from '@/lib/offline/syncIdentity';
import { readChangesHistory } from './changesReportApi';
import { buildChangesReport, changeReasons, filterChanges, type ChangesSource, type ReportChange } from './changesReportModel';
import { periodBounds, reportDate, reportNumber } from './salesReportModel';
import { reportDayStart } from './reportDateRange';
import './sales-reports.css';
import './changes-reports.css';

const time = (date: string) => new Date(date).toLocaleTimeString('es-MX', { timeZone: 'America/Mexico_City', hour: '2-digit', minute: '2-digit' });
function ChangeDetail({ change, onClose }: { change: ReportChange; onClose: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => { ref.current?.scrollIntoView({ block: 'nearest' }); }, [change.id]);
  return <section ref={ref} id="changes-detail" className="changes-detail" aria-label="Detalle del cambio">
    <div className="mr-section-head"><div><p className="mr-eyebrow">DETALLE DEL CAMBIO</p><h2>{change.storeName}</h2><p className="mr-muted">{reportDate(change.day, true)} · {time(change.date)} · {change.sellerName}</p></div><button className="mr-sale-close" onClick={onClose}>Cerrar detalle</button></div>
    <p className="changes-reason">{change.reason}</p>
    {change.warnings.length > 0 && <div role="note" className="report-warning"><AlertTriangle size={18}/><div><strong>Este registro necesita revisión</strong>{change.warnings.map(warning => <p key={warning}>{warning}</p>)}<p>Solo se muestra lo guardado; no se completaron ni modificaron cantidades.</p></div></div>}
    <div className="changes-products">{[['Recogió de la tienda', change.received], ['Entregó a la tienda', change.delivered], ...(change.other.length ? [['Sin dirección confirmada', change.other]] : [])].map(([title, values]) => <div key={String(title)}><h3>{String(title)}</h3>{(values as ReportChange['received']).length ? <ul>{(values as ReportChange['received']).map(line => <li key={line.id}><span>{line.productName}</span><strong>{line.quantity === null ? 'Por revisar' : `${reportNumber(line.quantity)} pzas`}</strong></li>)}</ul> : <p className="mr-muted">Desglose no disponible.</p>}</div>)}</div>
    <p className="changes-footnote">Un cambio no es una venta nueva. Esta pantalla solo consulta registros; no mueve inventario ni cobra dinero.</p>
  </section>;
}

export function ChangesReports() {
  const { user, roles, currentOperator, currentMembership } = useAuth(), identity = getSyncIdentity();
  const scope = JSON.stringify([user?.id, identity.userId, identity.generation, currentOperator?.id, currentMembership?.operator_id, roles]);
  const [period, setPeriod] = useState('day'), [day, setDay] = useState(businessDateKey());
  const [person, setPerson] = useState('all'), [reason, setReason] = useState('all'), [query, setQuery] = useState('');
  const [page, setPage] = useState(0), [selectedId, setSelectedId] = useState<string | null>(null), [refresh, setRefresh] = useState(0);
  const [from, to] = periodBounds(day, period);
  const valid = useMemo(() => { try { reportDayStart(from); reportDayStart(to); return from <= to; } catch { return false; } }, [from, to]);
  const [state, setState] = useState<{ scope: string; from: string; to: string; source: ChangesSource | null; loading: boolean; error: string }>({ scope, from, to, source: null, loading: true, error: '' });
  useEffect(() => {
    if (!valid) return;
    let active = true; const controller = new AbortController(), expected = getSyncIdentity();
    const current = () => active && getSyncIdentity().generation === expected.generation && getSyncIdentity().userId === expected.userId;
    setState(previous => previous.scope === scope && previous.from === from && previous.to === to ? { ...previous, loading: true, error: '' } : { scope, from, to, source: null, loading: true, error: '' });
    readChangesHistory(from, to, controller.signal).then(source => {
      if (current()) setState({ scope, from, to, source, loading: false, error: '' });
    }).catch(error => {
      if (!current()) return;
      const message = !navigator.onLine ? 'Conéctate para consultar el historial guardado.' : error?.code === '42501' ? 'Tu cuenta no tiene permiso para consultar estos cambios.' : 'No fue posible actualizar los cambios. Vuelve a intentar; tus registros siguen guardados.';
      setState(previous => ({ ...previous, loading: false, error: message }));
    });
    return () => { active = false; controller.abort(); };
  }, [scope, from, to, refresh, valid]);
  useEffect(() => { setPage(0); setSelectedId(null); }, [from, to, person, reason, query, scope]);
  useEffect(() => { setPerson('all'); setReason('all'); setQuery(''); }, [scope]);
  const matching = valid && state.scope === scope && state.from === from && state.to === to;
  const source = matching ? state.source : null, loading = valid && (!matching || state.loading), error = matching ? state.error : '';
  const rows = useMemo(() => source ? buildChangesReport(source) : [], [source]);
  const people = useMemo(() => [...new Map(rows.map(row => [row.sellerId, row.sellerName])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [rows]);
  const reasons = useMemo(() => [...new Map(rows.map(row => [row.reasonCode, row.reason])).entries()], [rows]);
  const filtered = useMemo(() => filterChanges(rows, from, to, person, reason, query), [rows, from, to, person, reason, query]);
  const pages = Math.max(1, Math.ceil(filtered.length / 10)), currentPage = Math.min(page, pages - 1), shown = filtered.slice(currentPage * 10, currentPage * 10 + 10);
  const selected = filtered.find(row => row.id === selectedId), incomplete = filtered.some(row => row.warnings.length > 0);
  const received = filtered.reduce((n, row) => n + row.receivedCount, 0), delivered = filtered.reduce((n, row) => n + row.deliveredCount, 0);
  return <div className="sales-reports changes-reports"><div className="mr-main">
    <header className="mr-heading"><div><p className="mr-eyebrow">CONTROL DE PRODUCTO</p><h1>Historial de cambios</h1><p className="mr-subtitle">Qué recogieron, qué entregaron y por qué.</p></div><button className="report-refresh" onClick={() => setRefresh(value => value + 1)} disabled={loading || !valid}><RefreshCw size={17}/>{loading ? 'Consultando…' : 'Actualizar'}</button></header>
    <div className="changes-filters"><div className="mr-segments" role="group" aria-label="Periodo de cambios">{[['day', 'Día'], ['week', 'Semana'], ['month', 'Mes']].map(([value, label]) => <button key={value} aria-pressed={period === value} onClick={() => setPeriod(value)}>{label}</button>)}</div>
      <label className="mr-field">Fecha de referencia<input aria-label="Fecha de referencia" type="date" value={day} onChange={event => setDay(event.target.value)}/></label>
      <label className="mr-field">Persona<select aria-label="Persona" value={person} onChange={event => setPerson(event.target.value)}><option value="all">Todas las personas</option>{people.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
      <label className="mr-field">Motivo<select aria-label="Motivo" value={reason} onChange={event => setReason(event.target.value)}><option value="all">Todos los motivos</option>{Object.entries(changeReasons).map(([id, name]) => <option key={id} value={id}>{name}</option>)}{reasons.filter(([id]) => !changeReasons[id]).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
      <label className="mr-field changes-search">Buscar tienda o producto<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Nombre de tienda o producto"/></label>
    </div>
    {!valid && <p role="alert" className="report-warning">Elige una fecha válida para consultar los cambios.</p>}
    {error && <div role="alert" className="report-warning"><AlertTriangle size={18}/><div><strong>{error}</strong>{source && <p>Se conserva la consulta del {new Date(source.fetchedAt).toLocaleString('es-MX', { timeZone: 'America/Mexico_City' })}; no es una actualización confirmada.</p>}</div></div>}
    {source ? <>
      <div className="changes-period"><span>{reportDate(from, true)}{from !== to ? ` al ${reportDate(to, true)}` : ''}</span><span>Solo cambios guardados en el servidor</span></div>
      <section className="changes-summary" aria-label="Resumen de cambios"><article><span>Cambios</span><strong>{filtered.length}</strong></article><article><span>Piezas recogidas</span><strong>{reportNumber(received)}{incomplete ? '*' : ''}</strong></article><article><span>Piezas entregadas</span><strong>{reportNumber(delivered)}{incomplete ? '*' : ''}</strong></article><article><span>Personas</span><strong>{new Set(filtered.map(row => row.sellerId).filter(Boolean)).size}</strong></article></section>
      {incomplete && <p className="report-warning">* Hay registros incompletos: los totales de piezas son parciales. Abre su detalle para revisarlos.</p>}
      <section className="mr-panel changes-history"><div className="mr-section-head"><h2>Cambios registrados</h2><span className="mr-muted">{filtered.length} {filtered.length === 1 ? 'registro' : 'registros'}</span></div>
        <p className="changes-footnote">Recogió = producto que volvió de la tienda. Entregó = producto que se dejó en su lugar.</p>
        <table className="changes-table"><thead><tr><th>Fecha</th><th>Tienda / persona</th><th>Motivo</th><th>Recogió</th><th>Entregó</th><th>Detalle</th></tr></thead><tbody>{shown.map(row => <tr key={row.id}><td className="change-date">{reportDate(row.day)}<small>{time(row.date)}</small></td><td className="change-store"><strong>{row.storeName}</strong><small>{row.sellerName}</small></td><td className="change-reason"><span>{row.reason}</span>{row.warnings.length > 0 && <small className="change-needs-review">Por revisar</small>}</td><td className="change-received"><span className="change-mobile-label">Recogió </span>{reportNumber(row.receivedCount)}{row.warnings.length ? '*' : ''}</td><td className="change-delivered"><span className="change-mobile-label">Entregó </span>{reportNumber(row.deliveredCount)}{row.warnings.length ? '*' : ''}</td><td className="change-action"><button className="mr-sale-open" aria-label={`Ver cambio de ${row.storeName}`} aria-expanded={selectedId === row.id} aria-controls="changes-detail" onClick={() => setSelectedId(selectedId === row.id ? null : row.id)}>Ver detalle</button></td></tr>)}</tbody></table>
        {!filtered.length && <p className="mr-history-empty">No hay cambios para estas fechas y filtros. Puedes elegir otro día, semana o mes.</p>}
        <div className="mr-history-pagination"><span>Página {currentPage + 1} de {pages}</span><div><button disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Anterior</button><button disabled={currentPage + 1 >= pages} onClick={() => setPage(currentPage + 1)}>Siguiente</button></div></div>
        {selected && <ChangeDetail change={selected} onClose={() => setSelectedId(null)}/>}
      </section>
      <p className="changes-footnote">Última consulta: {new Date(source.fetchedAt).toLocaleString('es-MX', { timeZone: 'America/Mexico_City' })}. Si faltan cambios recién capturados, sincroniza el celular de origen y actualiza este historial.</p>
    </> : valid && <p role="status" className="mr-empty">{loading ? 'Consultando los cambios guardados…' : 'El historial no está disponible. Vuelve a intentar con conexión.'}</p>}
  </div></div>;
}
