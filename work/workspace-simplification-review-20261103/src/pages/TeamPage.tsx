import { ReviewNotice } from '@/features/review/ReviewChanges';
import { StaffAdmin } from '@/features/production/StaffAdmin';
import { ProspectistManagementPage } from '@/pages/ProspectistManagementPage';
import { useEffect, useState } from 'react';
import { ArrowRight, Eye, Factory, LoaderCircle, RefreshCw, Search, Users, X } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import { loadTeamDirectory, teamGroups, type TeamGroup, type TeamPerson, type TeamSnapshot } from '@/features/team/teamApi';
import { productionAreas, staffDate, staffMoney } from '@/features/production/staffApi';
import '@/features/production/staff-workspace.css';
import '@/features/team/team.css';

const areaNames = { ...productionAreas, unassigned: 'Sin área asignada' };
function personArea(person: TeamPerson, group: TeamGroup) {
  if (group === 'Produccion') return person.area ? productionAreas[person.area] : 'Sin área asignada';
  return group === 'Prospector' ? 'Prospección' : group === 'Vendedor' ? 'Venta en ruta' : 'Supervisión';
}
function Remuneration({ person, group, allowed }: { person: TeamPerson; group: TeamGroup; allowed: boolean }) {
  if (!allowed) return <span className="staff-muted">Acceso reservado</span>;
  if (group === 'Prospector') return <div className="team-remuneration"><span>Apoyo semanal</span><strong>{person.weekly_support === null ? 'Sin configurar' : staffMoney(person.weekly_support)}</strong>
    {person.commission_mode === 'fixed' && person.commission_fixed_amount !== null && <small>Comisión por pieza: {staffMoney(person.commission_fixed_amount)}</small>}
    {person.commission_mode === 'percent' && person.commission_percent !== null && <small>Comisión: {person.commission_percent}%</small>}</div>;
  return <div className="team-remuneration"><span>Sueldo semanal</span><strong>{person.weekly_salary === null ? 'Sin configurar' : staffMoney(person.weekly_salary)}</strong>{person.salary_since && group === 'Produccion' && <small>Desde {staffDate(person.salary_since)}</small>}</div>;
}

