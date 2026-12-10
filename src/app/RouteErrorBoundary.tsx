import { useEffect, useRef } from 'react';
import { useLocation, useNavigate, useRouteError } from 'react-router-dom';
import { ErrorFallback } from '@/app/ErrorBoundary';
import { reportError } from '@/lib/errors/reportError';

// React Router catches route failures before an outer React boundary can see them.
export function RouteErrorBoundary() {
  const error = useRouteError();
  const location = useLocation();
  const navigate = useNavigate();
  const reported = useRef<{ error: unknown; key: string } | null>(null);
  useEffect(() => {
    if (reported.current && reported.current.error === error && reported.current.key === location.key) return;
    reported.current = { error, key: location.key };
    reportError(error, { path: location.pathname, componentStack: '\n at RouteErrorBoundary' });
  }, [error, location.key, location.pathname]);
  return <ErrorFallback
    onRetry={() => { void navigate(location.pathname + location.search + location.hash, { replace: true, state: location.state }); }}
    onHome={() => { void navigate('/', { replace: true }); }}
  />;
}
