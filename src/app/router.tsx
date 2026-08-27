import type { ReactElement } from 'react';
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
import { PlanningPage } from '@/pages/PlanningPage';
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
import { Day1LocalResetPage } from '@/pages/Day1LocalResetPage';
import { ProspectorWorkspacePage } from '@/pages/ProspectorWorkspacePage';
import { PartnersPage } from '@/pages/PartnersPage';
import { PartnerDashboardPage } from '@/pages/PartnerDashboardPage';
import { PartnerInventoryPage } from '@/pages/PartnerInventoryPage';
import { PartnerSettlementsPage } from '@/pages/PartnerSettlementsPage';
import { PartnerProductsPage } from '@/pages/PartnerProductsPage';
import type { AppRole } from '@/config/roles';

const requireRoles = (allow: AppRole[], element: ReactElement) => (
  <RequireRole allow={allow}>{element}</RequireRole>
);

const ADMIN: AppRole[] = ['Administrador'];
const ADMIN_SUPERVISOR: AppRole[] = ['Administrador', 'Supervisor'];
const ADMIN_PRODUCCION: AppRole[] = ['Administrador', 'Produccion'];
const ADMIN_SUPERVISOR_PRODUCCION: AppRole[] = ['Administrador', 'Supervisor', 'Produccion'];
const VENDEDOR: AppRole[] = ['Vendedor'];
const ADMIN_VENDEDOR: AppRole[] = ['Administrador', 'Vendedor'];
const PROSPECTOR: AppRole[] = ['Prospector'];
const SOCIO: AppRole[] = ['Socio'];
const INVENTORY_ROLES: AppRole[] = ['Administrador', 'Produccion', 'Vendedor', 'Socio'];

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
        element: requireRoles(ADMIN_VENDEDOR, <VisitPage />),
      },
      { index: true, element: <RoleHomePage /> },
      { path: 'operacion', element: requireRoles(VENDEDOR, <OperationPage />) },
      { path: 'ruta', element: requireRoles(VENDEDOR, <RouteExecutionPage />) },
      { path: 'prospectos', element: requireRoles(PROSPECTOR, <ProspectorWorkspacePage mode="dashboard" />) },
      { path: 'prospectos/nuevo', element: requireRoles(PROSPECTOR, <ProspectorWorkspacePage mode="new" />) },
      { path: 'prospectos/:id', element: requireRoles(PROSPECTOR, <ProspectorWorkspacePage mode="detail" />) },
      { path: 'prospectos/seguimientos', element: requireRoles(PROSPECTOR, <ProspectorWorkspacePage mode="followups" />) },
      { path: 'prospectos/historial', element: requireRoles(PROSPECTOR, <ProspectorWorkspacePage mode="history" />) },
      { path: 'visitas', element: requireRoles(PROSPECTOR, <ProspectorWorkspacePage mode="followups" />) },
      { path: 'inventario', element: requireRoles(INVENTORY_ROLES, <InventoryPage />) },
      { path: 'inventario/:id', element: requireRoles(INVENTORY_ROLES, <InventoryDetailPage />) },
      { path: 'cierre', element: requireRoles(ADMIN_SUPERVISOR, <RouteClosurePage />) },
      { path: 'recepcion', element: requireRoles(ADMIN_SUPERVISOR, <RouteReceptionPage />) },
      { path: 'recepcion/:routeClosureId', element: requireRoles(ADMIN_SUPERVISOR, <RouteReceptionDetailPage />) },
      { path: 'sync', element: requireRoles(PROSPECTOR, <SyncPage />) },
      { path: 'limpieza-local-day1', element: requireRoles(ADMIN, <Day1LocalResetPage />) },
      { path: 'monitoreo', element: requireRoles(ADMIN_SUPERVISOR, <PlaceholderPage title="Monitoreo" />) },
      { path: 'vendedores', element: requireRoles(ADMIN_SUPERVISOR, <PlaceholderPage title="Vendedores" />) },
      { path: 'alertas', element: requireRoles(ADMIN_SUPERVISOR, <PlaceholderPage title="Alertas" />) },
      { path: 'productos', element: requireRoles(ADMIN, <ProductsPage />) },
      { path: 'planeacion', element: requireRoles(ADMIN_PRODUCCION, <PlanningPage />) },
      { path: 'productos/nuevo', element: requireRoles(ADMIN, <ProductCreatePage />) },
      { path: 'productos/:id', element: requireRoles(ADMIN, <ProductViewPage />) },
      { path: 'productos/:id/editar', element: requireRoles(ADMIN, <ProductEditPage />) },
      { path: 'socios', element: requireRoles(ADMIN, <PartnersPage />) },
      { path: 'socio', element: requireRoles(SOCIO, <PartnerDashboardPage />) },
      { path: 'socio/productos', element: requireRoles(SOCIO, <PartnerProductsPage />) },
      { path: 'socio/inventario', element: requireRoles(SOCIO, <PartnerInventoryPage />) },
      { path: 'socio/liquidaciones', element: requireRoles(SOCIO, <PartnerSettlementsPage />) },
      { path: 'tiendas', element: requireRoles(ADMIN, <StoresPage />) },
      { path: 'rutas', element: requireRoles(ADMIN_SUPERVISOR, <RoutesPage />) },
      { path: 'asignaciones-ruta', element: requireRoles(ADMIN, <AdminRouteAssignmentsPage />) },
      { path: 'carga', element: requireRoles(ADMIN, <PlaceholderPage title="Planeacion de carga" />) },
      { path: 'ventas', element: requireRoles(ADMIN, <PlaceholderPage title="Ventas" />) },
      { path: 'cambios', element: requireRoles(ADMIN, <PlaceholderPage title="Cambios" />) },
      { path: 'produccion', element: requireRoles(ADMIN_PRODUCCION, <ProductionPage />) },
      { path: 'produccion/nueva', element: requireRoles(ADMIN_PRODUCCION, <ProductionCreatePage />) },
      { path: 'produccion/:id', element: requireRoles(ADMIN_PRODUCCION, <ProductionViewPage />) },
      { path: 'recetas', element: requireRoles(ADMIN_PRODUCCION, <RecipesPage />) },
      { path: 'recetas/nueva', element: requireRoles(ADMIN_PRODUCCION, <RecipeCreatePage />) },
      { path: 'recetas/:id', element: requireRoles(ADMIN_PRODUCCION, <RecipeDetailPage />) },
      { path: 'recetas/:id/editar', element: requireRoles(ADMIN_PRODUCCION, <RecipeEditPage />) },
      { path: 'compras', element: requireRoles(ADMIN_PRODUCCION, <PurchasesPage />) },
      { path: 'compras/nueva', element: requireRoles(ADMIN_PRODUCCION, <PurchaseCreatePage />) },
      { path: 'compras/:id', element: requireRoles(ADMIN_PRODUCCION, <PurchaseViewPage />) },
      { path: 'usuarios', element: requireRoles(ADMIN, <UsersPage />) },
      { path: 'reportes', element: requireRoles(ADMIN_SUPERVISOR_PRODUCCION, <PlaceholderPage title="Reportes" />) },
      { path: 'configuracion', element: requireRoles(ADMIN, <PlaceholderPage title="Configuracion" />) },
    ],
  },
  { path: '/404', element: <NotFoundPage /> },
  { path: '*', element: <Navigate to="/404" replace /> },
]);
