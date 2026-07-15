import { useAuth } from '@/app/providers/AuthProvider';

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
} as const;

export function RoleHomePage() {
  const { primaryRole } = useAuth();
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
