import { JourneyLifecycleReview } from '@/features/journeys/JourneyLifecycleReview';
import { LegacySalesRedirect } from '@/features/reports/LegacySalesRedirect';
import { RecoveriesPage } from '@/features/recovery/RecoveryBoard';
import { localReviewEnabled, ReviewChangesPage } from '@/features/review/ReviewChanges';
import type { ReactElement } from 'react';
import { createBrowserRouter, Navigate, useLocation } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { AuthGuard } from '@/features/auth/AuthGuard';
import { RequireRole } from '@/features/auth/RequireRole';
import { LoginPage } from '@/pages/LoginPage';
import { InventoryDetailPage } from '@/pages/InventoryDetailPage';
import { InventoryPage } from '@/pages/InventoryPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { RoleHomePage } from '@/pages/RoleHomePage';
import { ProductCreatePage } from '@/pages/ProductCreatePage';
import { ProductEditPage } from '@/pages/ProductEditPage';
import { ProductViewPage } from '@/pages/ProductViewPage';
import { PurchaseCreatePage } from '@/pages/PurchaseCreatePage';
import { PurchasesPage } from '@/pages/PurchasesPage';
import { PurchaseViewPage } from '@/pages/PurchaseViewPage';
import { ProductionCreatePage } from '@/pages/ProductionCreatePage';
import { ProductionLegacyPage, ProductionPage } from '@/pages/ProductionPage';
import { ProductionViewPage } from '@/pages/ProductionViewPage';
import RecipeCreatePage from '@/pages/RecipeCreatePage';
import RecipeDetailPage from '@/pages/RecipeDetailPage';
import RecipeEditPage from '@/pages/RecipeEditPage';
import RecipesPage from '@/pages/RecipesPage';
import { RoutesPage } from '@/pages/RoutesPage';
import { ProductsPage } from '@/pages/ProductsPage';
import { PlanningPage } from '@/pages/PlanningPage';
import { CommercialMapPage } from '@/pages/CommercialMapPage';
import { StoreTransferRequestsPage } from '@/pages/StoreTransferRequestsPage';
import { StoreEditPermissionRequestsPage } from '@/pages/StoreEditPermissionRequestsPage';
import { ProspectorStoreEditPage } from '@/pages/ProspectorStoreEditPage';
import { MultiOperatorIntegrityPage } from '@/pages/MultiOperatorIntegrityPage';
import { StoresPage } from '@/pages/StoresPage';
import { VisitPage } from '@/pages/VisitPage';
import { OperationPage } from '@/pages/OperationPage';
import { RouteExecutionPage } from '@/pages/RouteExecutionPage';
import { RouteClosurePage } from '@/pages/RouteClosurePage';
import { RouteLoadPlanningPage } from '@/pages/RouteLoadPlanningPage';
import { RouteReceptionPage } from '@/pages/RouteReceptionPage';
import { RouteReceptionDetailPage } from '@/pages/RouteReceptionDetailPage';
import { AdminRouteAssignmentsPage } from '@/pages/AdminRouteAssignmentsPage';
import { UsersPage } from '@/pages/UsersPage';
import { SyncPage } from '@/pages/SyncPage';
import { Day1LocalResetPage } from '@/pages/Day1LocalResetPage';
import { ProspectorWorkspacePage } from '@/pages/ProspectorWorkspacePage';
import { ProspectistManagementPage } from '@/pages/ProspectistManagementPage';
import { PartnersPage } from '@/pages/PartnersPage';
import { PartnerDashboardPage } from '@/pages/PartnerDashboardPage';
import { PartnerInventoryPage } from '@/pages/PartnerInventoryPage';
import { PartnerSettlementsPage } from '@/pages/PartnerSettlementsPage';
import { PartnerProductsPage } from '@/pages/PartnerProductsPage';
import { ReportsPage } from '@/pages/ReportsPage';
import { AlertsPage, ChangesPage, SalesPage, SellersPage } from '@/pages/OperationalOverviewPages';
import { OperationalMonitorPage } from '@/pages/OperationalMonitorPage';
import { SettingsPage } from '@/pages/SettingsPage';
import type { AppRole } from '@/config/roles';
import { StaffWorkspace } from '@/features/production/StaffWorkspace';
import { StaffAdmin } from '@/features/production/StaffAdmin';
import { useAuth } from '@/app/providers/AuthProvider';
import { TeamPage } from '@/pages/TeamPage';

const requireRoles = (allow: AppRole[], element: ReactElement) => (
  <RequireRole allow={allow}>{element}</RequireRole>
);

