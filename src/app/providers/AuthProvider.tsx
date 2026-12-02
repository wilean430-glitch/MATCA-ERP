import { Session, User } from '@supabase/supabase-js';
import { createContext, PropsWithChildren, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { env } from '@/config/env';
import { AppRole } from '@/config/roles';
import type { AuthenticatedOperatorContext, Operator, UserOperatorMembership } from '@/domain/operators/types';
import { getCachedAuthProfile, saveCachedAuthProfile } from '@/lib/offline/localAuthRepository';
import { supabase } from '@/lib/supabase/client';
import { getSyncIdentity, setSyncIdentity } from '@/lib/offline/syncIdentity';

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
  operatorContext: AuthenticatedOperatorContext;
  currentMembership: UserOperatorMembership | null;
  currentOperator: Operator | null;
  isLoading: boolean;
  authError: string | null;
  refreshProfile: () => Promise<void>;
};

const AuthContext = createContext<AuthState | null>(null);
const AUTH_TIMEOUT_MS = 10000;
const PROFILE_REFRESH_INTERVAL_MS = 60000;
// Stable references keep same-account refreshes from restarting page effects.
const preserveEqual = <T,>(previous: T, next: T): T =>
  JSON.stringify(previous) === JSON.stringify(next) ? previous : next;

type UserRoleRecord = {
  role_id: string;
};

type RoleRecord = {
  id: string;
  name: AppRole;
};

type MembershipRecord = UserOperatorMembership;

const emptyOperatorContext: AuthenticatedOperatorContext = {
  memberships: [],
  currentMembership: null,
  currentOperator: null,
  status: 'not_required',
  message: null,
};

function resolveOperatorContext(roles: AppRole[], memberships: UserOperatorMembership[]): AuthenticatedOperatorContext {
  const isPartnerUser = roles.includes('Socio');
  const activeMemberships = memberships.filter((membership) => membership.active === true);
  const selectedMembership =
    activeMemberships.find((membership) => membership.is_primary === true) ??
    activeMemberships[0] ??
    memberships.find((membership) => membership.is_primary === true) ??
    memberships[0] ??
    null;
  const operator = selectedMembership?.operators ?? null;

  if (!isPartnerUser) {
    return {
      memberships,
      currentMembership: selectedMembership,
      currentOperator: operator,
      status: 'not_required',
      message: null,
    };
  }

  if (!selectedMembership) {
    return {
      memberships,
      currentMembership: null,
      currentOperator: null,
      status: 'missing_membership',
      message: 'Tu cuenta no tiene un operador comercial asignado. Contacta al administrador.',
    };
  }

  if (selectedMembership.active !== true) {
    return {
      memberships,
      currentMembership: selectedMembership,
      currentOperator: operator,
      status: 'inactive_membership',
      message: 'Tu asociacion comercial esta inactiva. Contacta al administrador.',
    };
  }

  if (!operator || operator.active !== true) {
    return {
      memberships,
      currentMembership: selectedMembership,
      currentOperator: operator,
      status: 'inactive_operator',
      message: 'El operador comercial asignado esta inactivo. Contacta al administrador.',
    };
  }

  return {
    memberships,
    currentMembership: selectedMembership,
    currentOperator: operator,
    status: 'ready',
    message: null,
  };
}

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

async function fetchOperatorMemberships(userId: string, accessToken: string) {
  return fetchRestWithTimeout<MembershipRecord[]>(
    `user_operator_memberships?user_id=eq.${encodeURIComponent(userId)}&select=*,operators(*)&order=is_primary.desc,created_at.asc`,
    accessToken,
    'user_operator_memberships query',
  );
}

