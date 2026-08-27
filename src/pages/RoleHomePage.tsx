import { useAuth } from '@/app/providers/AuthProvider';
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
    title: 'Administracion MATCA',
    body: 'Control de catalogos, rutas, carga, inventario, usuarios y configuracion.',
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

  if (primaryRole === 'Socio') {
    return <PartnerDashboardPage />;
  }

  const content = primaryRole ? homeCopy[primaryRole] : null;

  return (
    <div className="page">
      <p className="section-kicker">Inicio</p>
      <h2>{content?.title ?? 'Rol no asignado'}</h2>
      <p className="page-description">
        {content?.body ?? 'Asigna un rol al usuario para mostrar su navegacion operativa.'}
      </p>
    </div>
  );
}
