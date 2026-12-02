import { useEffect, useRef, useState } from 'react';
import { Eye, KeyRound, MoreHorizontal, Pencil, UserCheck, UserMinus } from 'lucide-react';
import type { ManagedUser } from '@/domain/users/types';
import { UserAvatar } from './UserAvatar';

type UserTableProps = {
  users: ManagedUser[]; canEdit: boolean;
  onEdit: (user: ManagedUser) => void; onDetail: (user: ManagedUser) => void;
  onPassword: (user: ManagedUser) => void; onToggleStatus: (user: ManagedUser) => void;
};
const roleTone=(role:string|null)=>role==='Administrador'?'teal':role==='Produccion'?'amber':role==='Supervisor'?'indigo':role==='Socio'?'rose':'blue';
export function UserTable(props:UserTableProps) {
  return <div className="users-table-scroll"><table className="users-table"><thead><tr>
    <th scope="col">Usuario</th><th scope="col">Correo electronico</th><th scope="col">Rol</th><th scope="col">Estado</th><th scope="col">Fecha de alta</th><th scope="col"><span className="users-sr-only">Acciones</span></th>
  </tr></thead><tbody>{props.users.map(user=><tr key={user.user_id}>
    <td><div className="users-person"><UserAvatar name={user.display_name||user.full_name} avatarPath={user.avatar_path} size={38}/><div><strong>{user.display_name||user.full_name}</strong><small>{user.full_name}</small><span className={`users-mobile-state users-state ${user.is_active?'active':'inactive'}`}><span/>{user.is_active?'Activo':'Inactivo'}</span></div></div></td>
    <td className="users-email">{user.email??<span className="users-muted">Sin correo</span>}</td>
    <td><span className={`users-role ${roleTone(user.role_name)}`}>{user.role_name??'Sin rol'}</span></td>
    <td><span className={`users-state ${user.is_active?'active':'inactive'}`}><span/>{user.is_active?'Activo':'Inactivo'}</span></td>
    <td className="users-date">{new Date(user.created_at).toLocaleDateString('es-MX',{day:'2-digit',month:'short',year:'numeric',timeZone:'America/Mexico_City'})}</td>
    <td><div className="users-row-actions"><button type="button" className="users-icon users-tip" aria-label={`Ver ${user.display_name||user.full_name}`} data-tooltip="Ver perfil" title="Ver perfil" onClick={()=>props.onDetail(user)}><Eye size={17}/></button>
      {props.canEdit&&<><button type="button" className="users-icon users-tip" aria-label={`Editar ${user.display_name||user.full_name}`} data-tooltip="Editar usuario" title="Editar usuario" onClick={()=>props.onEdit(user)}><Pencil size={16}/></button><UserActions user={user} onPassword={props.onPassword} onToggleStatus={props.onToggleStatus}/></>}
    </div></td>
  </tr>)}</tbody></table></div>;
}
function UserActions({user,onPassword,onToggleStatus}:Pick<UserTableProps,'onPassword'|'onToggleStatus'>&{user:ManagedUser}) {
  const ref=useRef<HTMLDetailsElement>(null);
  const [position,setPosition]=useState({top:0,left:0});
  const reposition=()=>{if(ref.current?.open){const rect=ref.current.getBoundingClientRect();const next={left:Math.max(8,Math.min(innerWidth-226,rect.right-218)),top:innerHeight-rect.bottom<110?Math.max(8,rect.top-100):rect.bottom+6};setPosition(current=>current.left===next.left&&current.top===next.top?current:next);}};
  useEffect(()=>{
    const outside=(event:PointerEvent)=>{if(ref.current&&!ref.current.contains(event.target as Node))ref.current.open=false;};
    const escape=(event:KeyboardEvent)=>{if(event.key==='Escape'&&ref.current?.open){event.preventDefault();event.stopPropagation();ref.current.open=false;ref.current.querySelector('summary')?.focus();}};
    document.addEventListener('pointerdown',outside);ref.current?.addEventListener('keydown',escape);window.addEventListener('resize',reposition);window.addEventListener('scroll',reposition,true);
    const details=ref.current;return()=>{document.removeEventListener('pointerdown',outside);details?.removeEventListener('keydown',escape);window.removeEventListener('resize',reposition);window.removeEventListener('scroll',reposition,true);};
  },[]);
  const select=(action:(user:ManagedUser)=>void)=>{if(ref.current)ref.current.open=false;action(user);};
  return <details className="users-actions-menu" ref={ref} onToggle={reposition}><summary className="users-icon" aria-label={`Mas acciones de ${user.display_name||user.full_name}`} title="Mas acciones"><MoreHorizontal size={19}/></summary><div className="users-menu-options" style={position}>
    <button type="button" onClick={()=>select(onPassword)}><KeyRound size={16}/>Cambiar contraseña</button>
    <button type="button" className={user.is_active?'danger':'activate'} onClick={()=>select(onToggleStatus)}>{user.is_active?<UserMinus size={16}/>:<UserCheck size={16}/>} {user.is_active?'Desactivar usuario':'Activar usuario'}</button>
  </div></details>;
}
