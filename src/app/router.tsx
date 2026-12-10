import { RouteErrorBoundary } from '@/app/RouteErrorBoundary';
import { RecoveriesPage } from '@/features/recovery/RecoveryBoard';
import { JourneyLifecycleReview } from '@/features/journeys/JourneyLifecycleReview';
import { localReviewEnabled, ReviewChangesPage } from '@/features/review/ReviewChanges';
import type { ReactElement } from 'react';
import { deferredPage } from '@/app/deferredPage';
import { createBrowserRouter, Navigate, useLocation } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { AuthGuard } from '@/features/auth/AuthGuard';
import { RequireRole } from '@/features/auth/RequireRole';
import { LoginPage } from '@/pages/LoginPage';
import type { AppRole } from '@/config/roles';
import { useAuth } from '@/app/providers/AuthProvider';

const InventoryDetailPage = deferredPage(() => import('@/pages/InventoryDetailPage').then(module => ({ default: module.InventoryDetailPage })));
const InventoryPage = deferredPage(() => import('@/pages/InventoryPage').then(module => ({ default: module.InventoryPage })));
const NotFoundPage = deferredPage(() => import('@/pages/NotFoundPage').then(module => ({ default: module.NotFoundPage })));
const RoleHomePage = deferredPage(() => import('@/pages/RoleHomePage').then(module => ({ default: module.RoleHomePage })));
const ProductCreatePage = deferredPage(() => import('@/pages/ProductCreatePage').then(module => ({ default: module.ProductCreatePage })));
const ProductEditPage = deferredPage(() => import('@/pages/ProductEditPage').then(module => ({ default: module.ProductEditPage })));
const ProductViewPage = deferredPage(() => import('@/pages/ProductViewPage').then(module => ({ default: module.ProductViewPage })));
const PurchaseCreatePage = deferredPage(() => import('@/pages/PurchaseCreatePage').then(module => ({ default: module.PurchaseCreatePage })));
const PurchasesPage = deferredPage(() => import('@/pages/PurchasesPage').then(module => ({ default: module.PurchasesPage })));
const PurchaseViewPage = deferredPage(() => import('@/pages/PurchaseViewPage').then(module => ({ default: module.PurchaseViewPage })));
const ProductionCreatePage = deferredPage(() => import('@/pages/ProductionCreatePage').then(module => ({ default: module.ProductionCreatePage })));
const ProductionLegacyPage = deferredPage(() => import('@/pages/ProductionPage').then(module => ({ default: module.ProductionLegacyPage })));
const ProductionPage = deferredPage(() => import('@/pages/ProductionPage').then(module => ({ default: module.ProductionPage })));
const ProductionViewPage = deferredPage(() => import('@/pages/ProductionViewPage').then(module => ({ default: module.ProductionViewPage })));
const RecipeCreatePage = deferredPage(() => import('@/pages/RecipeCreatePage'));
const RecipeDetailPage = deferredPage(() => import('@/pages/RecipeDetailPage'));
const RecipeEditPage = deferredPage(() => import('@/pages/RecipeEditPage'));
const RecipesPage = deferredPage(() => import('@/pages/RecipesPage'));
const RoutesPage = deferredPage(() => import('@/pages/RoutesPage').then(module => ({ default: module.RoutesPage })));
const ProductsPage = deferredPage(() => import('@/pages/ProductsPage').then(module => ({ default: module.ProductsPage })));
const PlanningPage = deferredPage(() => import('@/pages/PlanningPage').then(module => ({ default: module.PlanningPage })));
const DenuePage = deferredPage(() => import('@/pages/DenuePage').then(m => ({default:m.DenuePage})));
const CommercialMapPage = deferredPage(() => import('@/pages/CommercialMapPage').then(module => ({ default: module.CommercialMapPage })));
const StoreTransferRequestsPage = deferredPage(() => import('@/pages/StoreTransferRequestsPage').then(module => ({ default: module.StoreTransferRequestsPage })));
const StoreEditPermissionRequestsPage = deferredPage(() => import('@/pages/StoreEditPermissionRequestsPage').then(module => ({ default: module.StoreEditPermissionRequestsPage })));
const ProspectorStoreEditPage = deferredPage(() => import('@/pages/ProspectorStoreEditPage').then(module => ({ default: module.ProspectorStoreEditPage })));
const MultiOperatorIntegrityPage = deferredPage(() => import('@/pages/MultiOperatorIntegrityPage').then(module => ({ default: module.MultiOperatorIntegrityPage })));
const AdminItineraryPage = deferredPage(() => import('@/pages/AdminItineraryPage').then(module => ({ default: module.AdminItineraryPage })));
const StoresPage = deferredPage(() => import('@/pages/StoresPage').then(module => ({ default: module.StoresPage })));
const VisitPage = deferredPage(() => import('@/pages/VisitPage').then(module => ({ default: module.VisitPage })));
const VisitReviewsPage = deferredPage(() => import('@/features/visits/VisitReviewPanel').then(module => ({default:module.VisitReviewsPage})));
const OperationPage = deferredPage(() => import('@/pages/OperationPage').then(module => ({ default: module.OperationPage })));
const RouteExecutionPage = deferredPage(() => import('@/pages/RouteExecutionPage').then(module => ({ default: module.RouteExecutionPage })));
const RouteCombinationAdmin = deferredPage(() => import('@/features/routes/combinations/RouteCombinationAdmin').then(module => ({ default: module.RouteCombinationAdmin })));
const RouteClosurePage = deferredPage(() => import('@/pages/RouteClosurePage').then(module => ({ default: module.RouteClosurePage })));
const RouteLoadPlanningPage = deferredPage(() => import('@/features/loads/DeliveryPlanningPage').then(module => ({ default: module.DeliveryPlanningPage })));
const RouteReceptionPage = deferredPage(() => import('@/pages/RouteReceptionPage').then(module => ({ default: module.RouteReceptionPage })));
const RouteReceptionDetailPage = deferredPage(() => import('@/pages/RouteReceptionDetailPage').then(module => ({ default: module.RouteReceptionDetailPage })));
const AdminRouteAssignmentsPage = deferredPage(() => import('@/pages/AdminRouteAssignmentsPage').then(module => ({ default: module.AdminRouteAssignmentsPage })));
const UsersPage = deferredPage(() => import('@/pages/UsersPage').then(module => ({ default: module.UsersPage })));
const SyncPage = deferredPage(() => import('@/pages/SyncPage').then(module => ({ default: module.SyncPage })));
const Day1LocalResetPage = deferredPage(() => import('@/pages/Day1LocalResetPage').then(module => ({ default: module.Day1LocalResetPage })));
const ProspectorWorkspacePage = deferredPage(() => import('@/pages/ProspectorWorkspacePage').then(module => ({ default: module.ProspectorWorkspacePage })));
const ProspectistManagementPage = deferredPage(() => import('@/pages/ProspectistManagementPage').then(module => ({ default: module.ProspectistManagementPage })));
const PartnersPage = deferredPage(() => import('@/pages/PartnersPage').then(module => ({ default: module.PartnersPage })));
const PartnerDashboardPage = deferredPage(() => import('@/pages/PartnerDashboardPage').then(module => ({ default: module.PartnerDashboardPage })));
const PartnerInventoryPage = deferredPage(() => import('@/pages/PartnerInventoryPage').then(module => ({ default: module.PartnerInventoryPage })));
const PartnerSettlementsPage = deferredPage(() => import('@/pages/PartnerSettlementsPage').then(module => ({ default: module.PartnerSettlementsPage })));
const PartnerProductsPage = deferredPage(() => import('@/pages/PartnerProductsPage').then(module => ({ default: module.PartnerProductsPage })));
const ReportsPage = deferredPage(() => import('@/pages/ReportsPage').then(module => ({ default: module.ReportsPage })));
const AlertsPage = deferredPage(() => import('@/pages/OperationalOverviewPages').then(module => ({ default: module.AlertsPage })));
const SellersPage = deferredPage(() => import('@/pages/OperationalOverviewPages').then(module => ({ default: module.SellersPage })));
const OperationalMonitorPage = deferredPage(() => import('@/pages/OperationalMonitorPage').then(module => ({ default: module.OperationalMonitorPage })));
const SettingsPage = deferredPage(() => import('@/pages/SettingsPage').then(module => ({ default: module.SettingsPage })));
const StaffWorkspace = deferredPage(() => import('@/features/production/StaffWorkspace').then(module => ({ default: module.StaffWorkspace })));
const ConnectedProductionPage = deferredPage(() => import('@/features/production/connected/ConnectedProduction').then(module => ({ default: module.ConnectedProductionPage })));
const StaffAdmin = deferredPage(() => import('@/features/production/StaffAdmin').then(module => ({ default: module.StaffAdmin })));
const TeamPage = deferredPage(() => import('@/pages/TeamPage').then(module => ({ default: module.TeamPage })));

