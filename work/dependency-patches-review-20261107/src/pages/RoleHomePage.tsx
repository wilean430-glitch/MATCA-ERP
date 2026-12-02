import { AdminOverview } from './AdminOverview';
import { Navigate } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import { useHomeSignals } from "@/features/home/useHomeSignals";
import { PartnerDashboardPage } from '@/pages/PartnerDashboardPage';

const homeCopy = {
  Vendedor: {
    title: 'Ruta del dia',
    body: 'Resumen operativo de ruta, carga, inventario y siguiente tienda.',
  },
  Supervisor: {
    title: 'Monitoreo operativo',
    body: 'Seguimiento de vendedores, rutas activas, alertas y cierres.',
  },
  Administrador: {
    title: 'Tu operación, en orden',
    body: 'Revisa los pendientes y continúa con el trabajo de hoy.',
  },
  Prospector: {
    title: 'Prospeccion',
    body: 'Alta, seguimiento y conversion de prospectos a tiendas.',
  },
  Produccion: {
    title: 'Produccion',
    body: 'Control de recetas, insumos, ordenes y producto terminado.',
  },
  Socio: {
    title: 'Operacion comercial',
    body: 'Consulta inventario propio, entradas, ventas y liquidaciones sin usar el proceso productivo MATCA.',
  },
} as const;

export function RoleHomePage() {
  const { primaryRole } = useAuth();
  const { signals, signalsReady, signalsError } = useHomeSignals();
  const content = primaryRole ? homeCopy[primaryRole] : null;
  const isAdmin = primaryRole === 'Administrador';

  if (primaryRole === 'Socio') {
    return <PartnerDashboardPage />;
  }

  if (primaryRole === 'Prospector') {
    return <Navigate to="/prospectos" replace />;
  }

  if (primaryRole === 'Produccion') {
    return <Navigate to="/produccion" replace />;
  }

  return (
    <div className="page role-home-page">
      <header className="role-home-header">
        <div>
          <p className="section-kicker">Inicio</p>
          <h2>{content?.title ?? 'Rol no asignado'}</h2>
          <p className="page-description">
            {content?.body ?? 'Asigna un rol al usuario para mostrar su navegacion operativa.'}
          </p>
        </div>
      </header>

      {isAdmin && <AdminOverview signals={signals} signalsReady={signalsReady} signalsError={signalsError} />}
    </div>
  );
}
