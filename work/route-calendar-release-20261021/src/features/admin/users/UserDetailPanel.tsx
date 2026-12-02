import { ManagedUser } from '@/domain/users/types';
import { UserAvatar } from '@/features/admin/users/UserAvatar';

type UserDetailPanelProps = {
  user: ManagedUser | null;
  onClose: () => void;
};

export function UserDetailPanel({ user, onClose }: UserDetailPanelProps) {
  if (!user) return null;

  return (
    <section style={{ background: '#fff', border: '1px solid #ddd', borderRadius: '12px', padding: '18px', marginTop: '16px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
        <div style={{ display: 'flex', gap: '14px', alignItems: 'center' }}>
          <UserAvatar name={user.display_name || user.full_name} avatarPath={user.avatar_path} size={72} />
          <div>
            <h3 style={{ margin: 0 }}>{user.display_name || user.full_name}</h3>
            <p style={{ margin: '4px 0', color: '#64748b' }}>{user.email ?? '-'}</p>
          </div>
        </div>
        <button type="button" onClick={onClose} style={{ height: '36px' }}>
          Cerrar
        </button>
      </div>

      <div style={{ marginTop: '16px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: '10px' }}>
        <Info label="Nombre" value={user.full_name} />
        <Info label="Rol" value={user.role_name ?? 'Sin rol'} />
        <Info label="Estado" value={user.is_active ? 'Activo' : 'Inactivo'} />
        <Info label="Fecha creacion" value={new Date(user.created_at).toLocaleDateString()} />
      </div>

      <div style={{ marginTop: '16px' }}>
        <strong>Rutas asignadas activas</strong>
        {user.assigned_routes.length === 0 && <p>Sin rutas activas asignadas.</p>}
        {user.assigned_routes.map((route) => (
          <p key={`${route.route_id}-${route.assigned_date}`}>
            {route.route_code} - {route.route_name}
          </p>
        ))}
        <p>Total rutas activas: {user.assigned_routes.length}</p>
      </div>
    </section>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ background: '#f8fafc', borderRadius: '8px', padding: '10px' }}>
      <p style={{ margin: 0, color: '#64748b', fontSize: '13px' }}>{label}</p>
      <strong>{value}</strong>
    </div>
  );
}
