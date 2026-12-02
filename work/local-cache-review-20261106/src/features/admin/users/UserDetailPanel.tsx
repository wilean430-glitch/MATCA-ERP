import { ManagedUser } from '@/domain/users/types';
import { UserAvatar } from '@/features/admin/users/UserAvatar';
import { Link } from 'react-router-dom';

type UserDetailPanelProps = {
  user: ManagedUser | null;
  onClose: () => void;
};

export function UserDetailPanel({ user, onClose }: UserDetailPanelProps) {
  if (!user) return null;

  return (
    <section>
        <div className="users-detail-person">
          <UserAvatar name={user.display_name || user.full_name} avatarPath={user.avatar_path} size={52} />
          <div>
            <h3>{user.display_name || user.full_name}</h3>
            <p>{user.email ?? 'Sin correo'}</p>
          </div>
        </div>
      <dl className="users-detail-fields">
        <Info label="Nombre" value={user.full_name} />
        <Info label="Rol" value={user.role_name ?? 'Sin rol'} />
        <Info label="Estado" value={user.is_active ? 'Activo' : 'Inactivo'} />
        <Info label="Fecha de alta" value={new Date(user.created_at).toLocaleDateString('es-MX',{timeZone:'America/Mexico_City'})} />
      </dl>

      {user.role_name && ['Produccion','Prospector','Vendedor','Supervisor'].includes(user.role_name) && <p><Link className="users-secondary" to={`/equipo?group=${user.role_name}&person=${user.user_id}`} onClick={onClose}>Ver en Equipo</Link></p>}
      {user.role_name !== 'Produccion' && <div className="users-detail-routes">
        <h4>Rutas asignadas <span className="users-muted">· {user.assigned_routes.length}</span></h4>
        {user.assigned_routes.length === 0 && <p>Sin rutas activas asignadas.</p>}
        {user.assigned_routes.map((route) => (
          <p key={`${route.route_id}-${route.assigned_date}`}>
            {route.route_code} - {route.route_name}
          </p>
        ))}
      </div>}
      <div className="users-dialog-actions"><button type="button" className="users-secondary" onClick={onClose}>Cerrar perfil</button></div>
    </section>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
