import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AlertCircle, CheckCircle2, ListFilter, Plus, RefreshCw, Search, ShieldCheck, Users, X } from 'lucide-react';
import '@/features/admin/users/users.css';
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
      const hayTexto = !term || [user.full_name, user.display_name, user.email ?? '', user.role_name ?? ''].join(' ').toLowerCase().includes(term);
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
    <div className="page users-workspace">
      <header className="users-heading">
        <div><p className="users-eyebrow"><ShieldCheck size={14}/>Administracion / Equipo</p>
          <h1>Usuarios <span>{loading?'—':users.length}</span></h1>
          <p className="users-subtitle">Personas, roles y acceso a MATCA.</p></div>
        <div className="users-header-actions">
          <button type="button" className="users-icon" aria-label="Actualizar usuarios" title="Actualizar usuarios" disabled={loading} onClick={()=>void loadPageData()}><RefreshCw size={18} className={loading?'users-spin':''}/></button>
          <RoleGate allow={['Administrador']}><button type="button" className="users-primary" onClick={()=>{closePanels();setDetailUser(null);setFormMode('create');}}><Plus size={18}/>Nuevo usuario</button></RoleGate>
        </div>
      </header>
      {!formMode&&!passwordUser&&!detailUser&&<UserFeedback feedback={feedback} onClose={clearFeedback}/>}
      <div className="users-status-tabs" role="group" aria-label="Estado de usuarios">
        {([{value:'all',label:'Todos',count:users.length},{value:'active',label:'Activos',count:activeUsers},{value:'inactive',label:'Inactivos',count:users.length-activeUsers}] as const).map(tab=>
          <button key={tab.value} type="button" aria-pressed={statusFilter===tab.value} onClick={()=>setStatusFilter(tab.value)}>{tab.label}<span>{loading?'—':tab.count}</span></button>)}
      </div>
      <div className="users-toolbar">
        <label className="users-search"><Search size={18}/><input type="search" aria-label="Buscar usuarios" value={searchTerm} onChange={event=>setSearchTerm(event.target.value)} placeholder="Buscar nombre, correo o rol..."/>
          {searchTerm&&<button type="button" className="users-icon" aria-label="Borrar busqueda" onClick={()=>setSearchTerm('')}><X size={15}/></button>}</label>
        <label className="users-role-filter"><ListFilter size={17}/><select aria-label="Filtrar por rol" value={roleFilter} onChange={event=>setRoleFilter(event.target.value)}><option value="all">Todos los roles</option>{roles.map(role=><option key={role.id} value={role.name}>{role.name}</option>)}</select></label>
        {(searchTerm||roleFilter!=='all'||statusFilter!=='all')&&<button type="button" className="users-text-button" onClick={()=>{setSearchTerm('');setRoleFilter('all');setStatusFilter('all');}}>Restablecer</button>}
      </div>
      {formMode&&<UserDialog title={formMode==='create'?'Nuevo usuario':'Editar usuario'} onClose={closePanels}>
        <UserFeedback feedback={feedback} onClose={clearFeedback}/>
        <UserForm mode={formMode} roles={roles} user={selectedUser} onSubmit={formMode==='create'?handleCreateUser:handleUpdateUser} onCancel={closePanels}/>
      </UserDialog>}
      {passwordUser&&<UserDialog title="Cambiar contraseña" onClose={()=>setPasswordUser(null)}><UserFeedback feedback={feedback} onClose={clearFeedback}/><PasswordPanel key={passwordUser.user_id} user={passwordUser} onSubmit={handleResetPassword} onCancel={()=>setPasswordUser(null)}/></UserDialog>}
      {detailUser&&<UserDialog title="Perfil del usuario" onClose={()=>setDetailUser(null)}><UserDetailPanel user={detailUser} onClose={()=>setDetailUser(null)}/></UserDialog>}
      <section className="users-directory" aria-label="Directorio de usuarios" aria-busy={loading}>
        {loading?<div className="users-empty" role="status"><RefreshCw size={24} className="users-spin"/><h2>Cargando usuarios</h2></div>
        :!filteredUsers.length?<div className="users-empty"><Users size={28}/><h2>{users.length?'Sin coincidencias':'Sin usuarios disponibles'}</h2><p>{users.length?'Prueba con otro nombre o ajusta los filtros.':'No hay usuarios para esta consulta.'}</p>{users.length>0&&<button type="button" className="users-secondary" onClick={()=>{setSearchTerm('');setRoleFilter('all');setStatusFilter('all');}}>Restablecer filtros</button>}</div>
        :<UserTable users={filteredUsers} canEdit={canEdit}
          onDetail={user=>{closePanels();setDetailUser(user);}}
          onEdit={user=>{setSelectedUser(user);setFormMode('edit');setDetailUser(null);setPasswordUser(null);}}
          onPassword={user=>{closePanels();setDetailUser(null);setPasswordUser(user);}}
          onToggleStatus={handleToggleStatus}/>}
      </section>
      <footer className="users-footer"><span>{loading?'Consultando directorio...':`${filteredUsers.length} de ${users.length} usuarios`}</span><span><ShieldCheck size={14}/>{canEdit?'Administracion de accesos':'Acceso de solo lectura'}</span></footer>
    </div>
  );
}

function UserDialog({title,onClose,children}:{title:string;onClose:()=>void;children:ReactNode}) {
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const dialog=ref.current;if(dialog&&!dialog.open)dialog.showModal();return()=>{if(dialog?.open)dialog.close();};},[]);
  return <dialog ref={ref} className="users-dialog" aria-labelledby="users-dialog-title" onCancel={event=>{event.preventDefault();onClose();}}>
    <header className="users-dialog-heading"><h2 id="users-dialog-title">{title}</h2><button type="button" className="users-icon" onClick={onClose} aria-label="Cerrar ventana" title="Cerrar ventana"><X size={20}/></button></header>
    <div className="users-dialog-body">{children}</div>
  </dialog>;
}

function UserFeedback({feedback,onClose}:{feedback:FeedbackState|null;onClose:()=>void}) {
  return feedback?<div role={feedback.type==='error'?'alert':'status'} className={`users-feedback ${feedback.type}`}>
    {feedback.type==='error'?<AlertCircle size={18}/>:<CheckCircle2 size={18}/>}<span>{feedback.message}</span>
    <button type="button" className="users-icon" aria-label="Cerrar aviso" title="Cerrar aviso" onClick={onClose}><X size={16}/></button>
  </div>:null;
}
