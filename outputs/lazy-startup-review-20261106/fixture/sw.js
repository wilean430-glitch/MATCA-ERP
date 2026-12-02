const CACHE_VERSION = 'matca-erp-v2026-11-06-startup-review-1';
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const BUILD_ASSETS = ["/assets/index-0uiTpVKM.css","/assets/index-lAm3Z6k4.js","/assets/InventoryDetailPage-CPtvjAIf.js","/assets/InventoryPage-Co9_uQh0.js","/assets/NotFoundPage-CaUcqlCp.js","/assets/RoleHomePage-Cp2f6X4X.js","/assets/ProductCreatePage-CF9Y7YZV.js","/assets/ProductEditPage-BvG6WXpq.js","/assets/ProductViewPage-Fd1abeDi.js","/assets/PurchaseCreatePage-BWgSE0pv.js","/assets/PurchasesPage-DunxsmH4.js","/assets/PurchaseViewPage-CP9p63DJ.js","/assets/ProductionCreatePage-CzISdnYL.js","/assets/ProductionPage-OfbyeR1M.js","/assets/ProductionViewPage-BqUcmnNF.js","/assets/RecipeCreatePage-Cm2Qe8hU.js","/assets/RecipeDetailPage-Cd11OIMS.js","/assets/RecipeEditPage-fR7FQqQ4.js","/assets/RecipesPage-CaPkBsQ3.js","/assets/RoutesPage-u2CuvcCv.js","/assets/ProductsPage-BSA0pr5u.js","/assets/PlanningPage-C58BRUcb.js","/assets/CommercialMapPage-oCfxAdbO.js","/assets/StoreTransferRequestsPage-DlUfvciY.js","/assets/StoreEditPermissionRequestsPage-Czz_Jdjo.js","/assets/ProspectorStoreEditPage-B4MH32Et.js","/assets/MultiOperatorIntegrityPage-XkfA-tFh.js","/assets/StoresPage-DGScBfFm.js","/assets/VisitPage-B8lpNUzk.js","/assets/OperationPage-DPjRbdkM.js","/assets/RouteExecutionPage-BrcXGS_R.js","/assets/RouteClosurePage-BjCjXQOi.js","/assets/RouteLoadPlanningPage-RUAvK_ZX.js","/assets/RouteReceptionPage-2lnWiNvM.js","/assets/RouteReceptionDetailPage-CNIn5kKe.js","/assets/AdminRouteAssignmentsPage-Bi6AcI7c.js","/assets/UsersPage-B6mCmeDZ.js","/assets/SyncPage-CHK9cW6R.js","/assets/Day1LocalResetPage-DddlU6AR.js","/assets/ProspectorWorkspacePage-C1IUBAgj.js","/assets/ProspectistManagementPage-BUSBM8c0.js","/assets/PartnersPage-D3Kouu5J.js","/assets/PartnerDashboardPage-v3Vrs_87.js","/assets/PartnerInventoryPage-CBmL3P1n.js","/assets/PartnerSettlementsPage-Cydovkzk.js","/assets/PartnerProductsPage-j0KXve1a.js","/assets/ReportsPage-B90DXDcY.js","/assets/OperationalOverviewPages-C2rZnewZ.js","/assets/OperationalMonitorPage-BoBmM9qQ.js","/assets/SettingsPage-CVNDOANz.js","/assets/StaffWorkspace-PIRFN_8w.js","/assets/StaffAdmin-BwN0lMgO.js","/assets/TeamPage-Oi2Ea_Pp.js"];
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