export function AuthProvider({ children }: PropsWithChildren) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [roles, setRoles] = useState<AppRole[]>([]);
  const [operatorContext, setOperatorContext] = useState<AuthenticatedOperatorContext>(emptyOperatorContext);
  const [isLoading, setIsLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const profileLoadIdRef = useRef(0);
  const resolvedUserRef = useRef<string|null>(null);
  const profileRequestRef = useRef(0);
  const profileStartedAtRef = useRef(0);
  const profilePendingRef = useRef<{key:string;promise:Promise<void>}|null>(null);
  const applyProfile = useCallback((next:UserProfile|null)=>setProfile(previous=>preserveEqual(previous,next)),[]);
  const applyRoles = useCallback((next:AppRole[])=>setRoles(previous=>preserveEqual(previous,next)),[]);
  const applyOperatorContext = useCallback((next:AuthenticatedOperatorContext)=>setOperatorContext(previous=>preserveEqual(previous,next)),[]);
  const acceptSession = useCallback((next:Session|null)=>setSession(previous=>{
    if(!next || !previous || previous.user.id!==next.user.id)return next;
    return preserveEqual(previous,{...next,user:preserveEqual(previous.user,next.user)});
  }),[]);

  const applyCachedProfile = useCallback(async (currentSession: Session, isCurrent:()=>boolean) => {
    const cachedAuth = await getCachedAuthProfile<UserProfile>(currentSession.user.id);
    if (!isCurrent()) return false;

    if (!cachedAuth) {
      applyProfile(null);
      applyRoles([]);
      applyOperatorContext(emptyOperatorContext);
      setAuthError('Sin conexión: no hay un perfil autenticado disponible en este dispositivo.');
      return false;
    }

    if (cachedAuth.profile.is_active === false) {
      applyProfile(null);
      applyRoles([]);
      applyOperatorContext(emptyOperatorContext);
      setAuthError('Tu cuenta está inactiva. Contacta al administrador.');
      void supabase.auth.signOut();
      return true;
    }

    applyProfile(cachedAuth.profile);
    applyRoles(cachedAuth.roles);
    applyOperatorContext(cachedAuth.operatorContext ?? resolveOperatorContext(cachedAuth.roles, []));
    setAuthError(null);
    return true;
  }, []);

  const fetchProfile = useCallback(async (currentSession: Session | null, isCurrent:()=>boolean) => {
    try {
      if (!isCurrent()) return;
      if (!currentSession?.user) {
        applyProfile(null);
        applyRoles([]);
        applyOperatorContext(emptyOperatorContext);
        setAuthError(null);
        return;
      }

      if (!env.isSupabaseConfigured) {
        applyProfile(null);
        applyRoles([]);
        applyOperatorContext(emptyOperatorContext);
        setAuthError('Configura VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY para continuar.');
        return;
      }

      if (!navigator.onLine) {
        await applyCachedProfile(currentSession,isCurrent);
        return;
      }

      const profileRows = await fetchRestWithTimeout<UserProfile[]>(
        `user_profiles?user_id=eq.${encodeURIComponent(currentSession.user.id)}&select=*&limit=1`,
        currentSession.access_token,
        'user_profiles query',
      );

      const profileData = profileRows[0] ?? null;
      if (!isCurrent()) return;

      if (!profileData) {
        applyProfile(null);
        applyRoles([]);
        applyOperatorContext(emptyOperatorContext);
        setAuthError('No se encontró el perfil de usuario asociado a esta sesión.');
        return;
      }

      if (profileData.is_active === false) {
        applyProfile(null);
        applyRoles([]);
        setAuthError('Tu cuenta está inactiva. Contacta al administrador.');
        applyOperatorContext(emptyOperatorContext);
        void supabase.auth.signOut();
        return;
      }

      const userRoleRows = await fetchRestWithTimeout<UserRoleRecord[]>(
        `user_roles?user_id=eq.${encodeURIComponent(currentSession.user.id)}&deleted_at=is.null&select=role_id`,
        currentSession.access_token,
        'user_roles query',
      );

      const roleIds = [...new Set((userRoleRows ?? []).map((row) => row.role_id).filter(Boolean))];
      if (!isCurrent()) return;

      if (roleIds.length === 0) {
        applyRoles([]);
        applyOperatorContext(resolveOperatorContext([], []));
      } else {
        const rolesFilter = roleIds.map((roleId) => `"${roleId}"`).join(',');
        const [roleRows,memberships] = await Promise.all([fetchRestWithTimeout<RoleRecord[]>(
          `roles?id=in.(${rolesFilter})&deleted_at=is.null&select=id,name`,
          currentSession.access_token,
          'roles query',
        ), fetchOperatorMemberships(currentSession.user.id, currentSession.access_token)]);
        const loadedRoles = (roleRows ?? []).map((role) => role.name).filter(Boolean) as AppRole[];
        if (!isCurrent()) return;
        const resolvedOperatorContext = resolveOperatorContext(loadedRoles, memberships ?? []);
        applyRoles(loadedRoles);
        applyOperatorContext(resolvedOperatorContext);
        await saveCachedAuthProfile(currentSession.user.id, profileData, loadedRoles, resolvedOperatorContext);
      }

      if (!isCurrent()) return;
      applyProfile(profileData);
      setAuthError(null);
      if (roleIds.length === 0) {
        applyOperatorContext(resolveOperatorContext([], []));
        await saveCachedAuthProfile(currentSession.user.id, profileData, [], resolveOperatorContext([], []));
      }
    } catch (error) {
      if (!isCurrent()) return;
      console.error('[AuthProvider] loadProfile() unexpected error', error);
      if (currentSession?.user) {
        const restored = await applyCachedProfile(currentSession,isCurrent);
        if (restored) return;
      }
      if (!isCurrent()) return;

      applyProfile(null);
      applyRoles([]);
      applyOperatorContext(emptyOperatorContext);
      setAuthError('No fue posible cargar tu sesión. Intenta de nuevo.');
    }
  }, [applyCachedProfile]);

  const loadProfile = useCallback((currentSession: Session | null) => {
    const identity = getSyncIdentity();
    const key = JSON.stringify([identity.generation, currentSession?.user.id ?? null, currentSession?.access_token ?? null]);
    if (profilePendingRef.current?.key === key) return profilePendingRef.current.promise;
    const request = ++profileRequestRef.current;
    profileStartedAtRef.current = Date.now();
    const isCurrent = () => profileRequestRef.current === request
      && getSyncIdentity().generation === identity.generation
      && getSyncIdentity().userId === (currentSession?.user.id ?? null);
    const promise = fetchProfile(currentSession, isCurrent).finally(() => {
      if (profilePendingRef.current?.promise === promise) profilePendingRef.current = null;
    });
    profilePendingRef.current = { key, promise };
    return promise;
  }, [fetchProfile]);

  useEffect(() => {
    let mounted = true;
    let receivedAuthEvent = false;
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
        if (!mounted || receivedAuthEvent) return;

        setSyncIdentity(data.session?.user.id ?? null);
        acceptSession(data.session);
        setAuthError(null);
      })
      .catch((error) => {
        if (!mounted || receivedAuthEvent) return;
        console.error('[AuthProvider] getSession() ERROR', error);
        setSyncIdentity(null);
        setSession(null);
        setAuthError('No fue posible validar la sesión. Intenta de nuevo.');
      })
      .finally(() => {
        if (!mounted || receivedAuthEvent) return;

        window.clearTimeout(timeoutId);
        setAuthReady(true);
      });

    const { data: listener } = supabase.auth.onAuthStateChange(
      (_event, nextSession) => {
        receivedAuthEvent = true;
        const previousUser = getSyncIdentity().userId;
        const nextUser = nextSession?.user.id ?? null;
        setSyncIdentity(nextUser);
        const identity=getSyncIdentity();
        window.setTimeout(() => {
          if (!mounted || getSyncIdentity().generation!==identity.generation) return;
          window.clearTimeout(timeoutId);
          if (previousUser !== nextUser) {
            resolvedUserRef.current=null;
            applyProfile(null); applyRoles([]); applyOperatorContext(emptyOperatorContext); setIsLoading(Boolean(nextUser));
          }
          acceptSession(nextSession);
          setAuthReady(true);
          if (_event==='USER_UPDATED') void loadProfile(nextSession);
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

    // Token renewal is background work. Only a different account needs the global gate.
    if (resolvedUserRef.current !== (session?.user.id ?? null)) setIsLoading(true);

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
        resolvedUserRef.current=session?.user.id??null;
        setIsLoading(false);
      });

    return () => {
      active = false;
      window.clearTimeout(timeoutId);
    };
  }, [authReady, loadProfile, session]);

  useEffect(() => {
    if (!authReady || !session) return undefined;

    const refreshWhenOnline = () => { void loadProfile(session); };
    const refreshWhenVisible = () => {
      if(document.visibilityState!=='hidden' && navigator.onLine && Date.now()-profileStartedAtRef.current>=PROFILE_REFRESH_INTERVAL_MS) void loadProfile(session);
    };
    window.addEventListener('online', refreshWhenOnline);
    window.addEventListener('focus', refreshWhenVisible);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      window.removeEventListener('online', refreshWhenOnline);
      window.removeEventListener('focus', refreshWhenVisible);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [authReady, loadProfile, session]);

  const value = useMemo<AuthState>(
    () => ({
      session,
      user: session?.user ?? null,
      profile,
      roles,
      primaryRole: roles[0] ?? null,
      operatorContext,
      currentMembership: operatorContext.currentMembership,
      currentOperator: operatorContext.currentOperator,
      isLoading,
      authError,
      refreshProfile: () => loadProfile(session),
    }),
    [authError, isLoading, loadProfile, operatorContext, profile, roles, session],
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
      operatorContext: emptyOperatorContext,
      currentMembership: null,
      currentOperator: null,
      isLoading: false,
      authError: null,
      refreshProfile: async () => undefined,
    };
  }

  return context;
}
