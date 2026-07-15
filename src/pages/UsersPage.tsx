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

  const canEdit = primaryRole === 'Administrador';
  const canRead = primaryRole === 'Administrador' || primaryRole === 'Supervisor';

  const activeUsers = useMemo(() => users.filter((user) => user.is_active).length, [users]);

  async function loadPageData() {
    setLoading(true);
    try {
      const [loadedUsers, loadedRoles] = await Promise.all([getManagedUsers(), getRoles()]);
      setUsers(loadedUsers);
      setRoles(loadedRoles);
    } catch (error) {
      alert(error instanceof Error ? error.message : 'No fue posible cargar usuarios');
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

  async function handleCreateUser(values: UserFormValues, avatarFile: File | null) {
    try {
      const created = await createAuthUser(values);

      if (avatarFile) {
        const avatarPath = await uploadUserAvatar(created.user_id, avatarFile);
        await setUserAvatarPath(created.user_id, avatarPath);
      }

      closePanels();
      await loadPageData();
      alert('Usuario creado correctamente');
    } catch (error) {
      alert(error instanceof Error ? error.message : 'No fue posible crear usuario');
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
      alert('Usuario actualizado correctamente');
    } catch (error) {
      alert(error instanceof Error ? error.message : 'No fue posible actualizar usuario');
    }
  }

  async function handleResetPassword(password: string) {
    if (!passwordUser) return;

    try {
      await resetUserPassword(passwordUser.user_id, password);
      setPasswordUser(null);
      alert('Contraseña actualizada correctamente');
    } catch (error) {
      alert(error instanceof Error ? error.message : 'No fue posible cambiar contraseña');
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

      <RoleGate allow={['Administrador']}>
        <div style={{ marginTop: '18px' }}>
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
            Crear usuario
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
            users={users}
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
