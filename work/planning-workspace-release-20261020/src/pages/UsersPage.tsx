import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/app/providers/AuthProvider';
import { RoleGate } from '@/features/auth/RoleGate';
import { ManagedUser, RoleOption, UserFormValues } from '@/domain/users/types';
import {
  createAuthUser,
  getManagedUsers,
  getRoles,
  resetUserPassword,
  setUserAvatarPath,
  updateUserProfile,
} from '@/domain/users/usersApi';

type FeedbackState = {
  type: 'success' | 'error' | 'info';
  message: string;
};
import { uploadUserAvatar } from '@/domain/users/userAvatars';
import { UserForm } from '@/features/admin/users/UserForm';
import { UserTable } from '@/features/admin/users/UserTable';
import { UserDetailPanel } from '@/features/admin/users/UserDetailPanel';
import { PasswordPanel } from '@/features/admin/users/PasswordPanel';

export function UsersPage() {
  const { primaryRole } = useAuth();
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [roles, setRoles] = useState<RoleOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [formMode, setFormMode] = useState<'create' | 'edit' | null>(null);
  const [selectedUser, setSelectedUser] = useState<ManagedUser | null>(null);
  const [detailUser, setDetailUser] = useState<ManagedUser | null>(null);
  const [passwordUser, setPasswordUser] = useState<ManagedUser | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [feedback, setFeedback] = useState<FeedbackState | null>(null);

  const canEdit = primaryRole === 'Administrador';
  const canRead = primaryRole === 'Administrador' || primaryRole === 'Supervisor';

  const activeUsers = useMemo(() => users.filter((user) => user.is_active).length, [users]);
  const filteredUsers = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();

    return users.filter((user) => {
      const hayTexto = !term || [user.full_name, user.display_name, user.email ?? ''].join(' ').toLowerCase().includes(term);
      const hayRol = roleFilter === 'all' || user.role_name === roleFilter;
      const hayEstado = statusFilter === 'all' || (statusFilter === 'active' ? user.is_active : !user.is_active);

      return hayTexto && hayRol && hayEstado;
    });
  }, [roleFilter, searchTerm, statusFilter, users]);

  async function loadPageData() {
    setLoading(true);
    try {
      const [loadedUsers, loadedRoles] = await Promise.all([getManagedUsers(), getRoles()]);
      setUsers(loadedUsers);
      setRoles(loadedRoles);
    } catch (error) {
      setFeedback({ type: 'error', message: error instanceof Error ? error.message : 'No fue posible cargar usuarios' });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (canRead) {
      void loadPageData();
    }
  }, [canRead]);

  function closePanels() {
    setFormMode(null);
    setSelectedUser(null);
    setPasswordUser(null);
  }

  function clearFeedback() {
    setFeedback(null);
  }

  async function handleCreateUser(values: UserFormValues, avatarFile: File | null) {
    try {
      const created = await createAuthUser(values);

      if (avatarFile) {
        const avatarPath = await uploadUserAvatar(created.user_id, avatarFile);
        await setUserAvatarPath(created.user_id, avatarPath);
      }

      closePanels();
      await loadPageData();
      setFeedback({ type: 'success', message: 'Usuario creado correctamente.' });
    } catch (error) {
      setFeedback({ type: 'error', message: error instanceof Error ? error.message : 'No fue posible crear usuario' });
    }
  }

  async function handleUpdateUser(values: UserFormValues, avatarFile: File | null) {
    if (!selectedUser) return;

    try {
      let avatarPath = selectedUser.avatar_path;

      if (avatarFile) {
        avatarPath = await uploadUserAvatar(selectedUser.user_id, avatarFile);
      }

      await updateUserProfile(selectedUser, {
        full_name: values.full_name,
        display_name: values.display_name,
        role_id: values.role_id,
        is_active: values.is_active,
        avatar_path: avatarPath,
      });

      closePanels();
      await loadPageData();
      setFeedback({ type: 'success', message: 'Usuario actualizado correctamente.' });
    } catch (error) {
      setFeedback({ type: 'error', message: error instanceof Error ? error.message : 'No fue posible actualizar usuario' });
    }
  }

  async function handleToggleStatus(user: ManagedUser) {
    if (!canEdit) {
      setFeedback({ type: 'error', message: 'Solo un administrador puede cambiar el estado de los usuarios.' });
      return;
    }

    try {
      await updateUserProfile(user, {
        full_name: user.full_name,
        display_name: user.display_name,
        role_id: user.role_id ?? '',
        is_active: !user.is_active,
        avatar_path: user.avatar_path,
      });

      await loadPageData();
      setFeedback({ type: 'success', message: user.is_active ? 'Usuario desactivado correctamente.' : 'Usuario activado correctamente.' });
    } catch (error) {
      setFeedback({ type: 'error', message: error instanceof Error ? error.message : 'No fue posible cambiar el estado del usuario' });
    }
  }

  async function handleResetPassword(password: string) {
    if (!passwordUser) return;

    try {
      await resetUserPassword(passwordUser.user_id, password);
      setPasswordUser(null);
      setFeedback({ type: 'success', message: 'Contraseña actualizada correctamente.' });
    } catch (error) {
      setFeedback({ type: 'error', message: error instanceof Error ? error.message : 'No fue posible cambiar contraseña' });
    }
  }

  if (!canRead) {
    return (
      <div className="page">
        <p className="section-kicker">USUARIOS</p>
        <h2>Sin acceso</h2>
        <p className="page-description">Tu rol no tiene acceso al modulo de usuarios.</p>
      </div>
    );
  }

  return (
    <div className="page" style={{ maxWidth: '1180px' }}>
      <p className="section-kicker">ADMINISTRACION</p>
      <h2>Usuarios</h2>
      <p className="page-description">Administra usuarios reales de Supabase Auth, perfiles, roles, estado, avatares y rutas asignadas.</p>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))', gap: '12px', marginTop: '18px' }}>
        <Metric label="Usuarios" value={users.length} />
        <Metric label="Activos" value={activeUsers} />
        <Metric label="Inactivos" value={users.length - activeUsers} />
      </div>

      {feedback && (
        <div
          role="status"
          style={{
            marginTop: '18px',
            padding: '12px 14px',
            borderRadius: '10px',
            background: feedback.type === 'error' ? '#fef2f2' : feedback.type === 'success' ? '#ecfdf5' : '#eff6ff',
            color: feedback.type === 'error' ? '#b91c1c' : feedback.type === 'success' ? '#047857' : '#1d4ed8',
            border: `1px solid ${feedback.type === 'error' ? '#fecaca' : feedback.type === 'success' ? '#a7f3d0' : '#bfdbfe'}`,
            fontWeight: 700,
          }}
        >
          {feedback.message}
          <button type="button" onClick={clearFeedback} style={{ marginLeft: '10px', border: 'none', background: 'transparent', cursor: 'pointer', fontWeight: 800 }}>
            Cerrar
          </button>
        </div>
      )}

      <div style={{ marginTop: '18px', background: '#fff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '16px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center', justifyContent: 'space-between' }}>
          <input
            type="search"
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.target.value)}
            placeholder="Buscar por nombre, correo o rol"
            style={{ flex: '1 1 240px', padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
          />
          <select value={roleFilter} onChange={(event) => setRoleFilter(event.target.value)} style={{ padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}>
            <option value="all">Todos los roles</option>
            {roles.map((role) => (
              <option key={role.id} value={role.name}>
                {role.name}
              </option>
            ))}
          </select>
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as 'all' | 'active' | 'inactive')} style={{ padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}>
            <option value="all">Todos los estados</option>
            <option value="active">Activos</option>
            <option value="inactive">Inactivos</option>
          </select>
          <button type="button" onClick={() => { setSearchTerm(''); setRoleFilter('all'); setStatusFilter('all'); }} style={{ padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#fff' }}>
            Limpiar
          </button>
        </div>
      </div>

      <RoleGate allow={['Administrador']}>
        <div style={{ marginTop: '18px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
          <p style={{ margin: 0, color: '#64748b' }}>Solo los administradores pueden crear y modificar usuarios.</p>
          <button
            type="button"
            onClick={() => {
              setSelectedUser(null);
              setFormMode('create');
              setDetailUser(null);
              setPasswordUser(null);
            }}
            style={{
              padding: '11px 16px',
              borderRadius: '8px',
              border: 'none',
              background: '#2563eb',
              color: '#fff',
              fontWeight: 800,
            }}
          >
            Nuevo usuario
          </button>
        </div>
      </RoleGate>

      {formMode && (
        <div style={{ marginTop: '18px' }}>
          <UserForm
            mode={formMode}
            roles={roles}
            user={selectedUser}
            onSubmit={formMode === 'create' ? handleCreateUser : handleUpdateUser}
            onCancel={closePanels}
          />
        </div>
      )}

      <PasswordPanel user={passwordUser} onSubmit={handleResetPassword} onCancel={() => setPasswordUser(null)} />
      <UserDetailPanel user={detailUser} onClose={() => setDetailUser(null)} />

      <div style={{ marginTop: '18px' }}>
        {loading ? (
          <p>Cargando usuarios...</p>
        ) : (
          <UserTable
            users={filteredUsers}
            canEdit={canEdit}
            onDetail={setDetailUser}
            onEdit={(user) => {
              setSelectedUser(user);
              setFormMode('edit');
              setDetailUser(null);
              setPasswordUser(null);
            }}
            onPassword={(user) => {
              setPasswordUser(user);
              setFormMode(null);
              setSelectedUser(null);
              setDetailUser(null);
            }}
            onToggleStatus={handleToggleStatus}
          />
        )}
      </div>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return (
    <div style={{ background: '#fff', border: '1px solid #ddd', borderRadius: '12px', padding: '14px' }}>
      <p style={{ margin: 0, color: '#64748b', fontSize: '13px' }}>{label}</p>
      <strong style={{ fontSize: '24px' }}>{value}</strong>
    </div>
  );
}
