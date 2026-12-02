import { Navigate, useLocation } from 'react-router-dom';
export function LegacySalesRedirect() {
  const { search } = useLocation();
  const params = new URLSearchParams(search); params.set('view', 'ventas'); params.set('section', 'historial');
  return <Navigate to={'/reportes?' + params} replace />;
}
