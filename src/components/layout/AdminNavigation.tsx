import { localReviewEnabled, ReviewDot } from '@/features/review/ReviewChanges';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ChevronDown, Menu, X } from 'lucide-react';
import { adminHome, adminSync, adminNavigationGroups, adminItemMatches, type NavigationItem } from '@/config/navigation';
import './admin-navigation.css';

export function AdminNavigation() {
  const { pathname, search } = useLocation();
  const activeGroup = adminNavigationGroups.find(group => group.items.some(item => adminItemMatches(item, pathname, search)))?.id ?? null;
  const [expanded, setExpanded] = useState<string | null>(activeGroup);
  const [open, setOpen] = useState(false);
  const [mobile, setMobile] = useState(() => window.matchMedia('(max-width: 820px)').matches);
  const panel = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const current = [adminHome, ...adminNavigationGroups.flatMap(group => group.items), adminSync].find(item => adminItemMatches(item, pathname, search));
  useEffect(() => { setExpanded(activeGroup); setOpen(false); }, [pathname, search, activeGroup]);
  useEffect(() => {
    const query = window.matchMedia('(max-width: 820px)');
    const update = () => { setMobile(query.matches); setOpen(false); };
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    if (!mobile || !open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const frame = requestAnimationFrame(() => panel.current?.querySelector<HTMLButtonElement>('button')?.focus());
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setOpen(false); }
      if (event.key !== 'Tab') return;
      const items = [...(panel.current?.querySelectorAll<HTMLElement>('a[href], button') ?? [])].filter(el => el.getClientRects().length);
      const first = items[0], last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', keyboard);
    return () => { cancelAnimationFrame(frame); document.body.style.overflow = previous; document.removeEventListener('keydown', keyboard); trigger.current?.focus(); };
  }, [mobile, open]);
  function destination(item: NavigationItem) {
    const Icon = item.icon;
    const active = adminItemMatches(item, pathname, search);
    return <Link key={item.path} to={item.path} className={`admin-destination${active ? ' selected' : ''}`} aria-current={active ? 'page' : undefined}><Icon size={18} /><span>{item.label}</span>{['/reportes','/equipo','/prospectistas','/reprogramaciones','/monitoreo'].includes(item.path) && <ReviewDot />}</Link>;
  }
  return <>
    <div className="admin-mobile-bar"><button className="admin-menu-trigger" ref={trigger} aria-expanded={open} aria-controls="admin-menu" onClick={() => setOpen(true)}><span className="admin-menu-icon"><Menu size={19} strokeWidth={1.8} /></span><span className="admin-menu-label">Menú</span><ChevronDown size={13} className="admin-menu-chevron" aria-hidden="true" /></button><span className="admin-mobile-location">{current?.label ?? 'Administración'}</span></div>
    {mobile && open && <div className="admin-backdrop" onClick={() => setOpen(false)} aria-hidden="true" />}
    <aside ref={panel} id="admin-menu" className={`role-nav admin-nav${open ? ' is-open' : ''}`} role={mobile && open ? 'dialog' : undefined} aria-modal={mobile && open ? true : undefined} aria-label="Menú de administración">
      <div className="admin-nav-heading"><div><small>MATCA</small><strong>Administración</strong></div><button className="admin-drawer-close" onClick={() => setOpen(false)} aria-label="Cerrar menú"><X size={20} /></button></div>
      <nav aria-label="Navegación principal" className="admin-nav-scroll">
        {destination(adminHome)}
        {localReviewEnabled && <Link to="/revision" className="admin-destination review-nav-link"><ReviewDot /><span>Cambios por revisar</span></Link>}
        <p className="admin-nav-caption">ESPACIOS DE TRABAJO</p>
        {adminNavigationGroups.map(group => { const Icon = group.icon; return <div className="admin-nav-group" key={group.id}>
          <button className={`admin-group-toggle${activeGroup === group.id ? ' current-group' : ''}`} aria-expanded={expanded === group.id} aria-controls={`nav-${group.id}`} onClick={() => setExpanded(expanded === group.id ? null : group.id)}><Icon size={19} /><span>{group.label}</span><ChevronDown size={15} className={expanded === group.id ? 'rotated' : ''} /></button>
          <div id={`nav-${group.id}`} hidden={expanded !== group.id} className="admin-group-links">{group.items.map(destination)}</div>
        </div>; })}
      </nav>
      <div className="admin-nav-footer">{destination(adminSync)}<small>Estado y pendientes del dispositivo</small></div>
    </aside>
  </>;
}