const requireRoles = (allow: AppRole[], element: ReactElement) => (
  <RequireRole allow={allow}>{element}</RequireRole>
);

const ADMIN: AppRole[] = ['Administrador'];
const ADMIN_SUPERVISOR: AppRole[] = ['Administrador', 'Supervisor'];
const ADMIN_PRODUCCION: AppRole[] = ['Administrador', 'Produccion'];
const PRODUCTION_ROLES: AppRole[] = ['Administrador', 'Supervisor', 'Produccion'];
function LegacyProductionTeamRedirect() {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  const target = new URLSearchParams({ group: 'Produccion' });
  if (params.get('worker')) { target.set('person', params.get('worker')!); target.set('section', params.get('tab') === 'payments' ? 'pagos' : 'area'); }
  return <Navigate to={`/equipo${params.get('tab') === 'payments' ? '/pagos' : ''}?${target}`} replace />;
}
function LegacyCommissionsRedirect() {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  if (params.get('view') === 'operacion') return <ProspectistManagementPage />;
  params.delete('view'); params.set('section', 'comisiones');
  return <Navigate to={`/equipo/pagos?${params}`} replace />;
}
function InventoryEntry() {
  const { roles } = useAuth();
  return roles.includes('Produccion') && !roles.includes('Administrador') ? <ConnectedProductionPage view="stock" /> : <InventoryPage />;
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
      { path: 'reprogramaciones', element: requireRoles(['Administrador','Supervisor','Prospector'], <RecoveriesPage />) },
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
      { path: 'mi-recorrido', element: requireRoles(ADMIN, <AdminItineraryPage />) },
      {path:'mapa-comercial/clientes-nuevos',element:requireRoles(ADMIN_SUPERVISOR,<DenuePage />)},
      {path:'recorridos-extra',element:requireRoles(['Administrador','Supervisor','Vendedor','Prospector'],<DenuePage />)},
      { path: 'mapa-comercial', element: requireRoles(COMMERCIAL_MAP_ROLES, <CommercialMapPage />) },
      { path: 'solicitudes-cesion', element: requireRoles(ADMIN_SOCIO, <StoreTransferRequestsPage />) },
      { path: 'integridad-multioperador', element: requireRoles(ADMIN_SOCIO, <MultiOperatorIntegrityPage />) },
      { path: 'visitas/antiguas', element: requireRoles(ADMIN_SUPERVISOR, <VisitReviewsPage />) },
      { path: 'rutas', element: requireRoles(ADMIN_SUPERVISOR, <RoutesPage />) },
      { path: 'rutas/combinar', element: requireRoles(ADMIN_SUPERVISOR, <RouteCombinationAdmin />) },
      { path: 'asignaciones-ruta', element: requireRoles(ADMIN, <Navigate to="/rutas" replace />) },
      { path: 'prospectistas', element: requireRoles(ADMIN, <LegacyCommissionsRedirect />) },
      { path: 'permisos-edicion-tiendas', element: requireRoles(ADMIN_SUPERVISOR, <StoreEditPermissionRequestsPage />) },
      { path: 'carga', element: requireRoles(ADMIN_SUPERVISOR, <RouteLoadPlanningPage />) },
      { path: 'ventas', element: requireRoles(ADMIN, <Navigate to="/reportes?view=ventas" replace />) },
      { path: 'cambios', element: requireRoles(ADMIN, <Navigate to="/reportes?view=cambios" replace />) },
      { path: 'produccion', element: requireRoles(PRODUCTION_ROLES, <ProductionPage />) },
      { path: 'produccion/pedido/:id', element: requireRoles(PRODUCTION_ROLES, <ConnectedProductionPage />) },
      { path: 'equipo', element: requireRoles(ADMIN_SUPERVISOR, <TeamPage />) },
      { path: 'equipo/pagos', element: requireRoles(ADMIN, <TeamPage view="payments" />) },
      { path: 'equipo/produccion', element: requireRoles(ADMIN_SUPERVISOR, <LegacyProductionTeamRedirect />) },
      { path: 'equipo-produccion', element: requireRoles(ADMIN_SUPERVISOR, <LegacyProductionTeamRedirect />) },
      { path: 'produccion/anteriores', element: requireRoles(ADMIN, <ProductionLegacyPage />) },
      { path: 'produccion/insumos', element: requireRoles(ADMIN_PRODUCCION, <ConnectedProductionPage view="stock" />) },
      { path: 'produccion/historial', element: requireRoles(ADMIN_PRODUCCION, <ConnectedProductionPage view="history" />) },
      { path: 'produccion/pagos', element: requireRoles(ADMIN_PRODUCCION, <StaffWorkspace view="pay" />) },
      { path: 'produccion/orden/:id', element: requireRoles(ADMIN_PRODUCCION, <StaffWorkspace view="detail" />) },
      { path: 'produccion/nueva', element: requireRoles(ADMIN, <Navigate to="/planeacion" replace />) },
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
].map(route => ({ ...route, errorElement: <RouteErrorBoundary /> })));
