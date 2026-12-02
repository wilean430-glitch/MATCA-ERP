import { PropsWithChildren } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import { AppRole } from '@/config/roles';
import { LoadingScreen } from '@/components/feedback/LoadingScreen';

type RequireRoleProps = PropsWithChildren<{
  allow: AppRole[];
}>;

export function RequireRole({ allow, children }: RequireRoleProps) {
  const { isLoading, user, roles } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return <LoadingScreen label="Preparando MATCA ERP" />;
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  const hasAccess = roles.some((role) => allow.includes(role));

  if (!hasAccess) {
    return <Navigate to="/" replace state={{ from: location }} />;
  }

  return <>{children}</>;
}
