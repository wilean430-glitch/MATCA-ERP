const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = fs.realpathSync(path.resolve(__dirname, '..'));
const suites = require('./regression-suites.json');
if (new Set(suites).size !== suites.length) throw Error('Duplicate regression suite');
if (process.argv.includes('--list')) { console.log(JSON.stringify(suites)); process.exit(0); }
const selected = process.argv[2] ? suites.filter(suite => suite === process.argv[2]) : suites;
if (!selected.length) throw Error('Suite is not registered');
const hashes = () => Object.fromEntries(['src', 'api', 'server', 'public'].flatMap(directory => {
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(file) : [[path.relative(root, file).replaceAll('\\', '/'), crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')]];
  });
  return walk(path.join(root, directory));
}));
const before = hashes(), results = [];
fs.mkdirSync(path.join(root, 'outputs/verification'), { recursive: true });
for (const suite of selected) {
  const started = Date.now();
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/SUPABASE|VERCEL|TOKEN|SECRET|API_KEY|MATCA_/.test(key.toUpperCase())));
  env.MATCA_TEST_ROOT = root;
  env.NODE_OPTIONS = `--require ${JSON.stringify(path.join(root, 'scripts/test-source-guard.cjs'))}`;
  const result = spawnSync(process.execPath, ['scripts/' + suite], { cwd: root, env, encoding: 'utf8', timeout: suite === 'test-pull-sync-delta-postgres.cjs' ? 180000 : 60000, maxBuffer: 2 * 1024 * 1024 });
  const output = (result.stdout || '') + (result.stderr || '') + (result.error?.message || '');
  fs.writeFileSync(path.join(root, 'outputs/verification', suite + '.log'), output);
  results.push({ suite, passed: result.status === 0, exitCode: result.status, elapsedMs: Date.now() - started });
  console.log(`${result.status === 0 ? 'PASS' : 'FAIL'} ${suite} (${Date.now() - started} ms)`);
}
const unchanged = JSON.stringify(before) === JSON.stringify(hashes());
const report = { candidate: root, baseline: require('../audit-baseline.json').release, verifiedAt: new Date().toISOString(), sourceUnchangedDuringTests: unchanged, sourceHashes: before, passed: unchanged && results.every(r => r.passed), results };
fs.writeFileSync(path.join(root, 'outputs/verification/regressions.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ passed: results.filter(r => r.passed).length, failed: results.filter(r => !r.passed).length, sourceUnchanged: unchanged, candidate: root }));
process.exitCode = report.passed ? 0 : 1;
