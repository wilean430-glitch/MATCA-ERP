import { AdminNavigation } from './AdminNavigation';
import { NavLink } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import { navigationByRole } from '@/config/navigation';

export function RoleNavigation() {
  const { primaryRole } = useAuth();
  const items = primaryRole ? navigationByRole[primaryRole] : [];

  if (primaryRole === 'Administrador') return <AdminNavigation />;

  return (
    <nav className={`role-nav ${items.length<=7?'role-nav-compact':''}`} style={{ '--nav-count': items.length } as React.CSSProperties} aria-label="Navegacion principal">
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <NavLink key={item.path} to={item.path} end={item.path === '/' || item.path === '/produccion'} className="nav-item" aria-label={item.label}>
            <Icon size={19} />
            <span className="nav-label-full">{item.label}</span><span className="nav-label-mobile" hidden>{item.mobileLabel??item.label}</span>
          </NavLink>
        );
      })}
    </nav>
  );
}
