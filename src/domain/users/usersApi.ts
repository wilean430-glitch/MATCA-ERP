import { AppRole } from '@/config/roles';
import { supabase } from '@/lib/supabase/client';
import { AssignedRoute, ManagedUser, RoleOption, UserFormValues } from '@/domain/users/types';

type UserRoleRow = {
  id: string;
  user_id: string;
  role_id: string;
  roles: { name?: AppRole } | { name?: AppRole }[] | null;
};

type AssignmentRow = {
  user_id: string;
  assigned_date: string;
  routes: { id: string; code: string; name: string } | { id: string; code: string; name: string }[] | null;
};

const allowedRoleNames = ['Administrador', 'Supervisor', 'Vendedor', 'Produccion', 'Prospectador', 'Prospector', 'Socio'];

export async function getRoles() {
  const { data, error } = await supabase
    .from('roles')
    .select('id, name, description')
    .in('name', allowedRoleNames)
    .is('deleted_at', null)
    .order('name');

  if (error) throw error;

  return (data ?? []) as RoleOption[];
}

export async function getManagedUsers() {
  const [{ data: profiles, error: profilesError }, { data: userRoles, error: userRolesError }, { data: assignments, error: assignmentsError }] =
    await Promise.all([
      supabase
        .from('user_profiles')
        .select('id,user_id,full_name,display_name,email,avatar_path,phone,is_active,created_at')
        .is('deleted_at', null)
        .order('full_name'),
      supabase.from('user_roles').select('id,user_id,role_id,roles(name)').is('deleted_at', null),
      supabase
        .from('route_assignments')
        .select('user_id,assigned_date,routes(id,code,name)')
        .eq('is_active', true),
    ]);

  if (profilesError) throw profilesError;
  if (userRolesError) throw userRolesError;
  if (assignmentsError) throw assignmentsError;

  const roleRows = (userRoles ?? []) as unknown as UserRoleRow[];
  const assignmentRows = (assignments ?? []) as unknown as AssignmentRow[];

  return (profiles ?? []).map((profile) => {
    const roleRow = roleRows.find((row) => row.user_id === profile.user_id) ?? null;
    const roleRelation = roleRow?.roles;
    const role = Array.isArray(roleRelation) ? roleRelation[0] : roleRelation;
    const userAssignments = assignmentRows.filter((assignment) => assignment.user_id === profile.user_id);

    return {
      ...profile,
      role_id: roleRow?.role_id ?? null,
      role_name: role?.name ?? null,
      assigned_routes: userAssignments
        .map((assignment) => {
          const route = Array.isArray(assignment.routes) ? assignment.routes[0] : assignment.routes;
          if (!route) return null;

          return {
            route_id: route.id,
            route_code: route.code,
            route_name: route.name,
            assigned_date: assignment.assigned_date,
          } satisfies AssignedRoute;
        })
        .filter(Boolean) as AssignedRoute[],
    } satisfies ManagedUser;
  });
}

export async function createAuthUser(values: UserFormValues) {
  const { data, error } = await supabase.functions.invoke('admin-create-user', {
    body: {
      email: values.email,
      password: values.password,
      full_name: values.full_name,
      display_name: values.display_name || values.full_name,
      role_id: values.role_id,
      partner_operator: values.partner_operator,
    },
  });

  if (error) throw error;
  if (data?.error) throw new Error(data.error);

  return data as { user_id: string };
}

export async function updateUserProfile(user: ManagedUser, values: Omit<UserFormValues, 'email' | 'password' | 'partner_operator'> & { avatar_path?: string | null }) {
  const displayName = values.display_name.trim() || values.full_name.trim();

  const { error: profileError } = await supabase
    .from('user_profiles')
    .update({
      full_name: values.full_name.trim(),
      display_name: displayName,
      avatar_path: values.avatar_path ?? user.avatar_path,
      is_active: values.is_active,
    })
    .eq('user_id', user.user_id);

  if (profileError) throw profileError;

  if (values.role_id && values.role_id !== user.role_id) {
    await setSingleUserRole(user.user_id, values.role_id);
  }
}

export async function setUserAvatarPath(userId: string, avatarPath: string) {
  const { error } = await supabase.from('user_profiles').update({ avatar_path: avatarPath }).eq('user_id', userId);

  if (error) throw error;
}

export async function setSingleUserRole(userId: string, roleId: string) {
  const { error: deleteError } = await supabase.from('user_roles').delete().eq('user_id', userId);

  if (deleteError) throw deleteError;

  const { error: insertError } = await supabase.from('user_roles').insert({
    user_id: userId,
    role_id: roleId,
  });

  if (insertError) throw insertError;
}

export async function resetUserPassword(userId: string, password: string) {
  const { data, error } = await supabase.functions.invoke('admin-reset-password', {
    body: {
      user_id: userId,
      password,
    },
  });

  if (error) throw error;
  if (data?.error) throw new Error(data.error);
}
