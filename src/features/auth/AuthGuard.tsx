import { AuthRecovery } from './AuthRecovery';
import { PropsWithChildren } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import { LoadingScreen } from '@/components/feedback/LoadingScreen';

export function AuthGuard({ children }: PropsWithChildren) {
  const { isLoading, user, entryError, retryEntry } = useAuth();
  const location = useLocation();

  if (entryError) return <AuthRecovery message={entryError} onRetry={retryEntry} />;

  if (isLoading) {
    return <LoadingScreen label="Preparando MATCA ERP" />;
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  return children;
}
