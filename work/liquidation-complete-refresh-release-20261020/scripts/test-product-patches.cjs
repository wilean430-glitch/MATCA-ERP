const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const root = path.resolve(__dirname, '..');
const original = { id: 'papa-natural', name: 'Papa Natural 50g', sku: 'PAP-NAT-50', current_stock: 37, cost_price: 8.5, sale_price: 13, owner_operator_id: 'matca', is_active: true, item_type: 'PRODUCTO_TERMINADO' };
let remote = { ...original }, cached = { ...original }, offline = false, emptyUpdate = false;
const writes = [], queued = [];
const supabase = { from(table) {
  assert.equal(table, 'products');
  let patch;
  return {
    update(value) { patch = value; return this; },
    select() { return this; }, eq() { return this; }, limit() { return this; }, single() { return this; },
    then(resolve, reject) { return Promise.resolve().then(() => {
      if (patch) writes.push(structuredClone(patch));
      if (offline) return { data: null, error: { message: 'Offline' } };
      if (!patch) return { data: { ...remote }, error: null };
      if (emptyUpdate) return { data: [], error: null };
      remote = { ...remote, ...patch };
      return { data: [{ ...remote }], error: null };
    }).then(resolve, reject); },
  };
} };
function compile(file, mocks = {}, globals = {}) {
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  vm.runInNewContext(code, { exports: module.exports, require: name => mocks[name] ?? require(name), console, ...globals });
  return module.exports;
}
const api = compile('src/domain/products/productsApi.ts', {
  '@/lib/supabase/client': { supabase },
  '@/lib/offline/localInventoryRepository': { cacheProducts: async rows => { cached = { ...rows[0] }; }, getCachedProducts: async () => [{ ...cached }],
    savePendingProduct: async (product, operation, payload) => { cached = { ...product }; queued.push({ operation, payload: structuredClone(payload) }); } },
  '@/lib/offline/sync-engine': { enqueueOfflineOperation: async row => queued.push(structuredClone(row)) },
  '@/lib/offline/offlineTypes': { createLocalId: () => 'unused-id' },
});
async function main() {
  await api.toggleProductActive(original.id, false);
  assert.deepEqual(Object.keys(writes.at(-1)).sort(), ['is_active', 'updated_at']);
  for (const field of ['name', 'sku', 'current_stock', 'cost_price', 'sale_price', 'owner_operator_id']) assert.equal(remote[field], original[field]);
  await api.updateProduct(original.id, { sale_price: 14 });
  assert.deepEqual(Object.keys(writes.at(-1)).sort(), ['sale_price', 'updated_at']);
  assert.equal(remote.is_active, false);
  assert.equal(remote.current_stock, 37);
  offline = true;
  await api.toggleProductActive(original.id, true);
  assert.equal(cached.name, original.name);
  assert.equal(cached.current_stock, 37);
  assert.equal(cached.sale_price, 14);
  assert.equal(queued.at(-1).operation, 'update');
  assert.deepEqual(Object.keys(queued.at(-1).payload).sort(), ['id', 'is_active', 'updated_at']);
  await assert.rejects(api.updateProduct(original.id, { name: '' }), /no pueden quedar vacios/);
  offline = false; emptyUpdate = true;
  await assert.rejects(api.toggleProductActive(original.id, false), /No se encontro/);
  const table = compile('src/features/products/ProductTable.tsx').default;
  const html = renderToStaticMarkup(React.createElement(table, { products: [original], onEdit() {}, onView() {}, onToggleActive() {}, busy: true }));
  assert.ok(html.includes('Inactivar Papa Natural 50g'));
  assert.ok(html.includes('disabled=""'));
  assert.ok(!html.includes('lucide-slash'));
  const page = fs.readFileSync(path.join(root, 'src/pages/ProductsPage.tsx'), 'utf8');
  assert.ok(!page.includes('window.confirm('));
  const dialog = compile('src/features/products/ProductStatusDialog.tsx').default;
  for (const active of [false, true]) {
    const markup = renderToStaticMarkup(React.createElement(dialog, { product: original, active, busy: false, error: null, onCancel() {}, onConfirm() {} }));
    assert.ok(markup.includes('<dialog'));
    assert.ok(markup.includes('aria-modal="true"'));
    assert.ok(markup.includes(original.name));
    assert.ok(markup.includes('37 piezas'));
    assert.ok(markup.includes('se conservan'));
    assert.ok(markup.includes(active ? 'is-activating' : 'is-inactivating'));
  }
  const busyMarkup = renderToStaticMarkup(React.createElement(dialog, { product: original, active: false, busy: true, error: 'Error de red', onCancel() {}, onConfirm() {} }));
  assert.ok(busyMarkup.includes('Guardando...'));
  assert.equal((busyMarkup.match(/disabled=""/g) ?? []).length, 3);
  assert.ok(busyMarkup.includes('role="alert"'));
  await testConfirmationWorkflow();
  console.log('PASS: partial updates preserve all product data; styled native dialog, activation/inactivation, cancel without writes, busy lock, error retry and confirm-only save.');
}

