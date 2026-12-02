const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const exportsObject = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/features/routes/routeMapModel.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: exportsObject });
const { routeMapStops, routeMapSegments } = exportsObject;
const location = (latitude, longitude, is_primary = true) => ({ latitude, longitude, is_primary });
const stores = [
  { id: 'a', name: 'Uno', code: 'A', store_locations: [location(10, 20)] },
  { id: 'b', name: 'Dos', code: 'B', store_locations: [location(null, 20)] },
  { id: 'c', name: 'Tres', code: 'C', store_locations: [location(0, 0)] },
  { id: 'd', name: 'Cuatro', code: 'D', store_locations: [location(12, 22)] },
];
const stops = ['d', 'c', 'b', 'a'].map(id => ({ id, store_id: id, sequence: id.charCodeAt(0) - 96, stores: null }));
const before = JSON.stringify({ stops, stores });
const result = routeMapStops(stops, stores);
assert.deepEqual(Array.from(result, stop => stop.number), [1, 2, 3, 4]);
assert.equal(result[1].position, null);
assert.deepEqual(JSON.parse(JSON.stringify(result[2].position)), [0, 0]);
assert.equal(routeMapSegments(result).length, 1, 'missing GPS must break the route line');
assert.equal(routeMapSegments(result)[0].length, 2);
assert.equal(JSON.stringify({ stops, stores }), before, 'visual map never mutates assignment order or locations');
for (const latitude of [NaN, Infinity, 91, -91, null, '20']) {
  assert.equal(routeMapStops([stops[3]], [{ ...stores[0], store_locations: [location(latitude, 20)] }])[0].position, null);
}
assert.equal(routeMapStops([stops[3]], [{ ...stores[0], store_locations: [location(20, 181)] }])[0].position, null);
assert.equal(routeMapStops([{ ...stops[3], stores: stores[0] }], [])[0].name, 'Uno');
assert.equal(routeMapStops([], []).length, 0);
console.log('PASS: ordered preview, authoritative catalog GPS, missing/invalid coordinates, no invented line across missing stops and no data mutations.');
