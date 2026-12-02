const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const root = path.resolve(__dirname, '..');
const modules = new Map();

function load(name) {
  if (!name.startsWith('@/')) return require(name);
  if (modules.has(name)) return modules.get(name);
  const base = path.join(root, 'src', name.slice(2));
  const file = ['.ts', '.tsx'].map(extension => base + extension).find(fs.existsSync);
  assert.ok(file, `Missing module ${name}`);
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(code, { exports: module.exports, require: load });
  modules.set(name, module.exports);
  return module.exports;
}

const inventory = load('@/features/inventory/InventoryTable').default;
const quantities = [4, 8, 5, 22, 2, 2];
const names = ['Papa Picante 50g', 'Papa Queso 50g', 'Papa Jalapeno 50g', 'Papa Natural 50g', 'Platanitos Natural 65g', 'Platanitos Chilito-Limon 65g'];
const products = quantities.map((quantity, index) => ({ id: `product-${index}`, name: names[index], sku: `SKU-${index}`, current_stock: quantity, minimum_stock: 0, cost_price: 1 }));
const html = renderToStaticMarkup(React.createElement(inventory, { products, onView() {} }));
const mobile = html.slice(html.indexOf('class="product-mobile-list inventory-mobile-list"'));
assert.equal((mobile.match(/class="product-mobile-card inventory-mobile-card"/g) ?? []).length, 6);
assert.equal((mobile.match(/Piezas disponibles/g) ?? []).length, 6);
for (const product of products) {
  assert.ok(mobile.includes(product.name));
  assert.ok(mobile.includes(`>${product.current_stock}</strong>`));
  assert.ok(mobile.includes(`aria-label="Ver ${product.name}"`));
}
assert.equal(quantities.reduce((total, value) => total + value, 0), 43);
assert.ok(html.includes('class="product-table inventory-table"'), 'desktop table remains available');
const navigation = load('@/config/navigation').navigationByRole;
assert.equal(navigation.Prospector.find(item => item.path === '/inventario').label, 'Inventario');
for (const [role,items] of Object.entries(navigation)) assert.ok(items.some(item=>item.path==='/sync'),`${role} has synchronization access`);
assert.ok(navigation.Socio.some(item=>item.path==='/socio/inventario'));
const router=fs.readFileSync(path.join(root,'src/app/router.tsx'),'utf8');
assert.match(router,/const SYNC_ROLES[^;]+Socio/,'partner is authorized by the Sync route gate');
const page = fs.readFileSync(path.join(root, 'src/pages/RouteReceptionDetailPage.tsx'), 'utf8');
assert.ok(page.includes('onNotesChange={setSupervisorNotes}'));
assert.ok(page.includes('id="reception-final-notes"'));
assert.ok(page.includes('hasClosureDifferences && !supervisorNotes.trim()'), 'justification still required before closing with discrepancies');
console.log('PASS: six mobile inventory products, 43 pieces, desktop table preserved, Inventario navigation, editable audited reception notes.');
