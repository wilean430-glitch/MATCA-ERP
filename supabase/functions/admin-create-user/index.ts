import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { requireAdmin } from '../_shared/adminAuth.ts';

type CreateUserPayload = {
  email?: string;
  password?: string;
  full_name?: string;
  display_name?: string;
  role_id?: string;
  avatar_path?: string | null;
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  try {
    const { supabase } = await requireAdmin(req);
    const payload = (await req.json()) as CreateUserPayload;
    const email = payload.email?.trim().toLowerCase();
    const password = payload.password ?? '';
    const fullName = payload.full_name?.trim();
    const displayName = payload.display_name?.trim() || fullName;

    if (!email || !password || !fullName || !payload.role_id) {
      return jsonResponse({ error: 'email, password, full_name and role_id are required' }, 400);
    }

    const { data: authData, error: createError } = await supabase.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        full_name: fullName,
        display_name: displayName,
      },
    });

    if (createError || !authData.user) {
      return jsonResponse({ error: createError?.message ?? 'Could not create auth user' }, 400);
    }

    const userId = authData.user.id;
    const { error: profileError } = await supabase.from('user_profiles').insert({
      user_id: userId,
      full_name: fullName,
      display_name: displayName,
      email,
      avatar_path: payload.avatar_path ?? null,
      is_active: true,
    });

    if (profileError) {
      await supabase.auth.admin.deleteUser(userId);
      return jsonResponse({ error: profileError.message }, 400);
    }

    const { error: roleError } = await supabase.from('user_roles').insert({
      user_id: userId,
      role_id: payload.role_id,
    });

    if (roleError) {
      await supabase.auth.admin.deleteUser(userId);
      return jsonResponse({ error: roleError.message }, 400);
    }

    return jsonResponse({
      user_id: userId,
      email,
      full_name: fullName,
      display_name: displayName,
    });
  } catch (error) {
    return jsonResponse({ error: error instanceof Error ? error.message : 'Unexpected error' }, 400);
  }
});
