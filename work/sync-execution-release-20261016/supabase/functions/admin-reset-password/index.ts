import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { requireAdmin } from '../_shared/adminAuth.ts';

type ResetPasswordPayload = {
  user_id?: string;
  password?: string;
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
    const payload = (await req.json()) as ResetPasswordPayload;

    if (!payload.user_id || !payload.password) {
      return jsonResponse({ error: 'user_id and password are required' }, 400);
    }

    const { error } = await supabase.auth.admin.updateUserById(payload.user_id, {
      password: payload.password,
    });

    if (error) {
      return jsonResponse({ error: error.message }, 400);
    }

    return jsonResponse({ ok: true });
  } catch (error) {
    return jsonResponse({ error: error instanceof Error ? error.message : 'Unexpected error' }, 400);
  }
});
