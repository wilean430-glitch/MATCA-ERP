import { PropsWithChildren, ReactNode } from 'react';
import { AppRole } from '@/config/roles';
import { useAuth } from '@/app/providers/AuthProvider';

type RoleGateProps = PropsWithChildren<{
  allow: AppRole[];
  fallback?: ReactNode;
}>;

export function RoleGate({ allow, children, fallback = null }: RoleGateProps) {
  const { roles } = useAuth();
  const hasRole = roles.some((role) => allow.includes(role));

  return hasRole ? children : fallback;
}
