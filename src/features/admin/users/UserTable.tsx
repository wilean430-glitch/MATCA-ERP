import { ManagedUser } from '@/domain/users/types';
import { UserAvatar } from '@/features/admin/users/UserAvatar';

type UserTableProps = {
  users: ManagedUser[];
  canEdit: boolean;
  onEdit: (user: ManagedUser) => void;
  onDetail: (user: ManagedUser) => void;
  onPassword: (user: ManagedUser) => void;
  onToggleStatus: (user: ManagedUser) => void;
};

export function UserTable({ users, canEdit, onEdit, onDetail, onPassword, onToggleStatus }: UserTableProps) {
  return (
    <div style={{ background: '#fff', borderRadius: '12px', border: '1px solid #ddd', overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr style={{ background: '#f8fafc' }}>
            <th style={headerCellStyle}>Usuario</th>
            <th style={headerCellStyle}>Correo</th>
            <th style={headerCellStyle}>Rol</th>
            <th style={headerCellStyle}>Estado</th>
            <th style={headerCellStyle}>Fecha creacion</th>
            <th style={headerCellStyle}>Acciones</th>
          </tr>
        </thead>
        <tbody>
          {users.map((user) => (
            <tr key={user.user_id} style={{ borderTop: '1px solid #e5e7eb' }}>
              <td style={cellStyle}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <UserAvatar name={user.display_name || user.full_name} avatarPath={user.avatar_path} />
                  <div>
                    <strong>{user.display_name || user.full_name}</strong>
                    <div style={{ color: '#64748b', fontSize: '13px' }}>{user.full_name}</div>
                  </div>
                </div>
              </td>
              <td style={cellStyle}>{user.email ?? '-'}</td>
              <td style={cellStyle}>
                <span style={{ ...roleBadgeStyle, background: user.role_name ? '#dbeafe' : '#f1f5f9', color: user.role_name ? '#1d4ed8' : '#475569' }}>
                  {user.role_name ?? 'Sin rol'}
                </span>
              </td>
              <td style={cellStyle}>
                <span
                  style={{
                    padding: '5px 10px',
                    borderRadius: '999px',
                    background: user.is_active ? '#dcfce7' : '#fee2e2',
                    color: user.is_active ? '#166534' : '#991b1b',
                    fontWeight: 800,
                    fontSize: '12px',
                  }}
                >
                  {user.is_active ? 'Activo' : 'Inactivo'}
                </span>
              </td>
              <td style={cellStyle}>{new Date(user.created_at).toLocaleDateString()}</td>
              <td style={cellStyle}>
                <button type="button" onClick={() => onDetail(user)} style={smallButtonStyle}>
                  Ver
                </button>
                {canEdit && (
                  <>
                    <button type="button" onClick={() => onEdit(user)} style={smallButtonStyle}>
                      Editar
                    </button>
                    <button type="button" onClick={() => onToggleStatus(user)} style={{ ...smallButtonStyle, ...(user.is_active ? { background: '#fef2f2', color: '#b91c1c' } : { background: '#ecfdf5', color: '#047857' }) }}>
                      {user.is_active ? 'Desactivar' : 'Activar'}
                    </button>
                    <button type="button" onClick={() => onPassword(user)} style={smallButtonStyle}>
                      Contraseña
                    </button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const headerCellStyle = {
  padding: '12px',
  textAlign: 'left',
  fontSize: '13px',
  color: '#475569',
} satisfies React.CSSProperties;

const cellStyle = {
  padding: '12px',
  verticalAlign: 'middle',
} satisfies React.CSSProperties;

const roleBadgeStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  padding: '5px 10px',
  borderRadius: '999px',
  fontWeight: 800,
  fontSize: '12px',
} satisfies React.CSSProperties;

const smallButtonStyle = {
  marginRight: '6px',
  marginBottom: '6px',
  padding: '7px 10px',
  border: '1px solid #cbd5e1',
  background: '#fff',
  borderRadius: '8px',
  cursor: 'pointer',
} satisfies React.CSSProperties;
