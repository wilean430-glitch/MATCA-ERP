import { NavLink } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import { navigationByRole } from '@/config/navigation';

export function RoleNavigation() {
  const { primaryRole } = useAuth();
  const items = primaryRole ? navigationByRole[primaryRole] : [];

  return (
    <nav className="role-nav" aria-label="Navegacion principal">
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <NavLink key={item.path} to={item.path} end={item.path === '/'} className="nav-item">
            <Icon size={19} />
            <span>{item.label}</span>
          </NavLink>
        );
      })}
    </nav>
  );
}
