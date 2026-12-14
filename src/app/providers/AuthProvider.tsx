import { AuthConnectionUnavailable, isAuthNetworkFailure, probeAuthConnection } from '@/features/auth/authConnectivity';
import { readOfflineSession, validateOfflineSession, isOfflineAccessBlocked, recordOfflineAccess } from '@/features/auth/offlineSession';
import { AuthEntryWaitError, waitForAuthEntry } from '@/features/auth/authEntryWait';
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
  entryError: string | null;
  retryEntry: () => void;
  refreshProfile: () => Promise<void>;
};

const AuthContext = createContext<AuthState | null>(null);
const AUTH_TIMEOUT_MS = 10000;
const PROFILE_REFRESH_INTERVAL_MS = 60000;
const SESSION_CHECK_TIMEOUT_MS = 30000;
const PROFILE_CHECK_TIMEOUT_MS = 45000;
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
  const offlineEntryRef = useRef(false);
  const networkUnavailableRef = useRef(false);
  const onlineRecheckRef = useRef(false);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [roles, setRoles] = useState<AppRole[]>([]);
  const [operatorContext, setOperatorContext] = useState<AuthenticatedOperatorContext>(emptyOperatorContext);
  const [isLoading, setIsLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [entryAttempt, setEntryAttempt] = useState(0);
  const [entryError, setEntryError] = useState<string | null>(null);
  const authAttemptRef = useRef(0);
  const retryRequestedRef = useRef(false);
  const resolvedIdentityRef = useRef<number|null>(null);
  const profileRequestRef = useRef(0);
  const profileStartedAtRef = useRef(0);
  const profilePendingRef = useRef<{key:string;promise:Promise<boolean>;controller:AbortController}|null>(null);
  const applyProfile = useCallback((next:UserProfile|null)=>setProfile(previous=>preserveEqual(previous,next)),[]);
  const applyRoles = useCallback((next:AppRole[])=>setRoles(previous=>preserveEqual(previous,next)),[]);
  const applyOperatorContext = useCallback((next:AuthenticatedOperatorContext)=>setOperatorContext(previous=>preserveEqual(previous,next)),[]);
  const acceptSession = useCallback((next:Session|null)=>setSession(previous=>{
    if(!next || !previous || previous.user.id!==next.user.id)return next;
    return preserveEqual(previous,{...next,user:preserveEqual(previous.user,next.user)});
  }),[]);

  const failEntry = useCallback((message: string) => {
    resolvedIdentityRef.current = null;
    setAuthError(message);
    setEntryError(message);
    setIsLoading(true); // Protected content stays gated; the error view offers recovery.
  }, []);
  const cancelProfile = useCallback(() => {
    profileRequestRef.current++;
    profilePendingRef.current?.controller.abort();
    profilePendingRef.current = null;
  }, []);
  const retryEntry = useCallback(() => {
    if (retryRequestedRef.current) return;
    retryRequestedRef.current = true;
    authAttemptRef.current++;
    resolvedIdentityRef.current = null;
    cancelProfile();
    setEntryError(null);
    setAuthError(null);
    setIsLoading(true);
    setAuthReady(false);
    setEntryAttempt(previous => previous + 1);
  }, [cancelProfile]);

  const applyCachedProfile = useCallback(async (currentSession: Session, isCurrent:()=>boolean) => {
    if (isOfflineAccessBlocked(window.localStorage, env.supabaseUrl, currentSession.user.id)) {
      failEntry('Es necesario comprobar tu acceso con internet antes de usar el perfil guardado.');
      return false;
    }
    const cachedAuth = await getCachedAuthProfile<UserProfile>(currentSession.user.id);
    if (!isCurrent()) return false;
    if (!navigator.onLine && !validateOfflineSession(currentSession)) {
      failEntry('La sesión guardada venció. Conéctate a internet y vuelve a intentarlo.');
      return false;
    }

    if (!cachedAuth || cachedAuth.user_id !== currentSession.user.id || cachedAuth.profile?.user_id !== currentSession.user.id || !Array.isArray(cachedAuth.roles)) {
      applyProfile(null);
      applyRoles([]);
      applyOperatorContext(emptyOperatorContext);
      failEntry('Sin conexión: no hay un perfil autenticado disponible en este dispositivo.');
      return false;
    }

    if (cachedAuth.profile.is_active !== true) {
      applyProfile(null);
      applyRoles([]);
      applyOperatorContext(emptyOperatorContext);
      failEntry('Tu cuenta está inactiva. Contacta al administrador.');
      void supabase.auth.signOut();
      return false;
    }

    applyProfile(cachedAuth.profile);
    applyRoles(cachedAuth.roles);
    applyOperatorContext(cachedAuth.operatorContext ?? resolveOperatorContext(cachedAuth.roles, []));
    setAuthError(null);
    setEntryError(null);
    return true;
  }, [failEntry]);

  const fetchProfile = useCallback(async (currentSession: Session | null, isCurrent:()=>boolean) => {
    try {
      if (!isCurrent()) return false;
      if (!currentSession?.user) {
        applyProfile(null);
        applyRoles([]);
        applyOperatorContext(emptyOperatorContext);
        setAuthError(null);
        setEntryError(null);
        return true;
      }

      if (!env.isSupabaseConfigured) {
        applyProfile(null);
        applyRoles([]);
        applyOperatorContext(emptyOperatorContext);
        failEntry('Configura VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY para continuar.');
        return false;
      }

      if (!navigator.onLine || networkUnavailableRef.current) {
        return applyCachedProfile(currentSession,isCurrent);
      }

      const profileRows = await fetchRestWithTimeout<UserProfile[]>(
        `user_profiles?user_id=eq.${encodeURIComponent(currentSession.user.id)}&select=*&limit=1`,
        currentSession.access_token,
        'user_profiles query',
      );

      const profileData = profileRows[0] ?? null;
      if (!isCurrent()) return false;

      if (!profileData) {
        applyProfile(null);
        applyRoles([]);
        applyOperatorContext(emptyOperatorContext);
        failEntry('No se encontró el perfil de usuario asociado a esta sesión.');
        return false;
      }

      if (profileData.is_active === false) {
        applyProfile(null);
        applyRoles([]);
        failEntry('Tu cuenta está inactiva. Contacta al administrador.');
        applyOperatorContext(emptyOperatorContext);
        void supabase.auth.signOut();
        return false;
      }

      const userRoleRows = await fetchRestWithTimeout<UserRoleRecord[]>(
        `user_roles?user_id=eq.${encodeURIComponent(currentSession.user.id)}&deleted_at=is.null&select=role_id`,
        currentSession.access_token,
        'user_roles query',
      );

      const roleIds = [...new Set((userRoleRows ?? []).map((row) => row.role_id).filter(Boolean))];
      if (!isCurrent()) return false;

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
        if (!isCurrent()) return false;
        const resolvedOperatorContext = resolveOperatorContext(loadedRoles, memberships ?? []);
        applyRoles(loadedRoles);
        applyOperatorContext(resolvedOperatorContext);
        await saveCachedAuthProfile(currentSession.user.id, profileData, loadedRoles, resolvedOperatorContext);
      }

      if (!isCurrent()) return false;
      applyProfile(profileData);
      setAuthError(null);
      if (roleIds.length === 0) {
        applyOperatorContext(resolveOperatorContext([], []));
        await saveCachedAuthProfile(currentSession.user.id, profileData, [], resolveOperatorContext([], []));
      }
      if (!isCurrent()) return false;
      setEntryError(null);
      try { recordOfflineAccess(window.localStorage, env.supabaseUrl, currentSession.user.id, true); } catch { /* Online access remains verified; unavailable storage fails closed offline. */ }
      onlineRecheckRef.current = false;
      networkUnavailableRef.current = false;
      return true;
    } catch (error) {
      if (!isCurrent()) return false;
      const denied = error instanceof Error && /query failed: (401|403)\b/.test(error.message);
      if (denied && currentSession?.user) {
        try { recordOfflineAccess(window.localStorage, env.supabaseUrl, currentSession.user.id, false); } catch { /* Keep the current entry blocked even when storage is unavailable. */ }
      }
      if (!denied && currentSession?.user && !onlineRecheckRef.current) {
        try { if (await applyCachedProfile(currentSession, isCurrent)) return true; } catch { /* Show a recoverable error below. */ }
      }
      if (!isCurrent()) return false;
      applyProfile(null);
      applyRoles([]);
      applyOperatorContext(emptyOperatorContext);
      failEntry('No fue posible cargar tu perfil. Revisa la conexión e intenta de nuevo.');
      return false;
    }
  }, [applyCachedProfile, failEntry]);

  const loadProfile = useCallback((currentSession: Session | null) => {
    const identity = getSyncIdentity();
    const key = JSON.stringify([identity.generation, currentSession?.user.id ?? null, currentSession?.access_token ?? null]);
    if (profilePendingRef.current?.key === key) return profilePendingRef.current.promise;
    const request = ++profileRequestRef.current;
    profilePendingRef.current?.controller.abort();
    const controller = new AbortController();
    let expired = false;
    profileStartedAtRef.current = Date.now();
    const isCurrent = () => !expired && profileRequestRef.current === request
      && getSyncIdentity().generation === identity.generation
      && getSyncIdentity().userId === (currentSession?.user.id ?? null);
    const promise = waitForAuthEntry(fetchProfile(currentSession, isCurrent), PROFILE_CHECK_TIMEOUT_MS, controller.signal)
      .then(ready => {
        if (!isCurrent()) return false;
        if (ready) {
          resolvedIdentityRef.current = identity.generation;
          setEntryError(null);
          setIsLoading(false);
        }
        return ready;
      })
      .catch(error => {
        if (!isCurrent() || error instanceof AuthEntryWaitError && error.reason === 'cancelled') return false;
        expired = true; // Any late profile/cache response now fails its identity guard.
        failEntry('La comprobación del perfil no terminó. Revisa la conexión e intenta de nuevo.');
        return false;
      })
      .finally(() => {
        if (profilePendingRef.current?.promise === promise) profilePendingRef.current = null;
      });
    profilePendingRef.current = { key, promise, controller };
    return promise;
  }, [fetchProfile, failEntry]);

  useEffect(() => {
    let mounted = true, receivedAuthEvent = false, eventVersion = 0, initialCheckPending = true;
    networkUnavailableRef.current = false;
    const attempt = ++authAttemptRef.current;
    const controller = new AbortController();
    retryRequestedRef.current = false;
    const current = () => mounted && authAttemptRef.current === attempt;
    const readSaved = () => {
      try { return readOfflineSession(window.localStorage, env.supabaseUrl); } catch { return null; }
    };

    if (!env.isSupabaseConfigured) {
      failEntry('Configura VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY para continuar.');
      return () => { mounted = false; cancelProfile(); };
    }

    void waitForAuthEntry(Promise.resolve().then(() => {
      if (!navigator.onLine) {
        const saved = readSaved();
        if (saved) { offlineEntryRef.current = true; networkUnavailableRef.current = true; return { data: { session: saved }, error: null }; }
      }
      return supabase.auth.getSession();
    }), SESSION_CHECK_TIMEOUT_MS, controller.signal)
      .then(async ({ data, error }) => {
        if (!current() || receivedAuthEvent) return;
        if (error) throw error; // An SDK error is not a verified empty session.
        if (!data.session) {
          if (!navigator.onLine) throw new AuthConnectionUnavailable();
          await probeAuthConnection(env.supabaseUrl, env.supabaseAnonKey, controller.signal);
        }
        if (!current() || receivedAuthEvent) return;
        initialCheckPending = false;
        if (!navigator.onLine) {
          offlineEntryRef.current = true;
          if (!validateOfflineSession(data.session) || isOfflineAccessBlocked(window.localStorage, env.supabaseUrl, data.session!.user.id)) throw new Error('Offline session unavailable');
        }
        setSyncIdentity(data.session?.user.id ?? null);
        acceptSession(data.session);
        setAuthError(null);
        setEntryError(null);
        setAuthReady(true);
      })
      .catch(async error => {
        if (!current() || receivedAuthEvent || error instanceof AuthEntryWaitError && error.reason === 'cancelled') return;
        if (isAuthNetworkFailure(error)) {
          let unreachable = error instanceof AuthConnectionUnavailable || !navigator.onLine;
          if (!unreachable) {
            try { await probeAuthConnection(env.supabaseUrl, env.supabaseAnonKey, controller.signal); }
            catch (failure) { unreachable = isAuthNetworkFailure(failure); }
          }
          if (!current() || receivedAuthEvent) return;
          if (unreachable) {
            const saved = readSaved();
            if (saved) {
              initialCheckPending = false;
              offlineEntryRef.current = true; networkUnavailableRef.current = true;
              setSyncIdentity(saved.user.id); acceptSession(saved);
              setAuthError(null); setEntryError(null); setAuthReady(true);
              return;
            }
          }
        }
        initialCheckPending = false;
        failEntry('No fue posible comprobar tu sesión. Conéctate a internet o vuelve a intentarlo.');
      });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!current()) return;
      // Supabase also emits an empty initial event when session discovery fails.
      // Let getSession distinguish a real anonymous session from an SDK error.
      if (_event === 'INITIAL_SESSION' && !nextSession) return;
      // The SDK may discard an invalid stored session during initialization.
      // Let the bounded bootstrap distinguish an anonymous login from no network.
      if (_event === 'SIGNED_OUT' && !nextSession && initialCheckPending) return;
      if (_event === 'SIGNED_OUT' && !nextSession && (!navigator.onLine || networkUnavailableRef.current)) {
        receivedAuthEvent = true; controller.abort(); cancelProfile();
        failEntry('No hay una sesión guardada utilizable. Conéctate a internet y vuelve a intentarlo.');
        return;
      }
      if (_event === 'TOKEN_REFRESHED' && navigator.onLine) networkUnavailableRef.current = false;
      if (!navigator.onLine && nextSession && (!validateOfflineSession(nextSession) || isOfflineAccessBlocked(window.localStorage, env.supabaseUrl, nextSession.user.id))) {
        receivedAuthEvent = true;
        controller.abort();
        cancelProfile();
        failEntry('La sesión guardada no está vigente. Conéctate a internet y vuelve a intentarlo.');
        return;
      }
      receivedAuthEvent = true;
      initialCheckPending = false;
      controller.abort();
      const version = ++eventVersion;
      const previousUser = getSyncIdentity().userId;
      const nextUser = nextSession?.user.id ?? null;
      setSyncIdentity(nextUser);
      const identity = getSyncIdentity();
      if (previousUser !== nextUser) {
        cancelProfile();
        resolvedIdentityRef.current = null;
        applyProfile(null); applyRoles([]); applyOperatorContext(emptyOperatorContext); setIsLoading(true);
      }
      window.setTimeout(() => {
        if (!current() || version !== eventVersion || getSyncIdentity().generation !== identity.generation) return;
        acceptSession(nextSession);
        setAuthError(null);
        setEntryError(null);
        setAuthReady(true);
        if (resolvedIdentityRef.current !== identity.generation || _event === 'USER_UPDATED') {
          // Equal session objects can follow an error or a rapid account round trip.
          // Start a bounded check explicitly instead of relying on a React state change.
          cancelProfile();
          void loadProfile(nextSession);
        }
      }, 0);
    });

    return () => {
      mounted = false;
      controller.abort();
      cancelProfile();
      listener.subscription.unsubscribe();
    };
  }, [entryAttempt, acceptSession, cancelProfile, failEntry, loadProfile, applyProfile, applyRoles, applyOperatorContext]);

  useEffect(() => {
    if (!authReady) return;
    // Same-account renewal stays in the background; only validation grants entry.
    if (resolvedIdentityRef.current !== getSyncIdentity().generation) setIsLoading(true);
    void loadProfile(session);
  }, [authReady, loadProfile, session, entryAttempt]);

  useEffect(() => {
    if (!authReady || !session) return undefined;
    let active = true;
    const controller = new AbortController();
    const identity = getSyncIdentity();
    let probing = false;
    const refreshWhenOnline = () => {
      if (networkUnavailableRef.current) {
        if (probing) return;
        probing = true;
        void probeAuthConnection(env.supabaseUrl, env.supabaseAnonKey, controller.signal)
          .then(() => { if (active) { networkUnavailableRef.current = false; refreshWhenOnline(); } })
          .catch(() => { /* A false online event must not interrupt valid offline work. */ })
          .finally(() => { probing = false; });
        return;
      }
      if (!offlineEntryRef.current) {
        if (!onlineRecheckRef.current) void loadProfile(session);
        return;
      }
      offlineEntryRef.current = false;
      onlineRecheckRef.current = true;
      const attempt = authAttemptRef.current;
      const current = () => active && authAttemptRef.current === attempt && getSyncIdentity().generation === identity.generation;
      // Verify in the background: an unchanged account keeps its live form mounted.
      void waitForAuthEntry(Promise.resolve().then(() => supabase.auth.getSession()), SESSION_CHECK_TIMEOUT_MS, controller.signal)
        .then(({ data, error }) => {
          if (!current()) return;
          if (error) throw error;
          const nextUser = data.session?.user.id ?? null;
          if (nextUser !== identity.userId) {
            cancelProfile();
            resolvedIdentityRef.current = null;
            applyProfile(null); applyRoles([]); applyOperatorContext(emptyOperatorContext); setIsLoading(true);
          }
          setSyncIdentity(nextUser);
          acceptSession(data.session);
          void loadProfile(data.session);
        })
        .catch(error => {
          if (!current() || error instanceof AuthEntryWaitError && error.reason === 'cancelled') return;
          failEntry('No fue posible comprobar tu sesión al recuperar la conexión. Intenta de nuevo.');
        });
    };
    const refreshWhenVisible = () => {
      if(document.visibilityState!=='hidden' && navigator.onLine && !onlineRecheckRef.current && Date.now()-profileStartedAtRef.current>=PROFILE_REFRESH_INTERVAL_MS) {
        if (networkUnavailableRef.current) refreshWhenOnline(); else void loadProfile(session);
      }
    };
    if (offlineEntryRef.current && navigator.onLine) refreshWhenOnline();
    window.addEventListener('online', refreshWhenOnline);
    window.addEventListener('focus', refreshWhenVisible);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      active = false;
      controller.abort();
      window.removeEventListener('online', refreshWhenOnline);
      window.removeEventListener('focus', refreshWhenVisible);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [authReady, loadProfile, session, acceptSession, cancelProfile, applyProfile, applyRoles, applyOperatorContext, failEntry]);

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
      entryError,
      retryEntry,
      refreshProfile: async () => { await loadProfile(session); },
    }),
    [authError, entryError, retryEntry, isLoading, loadProfile, operatorContext, profile, roles, session],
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
      entryError: null,
      retryEntry: () => undefined,
      refreshProfile: async () => undefined,
    };
  }

  return context;
}
