import type { Table } from 'dexie';
import { offlineDb } from '@/lib/offline/db';
import { MATCA_DATA_EPOCH } from '@/config/dataEpoch';
import { confirmCurrentDataEpoch } from '@/lib/offline/dataEpoch';
import { syncInitialOfflineData } from '@/lib/offline/initialDataSync';
import { getIsSyncRunning, setSyncProcessingPaused, startAutoSync } from '@/lib/offline/syncProcessor';
import { assertLocalResetSafe } from '@/lib/offline/localDataSafety';

const OPERATIONAL_LOCAL_TABLES = [
  'routeAssignments',
  'routeExecutions',
  'routeStops',
  'products',
  'visits',
  'sales',
  'saleItems',
  'payments',
  'changes',
  'changeItems',
  'inventory',
  'routeLoads',
  'routeLoadItems',
  'routeClosures',
  'routeClosureItems',
  'routeReceptions',
  'routeReceptionItems',
  'smartProductionOrders',
  'smartProductionOrderItems',
  'routeLoadProposals',
  'routeLoadProposalItems',
  'syncQueue',
] as const;

const REGENERATED_LOCAL_TABLES = ['stores'] as const;
const PRESERVED_LOCAL_TABLES = ['authProfiles'] as const;

const OPERATIONAL_LOCAL_STORAGE_KEYS = ['matca-production-orders', 'matca-recipes', 'matca-purchase-orders'] as const;

export type Day1LocalTableName =
  | (typeof OPERATIONAL_LOCAL_TABLES)[number]
  | (typeof REGENERATED_LOCAL_TABLES)[number]
  | (typeof PRESERVED_LOCAL_TABLES)[number];

export type Day1TableCount = {
  table: Day1LocalTableName;
  before: number;
  afterClear: number;
  afterBootstrap: number;
  classification: 'CONSERVAR' | 'LIMPIAR' | 'REGENERAR DESDE SERVIDOR';
};

export type Day1LocalResetResult = {
  databaseName: string;
  dexieVersion: number;
  tables: Day1TableCount[];
  removedLocalStorageKeys: string[];
  pwa: {
    serviceWorkerPresent: boolean;
    updateRequested: boolean;
    cacheNames: string[];
  };
  bootstrap: Awaited<ReturnType<typeof syncInitialOfflineData>>;
  confirmedDataEpoch: string;
};

export async function resetDay1LocalOperationalData(userId: string): Promise<Day1LocalResetResult> {
  if (!import.meta.env.DEV) throw new Error('La limpieza antigua fue retirada de produccion para proteger los datos. Revisa o descarga tu respaldo desde Sync.');
  if (!navigator.onLine) {
    throw new Error('Conectate a internet antes de restablecer los datos locales Day-1.');
  }

  setSyncProcessingPaused(true);

  try {
    await waitForSyncToStop();

    const before = await countTrackedTables();
    await clearOperationalTables();
    const afterClear = await countTrackedTables();
    const removedLocalStorageKeys = clearOperationalLocalStorage();
    const pwa = await inspectPwaState();
    const bootstrap = await syncInitialOfflineData(userId);
    const afterBootstrap = await countTrackedTables();
    validateSuccessfulReset(afterClear, afterBootstrap, bootstrap);
    confirmCurrentDataEpoch();
    setSyncProcessingPaused(false);
    startAutoSync();
    window.dispatchEvent(new CustomEvent('offline-sync-finished'));

    return {
      databaseName: offlineDb.name,
      dexieVersion: offlineDb.verno,
      tables: buildTableCounts(before, afterClear, afterBootstrap),
      removedLocalStorageKeys,
      pwa,
      bootstrap,
      confirmedDataEpoch: MATCA_DATA_EPOCH,
    };
  } catch (error) {
    setSyncProcessingPaused(true);
    window.dispatchEvent(new CustomEvent('offline-sync-finished'));
    throw error;
  }
}

export function getDay1LocalResetPlan() {
  return {
    databaseName: offlineDb.name,
    dexieVersion: offlineDb.verno,
    operationalTables: [...OPERATIONAL_LOCAL_TABLES],
    regeneratedTables: [...REGENERATED_LOCAL_TABLES],
    preservedTables: [...PRESERVED_LOCAL_TABLES],
    operationalLocalStorageKeys: [...OPERATIONAL_LOCAL_STORAGE_KEYS],
  };
}

async function waitForSyncToStop() {
  const startedAt = Date.now();
  while (getIsSyncRunning()) {
    if (Date.now() - startedAt > 10000) {
      throw new Error('No fue posible iniciar la limpieza porque la sincronizacion sigue en curso.');
    }
    await new Promise((resolve) => window.setTimeout(resolve, 250));
  }
}

