import { supabase } from '@/lib/supabase/client';

export async function signInWithPassword(email: string, password: string) {
  if (!email.trim() || !password.trim()) {
    return { data: null, error: { message: 'Ingresa correo y contraseña.' } as Error };
  }

  try {
    return await supabase.auth.signInWithPassword({ email, password });
  } catch (error) {
    return { data: null, error: error instanceof Error ? error : new Error('No fue posible iniciar sesión.') };
  }
}

export async function signOut() {
  try {
    return await supabase.auth.signOut();
  } catch (error) {
    return { error: error instanceof Error ? error : new Error('No fue posible cerrar sesión.') };
  }
}
