// Loaded before every registered test, including child Node processes.
// Tests may read fixtures, but never another copy of operational source or a live API.
const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const candidate = fs.realpathSync(process.env.MATCA_TEST_ROOT || path.resolve(__dirname, '..'));
// Install the browser database before any test imports Dexie.
require('fake-indexeddb/auto');
if (fs.realpathSync(process.cwd()) !== candidate) throw Error('Test cwd differs from reviewed candidate');
const inside = (base, value) => value === base || value.startsWith(base + path.sep);
function check(file) {
  if (typeof file !== 'string' && !(file instanceof URL) && !Buffer.isBuffer(file)) return;
  const absolute = path.resolve(file instanceof URL ? fileURLToPath(file) : String(file));
  const parts = absolute.split(path.sep);
  if (!parts.some(part => ['src', 'api', 'server', 'public'].includes(part))) return;
  if (parts.includes('node_modules')) return;
  const resolved = fs.existsSync(absolute) ? fs.realpathSync(absolute) : absolute;
  if (!inside(candidate, resolved)) throw Error('Test tried reading source outside candidate: ' + absolute);
  // Fail old stage paths inside the candidate too; never fall back silently.
  const relative = path.relative(candidate, resolved).split(path.sep);
  if (relative[0] === 'work') throw Error('Test points at an old work copy: ' + relative.join('/'));
}
for (const name of ['readFileSync', 'readFile', 'createReadStream']) {
  const original = fs[name];
  fs[name] = function(file, ...args) { check(file); return original.call(this, file, ...args); };
}
const read = fs.promises.readFile;
fs.promises.readFile = function(file, ...args) { check(file); return read.call(this, file, ...args); };
const deny = () => { throw Error('Live network forbidden in isolated regression tests'); };
globalThis.fetch = deny;
for (const moduleName of ['node:http', 'node:https']) {
  const network = require(moduleName);
  network.request = deny;
  network.get = deny;
}
module.exports = { candidate, check };