async function testConfirmationWorkflow() {
  const states = [[original], false];
  let index = 0, fail = false, release;
  const calls = [];
  const Table = () => null, Dialog = () => null;
  const hooks = { ...React, useEffect() {}, useMemo: fn => fn(), useState(initial) {
    const slot = index++;
    if (!(slot in states)) states[slot] = initial;
    return [states[slot], value => { states[slot] = typeof value === 'function' ? value(states[slot]) : value; }];
  } };
  const productsApi = {
    getProducts: async () => [original],
    toggleProductActive: async (id, active) => {
      calls.push({ id, active });
      if (fail) throw Error('No se pudo guardar');
      await new Promise(resolve => { release = resolve; });
    },
  };
  const page = compile('src/pages/ProductsPage.tsx', {
    react: hooks,
    'react-router-dom': { useNavigate: () => () => {}, useLocation: () => ({ pathname: '/productos', search: '', state: null }), useSearchParams: () => [new URLSearchParams(), () => {}] },
    '@/domain/products/productsApi': productsApi,
    '@/features/products/ProductTable': { default: Table },
    '@/features/products/ProductStatusDialog': { default: Dialog },
    '@/features/products/productTypes': compile('src/features/products/productTypes.ts'),
  }).ProductsPage;
  const render = () => { index = 0; return page(); };
  const find = (node, type) => {
    if (!node || typeof node !== 'object') return null;
    if (node.type === type) return node;
    for (const child of React.Children.toArray(node.props?.children)) {
      const found = find(child, type);
      if (found) return found;
    }
    return null;
  };
  let tree = render();
  find(tree, Table).props.onToggleActive(original.id, false);
  tree = render();
  assert.ok(find(tree, Dialog));
  assert.equal(calls.length, 0, 'opening confirmation does not update the product');
  find(tree, Dialog).props.onCancel();
  assert.equal(find(render(), Dialog), null);
  assert.equal(calls.length, 0, 'cancelling does not write');
  find(render(), Table).props.onToggleActive(original.id, false);
  fail = true;
  find(render(), Dialog).props.onConfirm();
  for (let i = 0; i < 5; i++) await Promise.resolve();
  assert.equal(find(render(), Dialog).props.error, 'No se pudo guardar');
  fail = false;
  find(render(), Dialog).props.onConfirm();
  tree = render();
  assert.equal(find(tree, Dialog).props.busy, true);
  find(tree, Dialog).props.onCancel();
  assert.ok(find(render(), Dialog), 'cannot dismiss while saving');
  find(render(), Dialog).props.onConfirm();
  assert.equal(calls.length, 2, 'repeat confirmation during save is ignored');
  release();
  for (let i = 0; i < 8; i++) await Promise.resolve();
  assert.equal(find(render(), Dialog), null, 'confirmation closes only after a successful save');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
