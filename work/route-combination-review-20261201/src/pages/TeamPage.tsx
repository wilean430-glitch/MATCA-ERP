import { Suspense, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, Eye, LoaderCircle, RefreshCw, Search, Users, X } from 'lucide-react';
import { deferredPage } from '@/app/deferredPage';
import { ListPagination, useListPage } from '@/components/navigation/ListPagination';
import { useTeamDirectory } from '@/features/team/useTeamDirectory';
import { teamGroups, type TeamGroup, type TeamPerson } from '@/features/team/teamApi';
import { productionAreas, staffMoney } from '@/features/production/staffApi';
import '@/features/production/staff-workspace.css';
import '@/features/team/team.css';

const StaffAdmin = deferredPage(() => import('@/features/production/StaffAdmin').then(m => ({ default: m.StaffAdmin })));
const Commissions = deferredPage(() => import('@/pages/ProspectistManagementPage').then(m => ({ default: m.ProspectistManagementPage })));
function areaLabel(person: TeamPerson) {
  return person.roles.map(role => role === 'Produccion' ? person.area ? productionAreas[person.area] : 'Producción · Sin área' : teamGroups[role]).join(' · ');
}
export function teamCompensationSections(person: TeamPerson) {
  const salary = person.roles.includes('Produccion');
  const commission = person.roles.some(r => r === 'Prospector' || r === 'Vendedor') && (person.weekly_support != null || person.commission_mode != null);
  return { salary, commission };
}
export function TeamPage({ view = 'people' }: { view?: 'people' | 'payments' }) {
  const directory = useTeamDirectory();
  const { data, error, loading } = directory;
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState(''), [area, setArea] = useState('all'), [status, setStatus] = useState('active');
  const group = params.get('group') ?? 'all';
  useEffect(() => { setQuery(''); setArea('all'); setStatus('active'); }, [directory.scope]);
  const people = data?.people ?? [];
  const selected = people.find(person => person.user_id === params.get('person'));
  const visible = useMemo(() => {
    const term = query.trim().toLocaleLowerCase('es');
    return people.filter(p => (status === 'all' || p.is_active === (status === 'active')) && (group === 'all' || p.roles.includes(group as TeamGroup))
      && (area === 'all' || p.area === area) && `${p.name} ${p.full_name} ${p.email ?? ''}`.toLocaleLowerCase('es').includes(term));
  }, [data?.people, query, group, area, status]);
  const page = useListPage(visible, JSON.stringify([directory.scope, view, query, group, area, status]));
  const payAllowed = Boolean(data?.can_view_pay && data.can_manage);
  const schemes = selected ? teamCompensationSections(selected) : { salary: false, commission: false };
  const tabs = [ { id: 'datos', label: 'Datos' }, ...(selected?.roles.includes('Produccion') ? [{ id: 'area', label: 'Área de trabajo' }] : []),
    ...(payAllowed && schemes.salary ? [{ id: 'pagos', label: 'Sueldo y adelantos' }] : []), ...(payAllowed && schemes.commission ? [{ id: 'comisiones', label: 'Apoyo y comisiones' }] : []) ];
  const section = tabs.some(t => t.id === params.get('section')) ? params.get('section')! : 'datos';
  function open(person: TeamPerson) {
    const next = new URLSearchParams(params); next.set('person', person.user_id);
    const scheme = teamCompensationSections(person);
    next.set('section', view === 'payments' && payAllowed ? scheme.salary ? 'pagos' : scheme.commission ? 'comisiones' : 'datos' : 'datos'); setParams(next);
  }
  function selectSection(id: string) { const next = new URLSearchParams(params); next.set('section', id); setParams(next); }
  return <div className="page staff-workspace team-page">
    <header className="staff-heading"><div><p className="section-kicker">ADMINISTRACIÓN</p><h1>Equipo</h1><p className="staff-muted">{view === 'people' ? 'Personas y áreas de trabajo' : 'Consulta y administra los movimientos de cada persona'}</p></div><button className="staff-icon-button" aria-label="Actualizar equipo" title="Actualizar equipo" disabled={loading} onClick={() => void directory.refresh()}><RefreshCw size={18}/></button></header>
    <nav className="team-main-tabs" aria-label="Secciones de Equipo"><Link to="/equipo" aria-current={view === 'people' ? 'page' : undefined}>Personal</Link>{data?.can_view_pay && <Link to="/equipo/pagos" aria-current={view === 'payments' ? 'page' : undefined}>Pagos y compensaciones</Link>}</nav>
    {error && <div className="staff-error" role="alert">{error}{data && <p>Se conserva la última consulta confirmada.</p>}<button className="button-secondary" onClick={() => void directory.refresh()}>Reintentar consulta</button></div>}
    {loading && !data && <p role="status"><LoaderCircle size={18} className="spinner"/> Consultando equipo…</p>}
    {data && <><section className="team-toolbar" aria-label="Filtros del equipo"><label className="team-search"><Search size={18}/><input aria-label="Buscar persona" placeholder="Buscar persona o correo" value={query} onChange={e => setQuery(e.target.value)}/></label><select aria-label="Área del equipo" value={group} onChange={e => { const next = new URLSearchParams(params); next.set('group', e.target.value); setParams(next); setArea('all'); }}><option value="all">Todas las áreas</option>{Object.entries(teamGroups).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select><select aria-label="Estado del equipo" value={status} onChange={e => setStatus(e.target.value)}><option value="active">Activos</option><option value="all">Todos los estados</option><option value="inactive">Inactivos</option></select>{group === 'Produccion' && <select aria-label="Área de producción" value={area} onChange={e => setArea(e.target.value)}><option value="all">Todas las ramas</option>{Object.entries(productionAreas).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>}</section>
    {selected && <section className="team-person-detail" aria-label={`Ficha de ${selected.name}`}><header className="staff-heading"><div><p className="staff-muted">Ficha individual · {areaLabel(selected)}</p><h2>{selected.name}</h2></div><button className="staff-icon-button" aria-label="Cerrar ficha" onClick={() => { const next = new URLSearchParams(params); next.delete('person'); next.delete('section'); setParams(next); }}><X size={18}/></button></header>
      <div className="team-person-tabs" role="tablist" aria-label="Ficha de la persona">{tabs.map(t => <button key={t.id} role="tab" id={`person-tab-${t.id}`} aria-controls="person-panel" aria-selected={section === t.id} onClick={() => selectSection(t.id)}>{t.label}</button>)}</div>
      <div id="person-panel" role="tabpanel" aria-labelledby={`person-tab-${section}`}>
        {section === 'datos' && <><dl className="team-fields"><div><dt>Nombre completo</dt><dd>{selected.full_name || selected.name}</dd></div><div><dt>Área</dt><dd>{areaLabel(selected)}</dd></div><div><dt>Correo</dt><dd>{selected.email ?? 'Sin correo'}</dd></div><div><dt>Operador</dt><dd>{selected.operator_name ?? 'Sin operador vinculado'}</dd></div><div><dt>Estado</dt><dd>{selected.is_active ? 'Activo' : 'Inactivo'}</dd></div></dl>{!schemes.salary && !schemes.commission && <p className="staff-muted">Sin esquema de compensación configurado.</p>}</>}
        <Suspense fallback={<p role="status">Cargando ficha…</p>}>
          {section === 'area' && selected.roles.includes('Produccion') && <StaffAdmin key={selected.user_id+':area'} mode="team" worker={selected.user_id} section="team" embedded/>}
          {section === 'pagos' && schemes.salary && payAllowed && <StaffAdmin key={selected.user_id+':pay'} mode="team" worker={selected.user_id} section="payments" embedded/>}
          {section === 'comisiones' && schemes.commission && payAllowed && <Commissions key={selected.user_id} personId={selected.user_id} embedded/>}
        </Suspense>
      </div>
      {selected.roles.some(r => r === 'Prospector' || r === 'Vendedor') && <div className="staff-actions"><Link className="button-secondary" to={`/monitoreo/${selected.user_id}`}>Abrir monitoreo <ArrowRight size={16}/></Link></div>}
    </section>}
    {view === 'payments' && !selected && <p className="staff-muted">Selecciona una persona para ver su historial. Los sueldos y las comisiones conservan sus reglas actuales.</p>}
    <section aria-label="Directorio de personal">{page.visible.map(person => <div className="team-person-row" key={person.user_id}><div className="team-person-name"><strong>{person.name}</strong><small>{person.email ?? person.full_name}</small></div><div className="team-person-area"><span>{areaLabel(person)}</span><small>{person.operator_name ?? 'Sin operador vinculado'}</small></div><div className="team-remuneration">{data.can_view_pay && (person.roles.includes('Produccion') ? <><span>Sueldo semanal</span><strong>{person.weekly_salary === null ? 'Sin configurar' : staffMoney(person.weekly_salary)}</strong></> : teamCompensationSections(person).commission ? <><span>Apoyo semanal</span><strong>{person.weekly_support === null ? 'Sin configurar' : staffMoney(person.weekly_support)}</strong></> : <span>Sin esquema configurado</span>)}</div><span className={`team-person-status ${person.is_active ? 'active' : 'inactive'}`}>{person.is_active ? 'Activo' : 'Inactivo'}</span><button className="staff-icon-button" title={`Ver ficha de ${person.name}`} aria-label={`Ver ficha de ${person.name}`} onClick={() => open(person)}><Eye size={17}/></button></div>)}{!visible.length && <div className="team-empty"><Users size={24}/><p>No hay personas con estos filtros.</p></div>}<ListPagination pagination={page} label="Paginación de equipo"/></section></>}
  </div>;
}