async function clearOperationalTables() {
  await offlineDb.transaction('rw', offlineDb.tables, async () => {
    await assertLocalResetSafe();
    if (OPERATIONAL_LOCAL_STORAGE_KEYS.some(key => window.localStorage.getItem(key) !== null)) throw new Error('Hay documentos locales antiguos. Se conservaron para revision.');
    await offlineDb.syncQueue.clear();

    for (const tableName of OPERATIONAL_LOCAL_TABLES) {
      if (tableName === 'syncQueue') continue;
      await getTable(tableName).clear();
    }

    for (const tableName of REGENERATED_LOCAL_TABLES) {
      await getTable(tableName).clear();
    }
  });
}

async function countTrackedTables() {
  const entries = await Promise.all(
    [...PRESERVED_LOCAL_TABLES, ...REGENERATED_LOCAL_TABLES, ...OPERATIONAL_LOCAL_TABLES].map(
      async (tableName) => [tableName, await getTable(tableName).count()] as const,
    ),
  );
  return new Map<Day1LocalTableName, number>(entries);
}

function buildTableCounts(
  before: Map<Day1LocalTableName, number>,
  afterClear: Map<Day1LocalTableName, number>,
  afterBootstrap: Map<Day1LocalTableName, number>,
): Day1TableCount[] {
  return [...PRESERVED_LOCAL_TABLES, ...REGENERATED_LOCAL_TABLES, ...OPERATIONAL_LOCAL_TABLES].map((table) => ({
    table,
    before: before.get(table) ?? 0,
    afterClear: afterClear.get(table) ?? 0,
    afterBootstrap: afterBootstrap.get(table) ?? 0,
    classification: getTableClassification(table),
  }));
}

function getTableClassification(table: Day1LocalTableName): Day1TableCount['classification'] {
  if (table === 'stores') return 'REGENERAR DESDE SERVIDOR';
  if (table === 'authProfiles') return 'CONSERVAR';
  return 'LIMPIAR';
}

function validateSuccessfulReset(
  afterClear: Map<Day1LocalTableName, number>,
  afterBootstrap: Map<Day1LocalTableName, number>,
  bootstrap: Awaited<ReturnType<typeof syncInitialOfflineData>>,
) {
  if ((afterClear.get('syncQueue') ?? 0) !== 0 || (afterBootstrap.get('syncQueue') ?? 0) !== 0) {
    throw new Error('La cola de sincronizacion no quedo vacia. El dispositivo continua bloqueado.');
  }

  if ((afterClear.get('stores') ?? 0) !== 0) {
    throw new Error('No fue posible limpiar la copia local de tiendas antes del bootstrap.');
  }

  const bootstrapTables = new Map<Day1LocalTableName, number>([
    ['products', bootstrap.products],
    ['stores', bootstrap.stores],
    ['routeAssignments', bootstrap.routeAssignments],
    ['routeStops', bootstrap.routeStops],
    ['routeLoads', bootstrap.routeLoads],
    ['routeLoadItems', bootstrap.routeLoadItems],
    ['inventory', bootstrap.sellerInventory],
    ['routeClosures', bootstrap.routeClosures],
    ['routeClosureItems', bootstrap.routeClosureItems],
    ['smartProductionOrders', bootstrap.smartProductionOrders],
    ['smartProductionOrderItems', bootstrap.smartProductionOrderItems],
    ['routeLoadProposals', bootstrap.routeLoadProposals],
    ['routeLoadProposalItems', bootstrap.routeLoadProposalItems],
  ]);

  for (const [table, expectedCount] of bootstrapTables) {
    if ((afterBootstrap.get(table) ?? 0) !== expectedCount) {
      throw new Error(`La tabla local ${table} no coincide con el bootstrap. El dispositivo continua bloqueado.`);
    }
  }

  const tablesExpectedEmpty: Day1LocalTableName[] = [
    'routeExecutions',
    'visits',
    'sales',
    'saleItems',
    'payments',
    'changes',
    'changeItems',
    'routeReceptions',
    'routeReceptionItems',
  ];

  for (const table of tablesExpectedEmpty) {
    if ((afterBootstrap.get(table) ?? 0) !== 0) {
      throw new Error(`La tabla operativa ${table} no quedo limpia. El dispositivo continua bloqueado.`);
    }
  }
}

function clearOperationalLocalStorage() {
  if (typeof window === 'undefined') return [];

  const removed: string[] = [];
  for (const key of OPERATIONAL_LOCAL_STORAGE_KEYS) {
    if (window.localStorage.getItem(key) === null) continue;
    window.localStorage.removeItem(key);
    removed.push(key);
  }
  return removed;
}

async function inspectPwaState() {
  const cacheNames = 'caches' in window ? await window.caches.keys().catch(() => []) : [];
  const registration = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration().catch(() => null) : null;

  if (registration) {
    await registration.update().catch(() => undefined);
  }

  return {
    serviceWorkerPresent: Boolean(registration),
    updateRequested: Boolean(registration),
    cacheNames,
  };
}

function getTable(tableName: Day1LocalTableName): Table {
  return offlineDb.table(tableName);
}
