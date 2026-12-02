const CACHE_VERSION = 'matca-erp-v2026-11-08-optimization-integrated-1';
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const BUILD_ASSETS = ["/assets/index-BXRALxK0.css","/assets/index-BAQS72A0.js","/assets/InventoryDetailPage-JE3rvhrj.js","/assets/InventoryPage-D6qJoivE.js","/assets/NotFoundPage-ClPc1EKf.js","/assets/RoleHomePage-BgwgamgO.js","/assets/ProductCreatePage-BLcbHEIt.js","/assets/ProductEditPage-DtVNS79I.js","/assets/ProductViewPage-CcXQW6tZ.js","/assets/PurchaseCreatePage-q85Hqgct.js","/assets/PurchasesPage-B-PuZ3xE.js","/assets/PurchaseViewPage-WJGtk7k-.js","/assets/ProductionCreatePage-xuALcsOE.js","/assets/ProductionPage-Bxp5zQhC.js","/assets/ProductionViewPage-CyfZABAl.js","/assets/RecipeCreatePage-Y9qN8bWq.js","/assets/RecipeDetailPage-DOPi_JO2.js","/assets/RecipeEditPage-BkvJxre6.js","/assets/RecipesPage-CtcM6YMy.js","/assets/RoutesPage-CnLNd4n0.js","/assets/ProductsPage-CG91XVRs.js","/assets/PlanningPage-BhyIK5EK.js","/assets/CommercialMapPage-Br1yPiqe.js","/assets/StoreTransferRequestsPage-AOyVsYEC.js","/assets/StoreEditPermissionRequestsPage-B6zqrbW9.js","/assets/ProspectorStoreEditPage-DOMegX2d.js","/assets/MultiOperatorIntegrityPage-D0sxtYnU.js","/assets/StoresPage-BDgsRCZM.js","/assets/VisitPage-M-dUueEe.js","/assets/OperationPage-ieYJkub5.js","/assets/RouteExecutionPage-DMf_vJun.js","/assets/RouteClosurePage-mIc1bfG5.js","/assets/RouteLoadPlanningPage-CbYVn9Ol.js","/assets/RouteReceptionPage-BDYPVq9y.js","/assets/RouteReceptionDetailPage-DfButywl.js","/assets/AdminRouteAssignmentsPage-BSDBJa0M.js","/assets/UsersPage-VdKSsl0_.js","/assets/SyncPage-CQcR62Xd.js","/assets/Day1LocalResetPage-BEqHQfgx.js","/assets/ProspectorWorkspacePage-CD3fe8x8.js","/assets/ProspectistManagementPage-BAXPKi-o.js","/assets/PartnersPage-Cm0f85mr.js","/assets/PartnerDashboardPage-BDfFizca.js","/assets/PartnerInventoryPage-DAOpe_cz.js","/assets/PartnerSettlementsPage-DiF_yj5s.js","/assets/PartnerProductsPage-CeopUodP.js","/assets/ReportsPage-Cazb8J6E.js","/assets/OperationalOverviewPages-DQbaSo08.js","/assets/OperationalMonitorPage-BDAjTsIm.js","/assets/SettingsPage-Bd53pLBT.js","/assets/StaffWorkspace-kEnu6mBO.js","/assets/StaffAdmin-BZmcAIA5.js","/assets/TeamPage-Cjwre5LF.js"];
const APP_SHELL = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  ...BUILD_ASSETS,
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(APP_SHELL)),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => {
        const previous = keys.filter(key => key.startsWith('matca-erp-') && key !== STATIC_CACHE);
        // Keep the preceding shell available to tabs that have not accepted the update.
        return Promise.all(previous.slice(0, -1).map(key => caches.delete(key)));
      })
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(networkFirstNavigation(request));
    return;
  }

  event.respondWith(cacheFirstStatic(request));
});

async function networkFirstNavigation(request) {
  const cache = await caches.open(STATIC_CACHE);

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(request, { cache: 'no-store', signal: controller.signal });
      if (!response.ok) throw new Error('Navigation unavailable');
      // Only installation replaces the offline shell, together with all its assets.
      return response;
    } finally { clearTimeout(timer); }
  } catch {
    return (await cache.match('/index.html')) || (await cache.match('/')) || Response.error();
  }
}

async function cacheFirstStatic(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await caches.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (response.ok) {
    await cache.put(request, response.clone());
  }
  return response;
}
