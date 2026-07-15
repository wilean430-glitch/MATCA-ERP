const requiredEnv = {
  supabaseUrl: import.meta.env.VITE_SUPABASE_URL as string | undefined,
  supabaseAnonKey: import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined,
};

export const env = {
  supabaseUrl: requiredEnv.supabaseUrl ?? '',
  supabaseAnonKey: requiredEnv.supabaseAnonKey ?? '',
  isSupabaseConfigured: Boolean(requiredEnv.supabaseUrl && requiredEnv.supabaseAnonKey),
};
