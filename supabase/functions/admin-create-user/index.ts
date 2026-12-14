import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { requireAdmin } from '../_shared/adminAuth.ts';

type ServiceClient = Awaited<ReturnType<typeof requireAdmin>>['supabase'];

type UserCreation = {
  supabase: ServiceClient;
  userId: string;
  operatorId: string | null;
};

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') return error.message;
  return 'Unexpected error';
}

async function compensateUserCreation({ supabase, userId, operatorId }: UserCreation) {
  const failures: string[] = [];
  async function attempt(label: string, remove: () => PromiseLike<{ error: unknown }>) {
    try {
      const { error } = await remove();
      if (error) failures.push(label + ': ' + errorMessage(error));
    } catch (error) {
      failures.push(label + ': ' + errorMessage(error));
    }
  }
  // Only IDs created by this request; keep unrelated users and operators intact.
  await attempt('memberships', () => supabase.from('user_operator_memberships').delete().eq('user_id', userId));
  await attempt('roles', () => supabase.from('user_roles').delete().eq('user_id', userId));
  await attempt('profile', () => supabase.from('user_profiles').delete().eq('user_id', userId));
  if (operatorId) await attempt('operator', () => supabase.from('operators').delete().eq('id', operatorId));
  await attempt('auth', () => supabase.auth.admin.deleteUser(userId));
  return failures;
}

type CreateUserPayload = {
  email?: string;
  password?: string;
  full_name?: string;
  display_name?: string;
  role_id?: string;
  avatar_path?: string | null;
  partner_operator?: {
    code?: string;
    name?: string;
    responsible?: string | null;
    phone?: string | null;
    active?: boolean;
  } | null;
};

type RoleRow = {
  name?: string;
};

function normalizeOperatorCode(value: string) {
  return value
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase()
    .slice(0, 48);
}

async function resolveUniqueOperatorCode(supabase: ServiceClient, requestedCode: string, fallbackName: string) {
  const baseCode = normalizeOperatorCode(requestedCode || fallbackName || 'SOCIO') || 'SOCIO';

  for (let index = 0; index < 100; index += 1) {
    const candidate = index === 0 ? baseCode : `${baseCode}_${String(index + 1).padStart(2, '0')}`;
    const { data, error } = await supabase.from('operators').select('id').eq('code', candidate).limit(1).maybeSingle();
    if (error) throw error;
    if (!data) return candidate;
  }

  throw new Error('No fue posible generar un codigo unico para el operador Socio.');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  let creation: UserCreation | null = null;
  try {
    const { supabase } = await requireAdmin(req);
    const payload = (await req.json()) as CreateUserPayload;
    const email = payload.email?.trim().toLowerCase();
    const password = payload.password ?? '';
    const fullName = payload.full_name?.trim();
    const displayName = payload.display_name?.trim() || fullName;
    const partnerOperator = payload.partner_operator ?? null;

    if (!email || !password || !fullName || !payload.role_id) {
      return jsonResponse({ error: 'email, password, full_name and role_id are required' }, 400);
    }

    const { data: roleData, error: roleLookupError } = await supabase
      .from('roles')
      .select('name')
      .eq('id', payload.role_id)
      .is('deleted_at', null)
      .maybeSingle();

    if (roleLookupError) {
      throw roleLookupError;
    }

    const roleName = (roleData as RoleRow | null)?.name ?? null;
    const isPartnerRole = roleName === 'Socio';

    if (isPartnerRole && !partnerOperator?.name?.trim()) {
      return jsonResponse({ error: 'partner_operator.name is required for Socio users' }, 400);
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
    creation = { supabase, userId, operatorId: null };
    let createdOperatorId: string | null = null;

    const { error: profileError } = await supabase.from('user_profiles').insert({
      user_id: userId,
      full_name: fullName,
      display_name: displayName,
      email,
      avatar_path: payload.avatar_path ?? null,
      is_active: true,
    });

    if (profileError) throw profileError;

    const { error: roleError } = await supabase.from('user_roles').insert({
      user_id: userId,
      role_id: payload.role_id,
    });

    if (roleError) throw roleError;

    if (isPartnerRole && partnerOperator) {
      const operatorCode = await resolveUniqueOperatorCode(supabase, partnerOperator.code ?? '', partnerOperator.name ?? fullName);
      // Allocate the ID before insertion so a lost response can still be compensated.
      const operatorId = crypto.randomUUID();
      creation.operatorId = operatorId;
      const { data: operatorData, error: operatorError } = await supabase
        .from('operators')
        .insert({
          id: operatorId,
          code: operatorCode,
          name: partnerOperator.name?.trim(),
          type: 'PARTNER',
          responsible: partnerOperator.responsible?.trim() || fullName,
          phone: partnerOperator.phone?.trim() || null,
          active: partnerOperator.active ?? true,
        })
        .select('id, code, name')
        .single();

      if (operatorError) throw operatorError;
      if (operatorData?.id !== operatorId) throw new Error('Could not confirm partner operator');

      createdOperatorId = String(operatorData.id);

      const { error: clearPrimaryError } = await supabase
        .from('user_operator_memberships')
        .update({ is_primary: false })
        .eq('user_id', userId)
        .eq('is_primary', true);

      if (clearPrimaryError) throw clearPrimaryError;

      const { error: membershipError } = await supabase.from('user_operator_memberships').insert({
        user_id: userId,
        operator_id: createdOperatorId,
        role_label: 'Socio',
        is_primary: true,
        active: true,
      });

      if (membershipError) throw membershipError;
    }

    return jsonResponse({
      user_id: userId,
      email,
      full_name: fullName,
      display_name: displayName,
      operator_id: createdOperatorId,
    });
  } catch (error) {
    const rollbackErrors = creation ? await compensateUserCreation(creation) : [];
    const message = errorMessage(error);
    return jsonResponse({
      error: rollbackErrors.length ? message + '. No se pudo completar la limpieza: ' + rollbackErrors.join('; ') : message,
      ...(rollbackErrors.length ? { rollback_errors: rollbackErrors } : {}),
    }, 400);
  }
});
