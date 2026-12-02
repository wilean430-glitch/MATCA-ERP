const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const applicationDirs = ['src', 'api', 'server', 'public'];
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
function walk(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) return [];
    return entry.isDirectory() ? walk(file) : [file];
  });
}
function snapshot(root, includeTools = true) {
  const files = applicationDirs.flatMap(dir => walk(path.join(root, dir)));
  const configs = ['package.json', 'package-lock.json', 'eslint.config.js', 'tsconfig.app.json', 'tsconfig.server.json', 'vite.config.ts', 'vercel.json', 'index.html', '.vercelignore'];
  if (includeTools) files.push(...walk(path.join(root, 'scripts')));
  // SQL snapshots are test inputs only; changing them invalidates old evidence.
  if (includeTools) files.push(...walk(path.join(root, 'supabase')));
  files.push(...configs.map(file => path.join(root, file)).filter(fs.existsSync));
  return Object.fromEntries([...new Set(files)].sort().map(file => [path.relative(root, file).replaceAll('\\', '/'), sha(fs.readFileSync(file))]));
}
function classify(name, content = '') {
  const tags = new Set(['regression']);
  if (/sync|queue|outbox|ack|projection/i.test(name)) tags.add('synchronization');
  if (/offline|cache|durability|persist|recovery|resume|fault|visit-start/i.test(name)) tags.add('offline');
  if (/route|itinerary|journey|prospect|denue|gps/i.test(name)) tags.add('routes');
  if (/production|planning|recipe/i.test(name)) tags.add('production');
  if (/sale|payment|paid|liquidation|closure|changes|visit/i.test(name)) tags.add('sales');
  if (/typecheck|build|tooling/i.test(name)) tags.add('build-types');
  if (/PGlite|fake-indexeddb|makeDb|chromium|playwright|\.transaction\(/.test(content) || /postgres|browser|durability|-db\./.test(name)) tags.add('integration');
  else tags.add('unit');
  return [...tags];
}
function evaluate(results, unchanged) {
  const critical = results.filter(r => r.critical);
  return unchanged && critical.length > 0 && critical.every(r => r.status === 'passed');
}
function assertReady(root, reportFile = path.join(root, 'outputs/quality/report.json')) {
  const report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
  if (report.candidate !== fs.realpathSync(root)) throw Error('Quality report belongs to another candidate');
  if (!evaluate(report.results, report.sourceUnchanged) || report.automatedGate !== 'passed') throw Error('Quality gate blocked: failed, missing or pending critical checks');
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'scripts/quality-manifest.json')));
  for (const item of manifest.checks.filter(c => c.critical)) {
    const matches = report.results.filter(r => r.id === item.id);
    if (matches.length !== 1 || matches[0].status !== 'passed') throw Error('Missing critical evidence: ' + item.id);
  }
  if (JSON.stringify(report.sourceHashes) !== JSON.stringify(snapshot(root))) throw Error('Candidate changed after verification; run npm run verify again');
  return { automatedGate: 'passed', publicationAuthorized: false, deviceValidation: report.deviceValidation, runId: report.runId };
}
module.exports = { walk, sha, snapshot, classify, evaluate, assertReady, applicationDirs };
