const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../src/features/inventory/inventoryRefresh.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const loadedModule = { exports: {} };
vm.runInNewContext(compiled, { module: loadedModule, exports: loadedModule.exports, Promise, Map, Error, Boolean, String, Number });
const { explainInventoryError, refreshInventoryView } = loadedModule.exports;

const catalog = [
  { id: 'papa', name: 'Papa natural', current_stock: 999 },
  { id: 'platano', name: 'Platanito natural', current_stock: 999 },
];

async function run() {
  let rebuilds = 0;
  const failedRefresh = await refreshInventoryView({
    sellerView: true, sellerId: 'cicero', operatorId: 'matca', online: true,
    rebuildSellerInventory: async () => { rebuilds++; throw new Error('Tiempo de espera agotado'); },
    getProducts: async () => catalog,
    getSellerInventory: async () => [{ product_id: 'papa', quantity: 12 }],
  });
  assert.equal(rebuilds, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(failedRefresh.products)), [{ ...catalog[0], current_stock: 12 }]);
  assert.match(failedRefresh.warning, /conexión tardó demasiado/i);
  assert.equal(failedRefresh.inventoryUnconfirmed, false, 'cached stock remains visible while marked stale');

  const unknownBalance = await refreshInventoryView({
    sellerView: true, sellerId: 'cicero', operatorId: 'matca', online: true,
    rebuildSellerInventory: async () => { throw new Error('Sin permiso'); },
    getProducts: async () => catalog,
    getSellerInventory: async () => [],
  });
  assert.deepEqual(JSON.parse(JSON.stringify(unknownBalance.products)), []);
  assert.equal(unknownBalance.inventoryUnconfirmed, true, 'empty cache after failed refresh is not reported as zero stock');
  assert.match(unknownBalance.warning, /servidor no permitió/i);

  const missingBalance = await refreshInventoryView({
    sellerView: true, sellerId: 'cicero', operatorId: 'matca', online: true,
    rebuildSellerInventory: async () => 0,
    getProducts: async () => catalog,
    getSellerInventory: async () => [],
  });
  assert.equal(missingBalance.inventoryUnconfirmed, true, 'no records is different from a confirmed zero quantity');
  assert.match(missingBalance.warning, /no podemos confirmar que esté vacío/i);

  const confirmedZero = await refreshInventoryView({
    sellerView: true, sellerId: 'cicero', operatorId: 'matca', online: true,
    rebuildSellerInventory: async () => 1,
    getProducts: async () => catalog,
    getSellerInventory: async () => [{ product_id: 'papa', quantity: 0 }],
  });
  assert.equal(confirmedZero.products[0].current_stock, 0);
  assert.equal(confirmedZero.inventoryUnconfirmed, false, 'an explicit saved zero remains a confirmed zero');
  assert.equal(confirmedZero.warning, '');

  assert.equal(explainInventoryError(new Error('Failed to fetch')), 'No hubo respuesta de internet.');
  assert.equal(explainInventoryError(new Error('permission denied 42501')), 'El servidor no permitió leer el inventario.');

  let adminRebuilds = 0;
  const adminView = await refreshInventoryView({
    sellerView: false, sellerId: undefined, operatorId: 'matca', online: true,
    rebuildSellerInventory: async () => { adminRebuilds++; },
    getProducts: async () => catalog,
    getSellerInventory: async () => [],
  });
  assert.equal(adminRebuilds, 0, 'admin warehouse inventory does not use the seller ledger');
  assert.equal(adminView.products.length, 2);
  assert.equal(adminView.warning, '');

  console.log('PASS inventory refresh preserves cached stock, identifies unconfirmed empty cache, and isolates admin view');
}

run().catch(error => { console.error(error); process.exitCode = 1; });
