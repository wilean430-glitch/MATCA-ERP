import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

type RoleRow = {
  roles: { name?: string } | { name?: string }[] | null;
};

export function createServiceClient() {
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  }

  return createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

export async function requireAdmin(req: Request) {
  const authHeader = req.headers.get('Authorization');
  const token = authHeader?.replace('Bearer ', '');

  if (!token) {
    throw new Error('Missing authorization token');
  }

  const supabase = createServiceClient();
  const { data: authData, error: authError } = await supabase.auth.getUser(token);

  if (authError || !authData.user) {
    throw new Error('Invalid session');
  }

  const { data: roleRows, error: roleError } = await supabase
    .from('user_roles')
    .select('roles(name)')
    .eq('user_id', authData.user.id)
    .is('deleted_at', null);

  if (roleError) {
    throw roleError;
  }

  const roleNames = ((roleRows ?? []) as RoleRow[])
    .map((row) => (Array.isArray(row.roles) ? row.roles[0]?.name : row.roles?.name))
    .filter(Boolean);

  if (!roleNames.includes('Administrador')) {
    throw new Error('Admin role required');
  }

  return {
    supabase,
    user: authData.user,
  };
}
