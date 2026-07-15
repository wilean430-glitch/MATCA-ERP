import { Session, User } from '@supabase/supabase-js';
import { createContext, PropsWithChildren, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { env } from '@/config/env';
import { AppRole } from '@/config/roles';
import { syncInitialOfflineData } from '@/lib/offline/initialDataSync';
import { getCachedAuthProfile, saveCachedAuthProfile } from '@/lib/offline/localAuthRepository';
import { supabase } from '@/lib/supabase/client';

type UserProfile = {
  id: string;
  user_id: string;
  full_name: string;
  display_name: string;
  email: string | null;
  avatar_path: string | null;
  phone: string | null;
  is_active: boolean;
};

type AuthState = {
  session: Session | null;
  user: User | null;
  profile: UserProfile | null;
  roles: AppRole[];
  primaryRole: AppRole | null;
  isLoading: boolean;
  authError: string | null;
  refreshProfile: () => Promise<void>;
};

const AuthContext = createContext<AuthState | null>(null);
const AUTH_TIMEOUT_MS = 10000;

type UserRoleRecord = {
  role_id: string;
};

type RoleRecord = {
  id: string;
  name: AppRole;
};

async function fetchRestWithTimeout<T>(path: string, accessToken: string, label: string): Promise<T> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), AUTH_TIMEOUT_MS);

  try {
    const response = await fetch(`${env.supabaseUrl}/rest/v1/${path}`, {
      signal: controller.signal,
      headers: {
        apikey: env.supabaseAnonKey,
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`${label} failed: ${response.status} ${errorText}`);
    }

    return (await response.json()) as T;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error(`${label} timed out after ${AUTH_TIMEOUT_MS}ms`);
    }

    throw error;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export function AuthProvider({ children }: PropsWithChildren) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [roles, setRoles] = useState<AppRole[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const profileLoadIdRef = useRef(0);

  const applyCachedProfile = useCallback(async (currentSession: Session) => {
    const cachedAuth = await getCachedAuthProfile<UserProfile>(currentSession.user.id);

    if (!cachedAuth) {
      setProfile(null);
      setRoles([]);
      setAuthError('Sin conexión: no hay un perfil autenticado disponible en este dispositivo.');
      return false;
    }

    if (cachedAuth.profile.is_active === false) {
      setProfile(null);
      setRoles([]);
      setAuthError('Tu cuenta está inactiva. Contacta al administrador.');
      void supabase.auth.signOut();
      return true;
    }

    setProfile(cachedAuth.profile);
    setRoles(cachedAuth.roles);
    setAuthError(null);
    return true;
  }, []);

  const loadProfile = useCallback(async (currentSession: Session | null) => {
    try {
      if (!currentSession?.user) {
        setProfile(null);
        setRoles([]);
        setAuthError(null);
        return;
      }

      if (!env.isSupabaseConfigured) {
        setProfile(null);
        setRoles([]);
        setAuthError('Configura VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY para continuar.');
        return;
      }

      if (!navigator.onLine) {
        await applyCachedProfile(currentSession);
        return;
      }

      const profileRows = await fetchRestWithTimeout<UserProfile[]>(
        `user_profiles?user_id=eq.${encodeURIComponent(currentSession.user.id)}&select=*&limit=1`,
        currentSession.access_token,
        'user_profiles query',
      );

      const profileData = profileRows[0] ?? null;

      if (!profileData) {
        setProfile(null);
        setRoles([]);
        setAuthError('No se encontró el perfil de usuario asociado a esta sesión.');
        return;
      }

      if (profileData.is_active === false) {
        setProfile(null);
        setRoles([]);
        setAuthError('Tu cuenta está inactiva. Contacta al administrador.');
        void supabase.auth.signOut();
        return;
      }

      const userRoleRows = await fetchRestWithTimeout<UserRoleRecord[]>(
        `user_roles?user_id=eq.${encodeURIComponent(currentSession.user.id)}&deleted_at=is.null&select=role_id`,
        currentSession.access_token,
        'user_roles query',
      );

      const roleIds = [...new Set((userRoleRows ?? []).map((row) => row.role_id).filter(Boolean))];

      if (roleIds.length === 0) {
        setRoles([]);
        void syncInitialOfflineData(currentSession.user.id).catch((error) => {
          console.error('[AuthProvider] initial offline data sync failed', error);
        });
      } else {
        const rolesFilter = roleIds.map((roleId) => `"${roleId}"`).join(',');
        const roleRows = await fetchRestWithTimeout<RoleRecord[]>(
          `roles?id=in.(${rolesFilter})&deleted_at=is.null&select=id,name`,
          currentSession.access_token,
          'roles query',
        );
        const loadedRoles = (roleRows ?? []).map((role) => role.name).filter(Boolean) as AppRole[];
        setRoles(loadedRoles);
        await saveCachedAuthProfile(currentSession.user.id, profileData, loadedRoles);
        void syncInitialOfflineData(currentSession.user.id).catch((error) => {
          console.error('[AuthProvider] initial offline data sync failed', error);
        });
      }

      setProfile(profileData);
      setAuthError(null);
      if (roleIds.length === 0) {
        await saveCachedAuthProfile(currentSession.user.id, profileData, []);
      }
    } catch (error) {
      console.error('[AuthProvider] loadProfile() unexpected error', error);
      if (currentSession?.user) {
        const restored = await applyCachedProfile(currentSession);
        if (restored) return;
      }

      setProfile(null);
      setRoles([]);
      setAuthError('No fue posible cargar tu sesión. Intenta de nuevo.');
    }
  }, [applyCachedProfile]);

  useEffect(() => {
    let mounted = true;
    const timeoutId = window.setTimeout(() => {
      if (!mounted) return;

      console.error('[AuthProvider] timeout: auth loading exceeded 10 seconds, forcing setLoading(false)');
      setIsLoading(false);
    }, 10000);

    if (!env.isSupabaseConfigured) {
      setSession(null);
      setAuthError('Configura VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY para continuar.');
      window.clearTimeout(timeoutId);
      setAuthReady(true);
      setIsLoading(false);
      return () => {
        mounted = false;
        window.clearTimeout(timeoutId);
      };
    }

    supabase.auth
      .getSession()
      .then(async ({ data }) => {
        if (!mounted) return;

        setSession(data.session);
        setAuthError(null);
      })
      .catch((error) => {
        console.error('[AuthProvider] getSession() ERROR', error);
        setSession(null);
        setAuthError('No fue posible validar la sesión. Intenta de nuevo.');
      })
      .finally(() => {
        if (!mounted) return;

        window.clearTimeout(timeoutId);
        setAuthReady(true);
      });

    const { data: listener } = supabase.auth.onAuthStateChange(
      (_event, nextSession) => {
        window.setTimeout(() => {
          if (!mounted) return;
          setSession(nextSession);
          setAuthReady(true);
        }, 0);
      },
    );

    return () => {
      mounted = false;
      window.clearTimeout(timeoutId);
      listener.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!authReady) return;

    let active = true;
    const loadId = profileLoadIdRef.current + 1;
    profileLoadIdRef.current = loadId;

    setIsLoading(true);

    const timeoutId = window.setTimeout(() => {
      if (!active || profileLoadIdRef.current !== loadId) return;

      console.error('[AuthProvider] timeout: profile loading exceeded 10 seconds, forcing setLoading(false)');
      setIsLoading(false);
    }, AUTH_TIMEOUT_MS);

    loadProfile(session)
      .catch((error) => {
        console.error('[AuthProvider] profile load effect error', error);
      })
      .finally(() => {
        if (!active || profileLoadIdRef.current !== loadId) return;

        window.clearTimeout(timeoutId);
        setIsLoading(false);
      });

    return () => {
      active = false;
      window.clearTimeout(timeoutId);
    };
  }, [authReady, loadProfile, session]);

  useEffect(() => {
    if (!authReady || !session) return undefined;

    const refreshWhenOnline = () => {
      void loadProfile(session);
    };

    window.addEventListener('online', refreshWhenOnline);

    return () => {
      window.removeEventListener('online', refreshWhenOnline);
    };
  }, [authReady, loadProfile, session]);

  const value = useMemo<AuthState>(
    () => ({
      session,
      user: session?.user ?? null,
      profile,
      roles,
      primaryRole: roles[0] ?? null,
      isLoading,
      authError,
      refreshProfile: () => loadProfile(session),
    }),
    [authError, isLoading, profile, roles, session],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);

  if (!context) {
    console.error('[AuthProvider] useAuth called outside AuthProvider');
    return {
      session: null,
      user: null,
      profile: null,
      roles: [],
      primaryRole: null,
      isLoading: false,
      authError: null,
      refreshProfile: async () => undefined,
    };
  }

  return context;
}
