import { createBrowserRouter, Navigate } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { AuthGuard } from '@/features/auth/AuthGuard';
import { RequireRole } from '@/features/auth/RequireRole';
import { LoginPage } from '@/pages/LoginPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { RoleHomePage } from '@/pages/RoleHomePage';
import { PlaceholderPage } from '@/pages/PlaceholderPage';
import { RoutesPage } from '@/pages/RoutesPage';
import { ProductsPage } from '@/pages/ProductsPage';
import { StoresPage } from '@/pages/StoresPage';
import { VisitPage } from '@/pages/VisitPage';
import { RouteExecutionPage } from '@/pages/RouteExecutionPage';
import { RouteClosurePage } from '@/pages/RouteClosurePage';
import { RouteReceptionPage } from '@/pages/RouteReceptionPage';
import { RouteReceptionDetailPage } from '@/pages/RouteReceptionDetailPage';
import { AdminRouteAssignmentsPage } from '@/pages/AdminRouteAssignmentsPage';
import { UsersPage } from '@/pages/UsersPage';
import { SyncPage } from '@/pages/SyncPage';

export const router = createBrowserRouter([
  {
    path: '/login',
    element: <LoginPage />,
  },
  {
    path: '/',
    element: (
      <AuthGuard>
        <AppShell />
      </AuthGuard>
    ),
    children: [
      {
  path: 'test',
  element: <div>RUTA TEST FUNCIONANDO</div>,
},
      {
  path: 'visit/:storeId',
  element: <VisitPage />,
},
      { index: true, element: <RoleHomePage /> },
      { path: 'ruta', element: <RouteExecutionPage /> },
      { path: 'visitas', element: <PlaceholderPage title="Visitas" /> },
      { path: 'inventario', element: <PlaceholderPage title="Inventario" /> },
      { path: 'cierre', element: <RouteClosurePage /> },
      { path: 'recepcion', element: <RouteReceptionPage /> },
      { path: 'recepcion/:routeClosureId', element: <RouteReceptionDetailPage /> },
      { path: 'sync', element: <SyncPage /> },
      { path: 'monitoreo', element: <PlaceholderPage title="Monitoreo" /> },
      { path: 'vendedores', element: <PlaceholderPage title="Vendedores" /> },
      { path: 'alertas', element: <PlaceholderPage title="Alertas" /> },
      { path: 'productos', element: <ProductsPage /> },
      { path: 'tiendas', element: <StoresPage /> },
      { path: 'rutas', element: <RoutesPage /> },
      { path: 'asignaciones-ruta', element: <AdminRouteAssignmentsPage /> },
      { path: 'carga', element: <PlaceholderPage title="Planeacion de carga" /> },
      { path: 'ventas', element: <PlaceholderPage title="Ventas" /> },
      { path: 'cambios', element: <PlaceholderPage title="Cambios" /> },
      { path: 'produccion', element: <PlaceholderPage title="Produccion" /> },
      { path: 'compras', element: <PlaceholderPage title="Compras" /> },
      { path: 'prospectos', element: <PlaceholderPage title="Prospectos" /> },
      { path: 'usuarios', element: <RequireRole allow={['Administrador']}><UsersPage /></RequireRole> },
      { path: 'reportes', element: <PlaceholderPage title="Reportes" /> },
      { path: 'configuracion', element: <PlaceholderPage title="Configuracion" /> },
    ],
  },
  { path: '/404', element: <NotFoundPage /> },
  { path: '*', element: <Navigate to="/404" replace /> },
]);
