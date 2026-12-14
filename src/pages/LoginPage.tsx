import { isAuthNetworkFailure } from '@/features/auth/authConnectivity';
import { AuthRecovery } from '@/features/auth/AuthRecovery';
import { LoadingScreen } from '@/components/feedback/LoadingScreen';
import { FormEvent, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import { env } from '@/config/env';
import { signInWithPassword } from '@/lib/supabase/auth';

type LocationState = {
  from?: {
    pathname?: string;
  };
};

export function LoginPage() {
  const { user, authError: providerAuthError, entryError, retryEntry, isLoading } = useAuth();
  const location = useLocation();
  const state = location.state as LocationState | null;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const displayError = error ?? providerAuthError;

  if (entryError) return <AuthRecovery message={entryError} onRetry={retryEntry} />;
  if (isLoading) return <LoadingScreen label="Preparando MATCA ERP" />;

  if (user) {
    return <Navigate to={state?.from?.pathname ?? '/'} replace />;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!navigator.onLine) { retryEntry(); return; }
    setIsSubmitting(true);

    try {
      const { error: signInError } = await signInWithPassword(email, password);

      if (signInError) {
        if (isAuthNetworkFailure(signInError)) { retryEntry(); return; }
        setError(signInError.message || 'No fue posible iniciar sesión.');
      }
    } catch (authFailure) {
      if (isAuthNetworkFailure(authFailure)) { retryEntry(); return; }
      const message = authFailure instanceof Error ? authFailure.message : 'No fue posible iniciar sesión.';
      setError(message);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="login-page">
      <section className="login-panel">
        <div>
          <p className="brand-kicker">MATCA ERP</p>
          <h1>Inicio de sesion</h1>
        </div>

        {!env.isSupabaseConfigured && (
          <div className="notice">Configura VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY para conectar Supabase.</div>
        )}

        <form onSubmit={handleSubmit} className="login-form">
          <label>
            Correo
            <input value={email} onChange={(event) => setEmail(event.target.value)} type="email" required />
          </label>
          <label>
            Contrasena
            <input
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              type="password"
              required
            />
          </label>
          {displayError && <p className="form-error">{displayError}</p>}
          <button type="submit" disabled={isSubmitting || !env.isSupabaseConfigured}>
            {isSubmitting ? 'Entrando...' : 'Entrar'}
          </button>
        </form>
      </section>
    </main>
  );
}
