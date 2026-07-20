import { createBrowserRouter, Navigate } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { AuthGuard } from '@/features/auth/AuthGuard';
import { RequireRole } from '@/features/auth/RequireRole';
import { LoginPage } from '@/pages/LoginPage';
import { InventoryDetailPage } from '@/pages/InventoryDetailPage';
import { InventoryPage } from '@/pages/InventoryPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { RoleHomePage } from '@/pages/RoleHomePage';
import { PlaceholderPage } from '@/pages/PlaceholderPage';
import { ProductCreatePage } from '@/pages/ProductCreatePage';
import { ProductEditPage } from '@/pages/ProductEditPage';
import { ProductViewPage } from '@/pages/ProductViewPage';
import { PurchaseCreatePage } from '@/pages/PurchaseCreatePage';
import { PurchasesPage } from '@/pages/PurchasesPage';
import { PurchaseViewPage } from '@/pages/PurchaseViewPage';
import { ProductionCreatePage } from '@/pages/ProductionCreatePage';
import { ProductionPage } from '@/pages/ProductionPage';
import { ProductionViewPage } from '@/pages/ProductionViewPage';
import RecipeCreatePage from '@/pages/RecipeCreatePage';
import RecipeDetailPage from '@/pages/RecipeDetailPage';
import RecipeEditPage from '@/pages/RecipeEditPage';
import RecipesPage from '@/pages/RecipesPage';
import { RoutesPage } from '@/pages/RoutesPage';
import { ProductsPage } from '@/pages/ProductsPage';
import { StoresPage } from '@/pages/StoresPage';
import { VisitPage } from '@/pages/VisitPage';
import { OperationPage } from '@/pages/OperationPage';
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
  path: 'visit/:storeId',
  element: <VisitPage />,
},
      { index: true, element: <RoleHomePage /> },
      { path: 'operacion', element: <OperationPage /> },
      { path: 'ruta', element: <RouteExecutionPage /> },
      { path: 'visitas', element: <PlaceholderPage title="Visitas" /> },
      { path: 'inventario', element: <InventoryPage /> },
      { path: 'inventario/:id', element: <InventoryDetailPage /> },
      { path: 'cierre', element: <RouteClosurePage /> },
      { path: 'recepcion', element: <RouteReceptionPage /> },
      { path: 'recepcion/:routeClosureId', element: <RouteReceptionDetailPage /> },
      { path: 'sync', element: <SyncPage /> },
      { path: 'monitoreo', element: <PlaceholderPage title="Monitoreo" /> },
      { path: 'vendedores', element: <PlaceholderPage title="Vendedores" /> },
      { path: 'alertas', element: <PlaceholderPage title="Alertas" /> },
      { path: 'productos', element: <ProductsPage /> },
      { path: 'productos/nuevo', element: <ProductCreatePage /> },
      { path: 'productos/:id', element: <ProductViewPage /> },
      { path: 'productos/:id/editar', element: <ProductEditPage /> },
      { path: 'tiendas', element: <StoresPage /> },
      { path: 'rutas', element: <RoutesPage /> },
      { path: 'asignaciones-ruta', element: <AdminRouteAssignmentsPage /> },
      { path: 'carga', element: <PlaceholderPage title="Planeacion de carga" /> },
      { path: 'ventas', element: <PlaceholderPage title="Ventas" /> },
      { path: 'cambios', element: <PlaceholderPage title="Cambios" /> },
      { path: 'produccion', element: <ProductionPage /> },
      { path: 'produccion/nueva', element: <ProductionCreatePage /> },
      { path: 'produccion/:id', element: <ProductionViewPage /> },
      { path: 'recetas', element: <RecipesPage /> },
      { path: 'recetas/nueva', element: <RecipeCreatePage /> },
      { path: 'recetas/:id', element: <RecipeDetailPage /> },
      { path: 'recetas/:id/editar', element: <RecipeEditPage /> },
      { path: 'compras', element: <PurchasesPage /> },
      { path: 'compras/nueva', element: <PurchaseCreatePage /> },
      { path: 'compras/:id', element: <PurchaseViewPage /> },
      { path: 'prospectos', element: <PlaceholderPage title="Prospectos" /> },
      { path: 'usuarios', element: <RequireRole allow={['Administrador']}><UsersPage /></RequireRole> },
      { path: 'reportes', element: <PlaceholderPage title="Reportes" /> },
      { path: 'configuracion', element: <PlaceholderPage title="Configuracion" /> },
    ],
  },
  { path: '/404', element: <NotFoundPage /> },
  { path: '*', element: <Navigate to="/404" replace /> },
]);