export function TeamPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const requested = params.get('group');
  const group: TeamGroup = requested && Object.prototype.hasOwnProperty.call(teamGroups, requested) ? requested as TeamGroup : 'Produccion';
  const [data, setData] = useState<TeamSnapshot | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [query, setQuery] = useState('');
  const [area, setArea] = useState('all');
  const [status, setStatus] = useState('active');
  useEffect(() => {
    let cancelled = false;
    setLoading(true); setError('');
    void loadTeamDirectory().then(snapshot => { if (!cancelled) setData(snapshot); })
      .catch(e => { if (!cancelled) setError(e instanceof Error ? e.message : 'No fue posible consultar Equipo.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [revision, user?.id]);
  const snapshot = data?.actor_id === user?.id ? data : null;
  const people = snapshot?.people ?? [];
  const matchingStatus = (p: TeamPerson) => status === 'all' || p.is_active === (status === 'active');
  const visible = people.filter(p => p.roles.includes(group) && matchingStatus(p)
    && (group !== 'Produccion' || area === 'all' || (p.area ?? 'unassigned') === area)
    && `${p.name} ${p.full_name} ${p.email ?? ''}`.toLocaleLowerCase('es').includes(query.trim().toLocaleLowerCase('es')));
  const sections = group === 'Produccion' ? Object.entries(areaNames).map(([key,label]) => ({ key, label, people: visible.filter(p => (p.area ?? 'unassigned') === key) }))
    : [{ key: group, label: teamGroups[group], people: visible }];
  const selected = people.find(p => p.user_id === params.get('person') && p.roles.includes(group));
  const tabs = [{id:'datos',label:'Datos'}, ...(group === 'Produccion' ? [{id:'area',label:'Área de trabajo'}, ...(snapshot?.can_view_pay ? [{id:'pagos',label:'Sueldo y adelantos'}] : [])] : []), ...(group === 'Prospector' && snapshot?.can_manage && snapshot.can_view_pay ? [{id:'comisiones',label:'Comisiones y apoyos'}] : [])];
  const section = tabs.some(t=>t.id===params.get('section')) ? params.get('section')! : 'datos';
  function selectSection(value:string) { const next=new URLSearchParams(params); next.set('section',value); setParams(next); }
  function selectGroup(next: TeamGroup) { setParams({ group: next }); setArea('all'); setQuery(''); }
  return <div className="page staff-workspace team-page">
    <ReviewNotice section="team"/><header className="staff-heading"><div><p className="section-kicker">ADMINISTRACIÓN</p><h1>Equipo</h1><p className="staff-muted">Personas, áreas y remuneración</p></div>
      <div className="staff-actions"><Link className="button-secondary" to="/produccion"><Factory size={16} /> Ver órdenes</Link><button className="staff-icon-button" title="Actualizar equipo" aria-label="Actualizar equipo" disabled={loading} onClick={() => setRevision(n => n + 1)}><RefreshCw size={18} /></button></div>
    </header>
    {error && <div className="staff-error" role="alert">{error}<button className="button-secondary" onClick={() => setRevision(n => n + 1)}>Reintentar consulta</button></div>}
    <div className="team-groups" role="tablist" aria-label="Áreas del equipo">{Object.entries(teamGroups).map(([key,label]) => <button key={key} id={`team-tab-${key}`} role="tab" aria-selected={group === key} aria-controls="team-people" onClick={() => selectGroup(key as TeamGroup)}><span>{label}</span><strong>{snapshot ? people.filter(p => p.roles.includes(key as TeamGroup) && matchingStatus(p)).length : '—'}</strong></button>)}</div>
    <section className="team-toolbar" aria-label="Filtros de equipo"><label className="team-search"><Search size={18} /><span className="sr-only">Buscar en equipo</span><input type="search" aria-label="Buscar en equipo" placeholder="Buscar persona o correo" value={query} onChange={e => setQuery(e.target.value)} /></label>
      <label><span className="sr-only">Estado del equipo</span><select aria-label="Estado del equipo" value={status} onChange={e => setStatus(e.target.value)}><option value="active">Activos</option><option value="all">Todos los estados</option><option value="inactive">Inactivos</option></select></label>
      {group === 'Produccion' && <label><span className="sr-only">Área de producción</span><select aria-label="Área de producción" value={area} onChange={e => setArea(e.target.value)}><option value="all">Todas las áreas</option>{Object.entries(areaNames).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></label>}
    </section>
    {loading && !snapshot && <p className="staff-loading" role="status"><LoaderCircle size={18} className="spinner" /> Consultando equipo…</p>}
    {selected && snapshot && <section className="team-person-detail" aria-label={`Datos de ${selected.name}`}><div className="staff-heading"><div><p className="staff-muted">Ficha del equipo</p><h2>{selected.name}</h2></div><button className="staff-icon-button" aria-label="Cerrar ficha" title="Cerrar ficha" onClick={() => setParams({ group })}><X size={18} /></button></div>
      <div className="team-person-tabs" role="tablist" aria-label="Ficha de la persona">{tabs.map(tab=><button key={tab.id} id={'person-tab-'+tab.id} role="tab" aria-controls="person-panel" aria-selected={section===tab.id} onClick={()=>selectSection(tab.id)}>{tab.label}</button>)}</div>
      <div id="person-panel" role="tabpanel" aria-labelledby={'person-tab-'+section}>
      {section === 'datos' && <>      <dl className="team-fields"><div><dt>Nombre completo</dt><dd>{selected.full_name || selected.name}</dd></div><div><dt>Área</dt><dd>{personArea(selected, group)}</dd></div><div><dt>Correo</dt><dd>{selected.email ?? 'Sin correo'}</dd></div><div><dt>Operador</dt><dd>{selected.operator_name ?? 'Sin operador vinculado'}</dd></div><div><dt>Estado</dt><dd>{selected.is_active ? 'Activo' : 'Inactivo'}</dd></div><div><dt>Remuneración</dt><dd><Remuneration person={selected} group={group} allowed={snapshot.can_view_pay} /></dd></div></dl></>}
      {section === 'area' && group === 'Produccion' && <StaffAdmin key={selected.user_id+':area'} mode="team" worker={selected.user_id} section="team" embedded/>}
      {section === 'pagos' && group === 'Produccion' && snapshot.can_view_pay && <StaffAdmin key={selected.user_id+':pagos'} mode="team" worker={selected.user_id} section="payments" embedded/>}
      {section === 'comisiones' && snapshot.can_manage && snapshot.can_view_pay && <ProspectistManagementPage key={selected.user_id} personId={selected.user_id} embedded/>}
      </div>
      <div className="staff-actions">{['Prospector','Vendedor'].includes(group) && <Link className="button-secondary" to={'/monitoreo/'+selected.user_id}>Abrir monitoreo <ArrowRight size={16}/></Link>}{snapshot.can_manage && group === 'Prospector' && <Link className="button-secondary" to={'/prospectistas?view=operacion&person='+selected.user_id}>Actividad comercial</Link>}</div>
    </section>}
    <section role="tabpanel" id="team-people" aria-labelledby={`team-tab-${group}`}>
      {snapshot && group === 'Produccion' && <p className="staff-muted">Abre la ficha de una persona para consultar su área, sueldo y adelantos.</p>}
      {snapshot && !visible.length && <div className="team-empty"><Users size={24} /><h2>Sin personas para mostrar</h2><p className="staff-muted">No hay coincidencias con los filtros actuales.</p><button className="button-secondary" onClick={() => { setQuery(''); setArea('all'); setStatus('all'); }}>Restablecer filtros</button></div>}
      {snapshot && sections.filter(s => s.people.length).map(section => <section key={section.key} className="team-section" aria-label={section.label}><header><h2>{section.label}</h2><span className="staff-muted">{section.people.length} {section.people.length === 1 ? 'persona' : 'personas'}</span></header>
        <div className="team-column-head" aria-hidden="true"><span>Persona</span><span>Área / operador</span><span>Remuneración</span><span>Estado</span><span></span></div>
        {section.people.map(p => <div className="team-person-row" key={p.user_id}><div className="team-person-name"><strong>{p.name}</strong><small>{p.email ?? p.full_name}</small></div><div className="team-person-area"><span>{personArea(p,group)}</span><small>{p.operator_name ?? 'Sin operador vinculado'}</small></div><Remuneration person={p} group={group} allowed={snapshot.can_view_pay} /><span className={`team-person-status ${p.is_active ? 'active' : 'inactive'}`}>{p.is_active ? 'Activo' : 'Inactivo'}</span><button className="staff-icon-button" title={`Ver datos de ${p.name}`} aria-label={`Ver datos de ${p.name}`} onClick={() => setParams({ group, person: p.user_id })}><Eye size={17} /></button></div>)}
      </section>)}
    </section>
  </div>;
}