const ADMIN: AppRole[] = ['Administrador'];
const ADMIN_SUPERVISOR: AppRole[] = ['Administrador', 'Supervisor'];
const ADMIN_PRODUCCION: AppRole[] = ['Administrador', 'Produccion'];
const PRODUCTION_ROLES: AppRole[] = ['Administrador', 'Supervisor', 'Produccion'];
function LegacyProductionTeamRedirect() {
  const { search } = useLocation();
  return <Navigate to={`/equipo/produccion${search}`} replace />;
}
function InventoryEntry() {
  const { roles } = useAuth();
  return roles.includes('Produccion') && !roles.includes('Administrador') ? <StaffWorkspace view="stock" /> : <InventoryPage />;
}
const VENDEDOR: AppRole[] = ['Vendedor'];
const FIELD_OPERATION: AppRole[] = ['Vendedor', 'Prospector'];
const ADMIN_FIELD_OPERATION: AppRole[] = ['Administrador', 'Vendedor', 'Prospector'];
const PROSPECTOR: AppRole[] = ['Prospector'];
const SOCIO: AppRole[] = ['Socio'];
const ADMIN_SOCIO: AppRole[] = ['Administrador', 'Socio'];
const COMMERCIAL_MAP_ROLES: AppRole[] = ['Administrador', 'Socio', 'Prospector'];
const INVENTORY_ROLES: AppRole[] = ['Administrador', 'Produccion', 'Vendedor', 'Prospector', 'Socio'];
const SYNC_ROLES: AppRole[] = ['Administrador', 'Supervisor', 'Produccion', 'Vendedor', 'Prospector', 'Socio'];
const LOCAL_RESET_ROLES: AppRole[] = ['Administrador', 'Supervisor', 'Produccion', 'Vendedor', 'Prospector', 'Socio'];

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
        element: requireRoles(ADMIN_FIELD_OPERATION, <VisitPage />),
      },
      { index: true, element: <RoleHomePage /> },
      { path: 'revision/jornadas', element: requireRoles(ADMIN, localReviewEnabled ? <JourneyLifecycleReview /> : <Navigate to="/" replace />) },
      { path: 'revision', element: requireRoles(ADMIN, localReviewEnabled ? <ReviewChangesPage /> : <Navigate to="/" replace />) },
      { path: 'operacion', element: requireRoles(FIELD_OPERATION, <OperationPage />) },
      { path: 'ruta', element: requireRoles(FIELD_OPERATION, <RouteExecutionPage />) },
      { path: 'prospectos', element: requireRoles(PROSPECTOR, <ProspectorWorkspacePage mode="dashboard" />) },
      { path: 'prospectos/nuevo', element: requireRoles(PROSPECTOR, <ProspectorWorkspacePage mode="new" />) },
      { path: 'prospectos/:id', element: requireRoles(PROSPECTOR, <ProspectorWorkspacePage mode="detail" />) },
      { path: 'prospectos/tienda/:storeId/editar', element: requireRoles(PROSPECTOR, <ProspectorStoreEditPage />) },
      { path: 'prospectos/seguimientos', element: requireRoles(PROSPECTOR, <ProspectorWorkspacePage mode="followups" />) },
      { path: 'prospectos/historial', element: requireRoles(PROSPECTOR, <ProspectorWorkspacePage mode="history" />) },
      { path: 'visitas', element: requireRoles(PROSPECTOR, <ProspectorWorkspacePage mode="followups" />) },
      { path: 'inventario', element: requireRoles(INVENTORY_ROLES, <InventoryEntry />) },
      { path: 'inventario/:id', element: requireRoles(['Administrador', 'Vendedor', 'Prospector', 'Socio'], <InventoryDetailPage />) },
      { path: 'liquidaciones', element: requireRoles(ADMIN_SUPERVISOR, <RouteReceptionPage />) },
      { path: 'liquidaciones/:routeClosureId', element: requireRoles(ADMIN_SUPERVISOR, <RouteReceptionDetailPage />) },
      { path: 'cierre', element: <Navigate to="/liquidaciones" replace /> },
      { path: 'recepcion', element: <Navigate to="/liquidaciones" replace /> },
      { path: 'recepcion/:routeClosureId', element: <Navigate to="/liquidaciones" replace /> },
      { path: 'sync', element: requireRoles(SYNC_ROLES, <SyncPage />) },
      { path: 'limpieza-local-day1', element: requireRoles(LOCAL_RESET_ROLES, <Day1LocalResetPage />) },
      { path: 'monitoreo', element: requireRoles(ADMIN_SUPERVISOR, <OperationalMonitorPage />) },
      { path: 'reprogramaciones', element: requireRoles(['Administrador','Supervisor','Prospector'], <RecoveriesPage />) },
      { path: 'monitoreo/:workerId', element: requireRoles(ADMIN_SUPERVISOR, <OperationalMonitorPage />) },
      { path: 'vendedores', element: requireRoles(ADMIN_SUPERVISOR, <SellersPage />) },
      { path: 'alertas', element: requireRoles(ADMIN_SUPERVISOR, <AlertsPage />) },
      { path: 'productos', element: requireRoles(ADMIN, <ProductsPage />) },
      { path: 'planeacion', element: requireRoles(ADMIN_SUPERVISOR, <PlanningPage />) },
      { path: 'productos/nuevo', element: requireRoles(ADMIN, <ProductCreatePage />) },
      { path: 'productos/:id', element: requireRoles(ADMIN, <ProductViewPage />) },
      { path: 'productos/:id/editar', element: requireRoles(ADMIN, <ProductEditPage />) },
      { path: 'socios', element: requireRoles(ADMIN, <PartnersPage />) },
      { path: 'socio', element: requireRoles(SOCIO, <PartnerDashboardPage />) },
      { path: 'socio/productos', element: requireRoles(SOCIO, <PartnerProductsPage />) },
      { path: 'socio/inventario', element: requireRoles(SOCIO, <PartnerInventoryPage />) },
      { path: 'socio/liquidaciones', element: requireRoles(SOCIO, <PartnerSettlementsPage />) },
      { path: 'tiendas', element: requireRoles(ADMIN_SOCIO, <StoresPage />) },
      { path: 'mapa-comercial', element: requireRoles(COMMERCIAL_MAP_ROLES, <CommercialMapPage />) },
      { path: 'solicitudes-cesion', element: requireRoles(ADMIN_SOCIO, <StoreTransferRequestsPage />) },
      { path: 'integridad-multioperador', element: requireRoles(ADMIN_SOCIO, <MultiOperatorIntegrityPage />) },
      { path: 'rutas', element: requireRoles(ADMIN_SUPERVISOR, <RoutesPage />) },
      { path: 'asignaciones-ruta', element: requireRoles(ADMIN, <AdminRouteAssignmentsPage />) },
      { path: 'prospectistas', element: requireRoles(ADMIN, <ProspectistManagementPage />) },
      { path: 'permisos-edicion-tiendas', element: requireRoles(ADMIN_SUPERVISOR, <StoreEditPermissionRequestsPage />) },
      { path: 'carga', element: requireRoles(ADMIN, <RouteLoadPlanningPage />) },
      { path: 'ventas', element: requireRoles(ADMIN, <LegacySalesRedirect />) },
      { path: 'cambios', element: requireRoles(ADMIN, <ChangesPage />) },
      { path: 'produccion', element: requireRoles(PRODUCTION_ROLES, <ProductionPage />) },
      { path: 'equipo', element: requireRoles(ADMIN_SUPERVISOR, <TeamPage />) },
      { path: 'equipo/produccion', element: requireRoles(ADMIN_SUPERVISOR, <StaffAdmin mode="team" />) },
      { path: 'equipo-produccion', element: requireRoles(ADMIN_SUPERVISOR, <LegacyProductionTeamRedirect />) },
      { path: 'produccion/anteriores', element: requireRoles(ADMIN, <ProductionLegacyPage />) },
      { path: 'produccion/insumos', element: requireRoles(ADMIN_PRODUCCION, <StaffWorkspace view="stock" />) },
      { path: 'produccion/historial', element: requireRoles(ADMIN_PRODUCCION, <StaffWorkspace view="history" />) },
      { path: 'produccion/pagos', element: requireRoles(ADMIN_PRODUCCION, <StaffWorkspace view="pay" />) },
      { path: 'produccion/orden/:id', element: requireRoles(ADMIN_PRODUCCION, <StaffWorkspace view="detail" />) },
      { path: 'produccion/nueva', element: requireRoles(ADMIN, <ProductionCreatePage />) },
      { path: 'produccion/:id', element: requireRoles(ADMIN, <ProductionViewPage />) },
      { path: 'recetas', element: requireRoles(ADMIN_PRODUCCION, <RecipesPage />) },
      { path: 'recetas/nueva', element: requireRoles(ADMIN, <RecipeCreatePage />) },
      { path: 'recetas/:id', element: requireRoles(ADMIN_PRODUCCION, <RecipeDetailPage />) },
      { path: 'recetas/:id/editar', element: requireRoles(ADMIN, <RecipeEditPage />) },
      { path: 'compras', element: requireRoles(ADMIN, <PurchasesPage />) },
      { path: 'compras/nueva', element: requireRoles(ADMIN, <PurchaseCreatePage />) },
      { path: 'compras/:id', element: requireRoles(ADMIN, <PurchaseViewPage />) },
      { path: 'usuarios', element: requireRoles(ADMIN, <UsersPage />) },
      { path: 'reportes', element: requireRoles(ADMIN_SUPERVISOR, <ReportsPage />) },
      { path: 'configuracion', element: requireRoles(ADMIN, <SettingsPage />) },
    ],
  },
  { path: '/404', element: <NotFoundPage /> },
  { path: '*', element: <Navigate to="/404" replace /> },
]);
