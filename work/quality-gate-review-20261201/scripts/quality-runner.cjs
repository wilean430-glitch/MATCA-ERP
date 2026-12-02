const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { snapshot, evaluate } = require('./quality-core.cjs');
const { inventory } = require('./inventory-tests.cjs');
const root = fs.realpathSync(path.resolve(__dirname, '..'));
const output = path.join(root, 'outputs/quality'), manifest = require('./quality-manifest.json');
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/SUPABASE|VERCEL|TOKEN|SECRET|API_KEY|MATCA_|NODE_OPTIONS|DATABASE|PGHOST|PGUSER|PGPASS|PGSERVICE|AUTH/i.test(key)));
env.MATCA_TEST_ROOT = root;
env.NODE_OPTIONS = '--require ' + JSON.stringify(path.join(root, 'scripts/test-source-guard.cjs'));
function command(check) {
  switch (check.tool) {
    case 'lint': return [path.join(path.dirname(require.resolve('eslint/package.json')), 'bin/eslint.js'), 'src', 'api', 'server'];
    case 'client-types': return [require.resolve('typescript/bin/tsc'), '-p', 'tsconfig.app.json', '--noEmit', '--incremental', 'false'];
    case 'server-types': return [require.resolve('typescript/bin/tsc'), '-p', 'tsconfig.server.json'];
    case 'build': return ['scripts/build-candidate.mjs'];
    default: return [check.file];
  }
}
function execute(check) {
  return new Promise(resolve => {
    const started = Date.now(), logFile = path.join(output, check.id + '.log');
    const stream = fs.createWriteStream(logFile); let child, timedOut = false, spawnError = null;
    const finish = code => stream.end(() => resolve({ id: check.id, critical: check.critical, categories: check.categories,
      file: check.file ?? null, tool: check.tool ?? null, status: !timedOut && !spawnError && code === 0 ? 'passed' : 'failed', exitCode: code,
      elapsedMs: Date.now() - started, timedOut, error: spawnError?.message ?? (timedOut ? 'Execution deadline exceeded' : code !== 0 ? 'See log for failure details' : null),
      log: path.relative(root, logFile).replaceAll('\\', '/') }));
    try { child = spawn(process.execPath, command(check), { cwd: root, env: { ...env, ...(check.env ?? {}) }, shell: false, windowsHide: true, stdio: ['ignore','pipe','pipe'] }); }
    catch (error) { spawnError = error; stream.write(String(error)); finish(null); return; }
    child.stdout.pipe(stream, { end: false }); child.stderr.pipe(stream, { end: false });
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, check.timeoutMs ?? 90000);
    child.once('error', error => { spawnError = error; stream.write(String(error)); });
    child.once('close', code => { clearTimeout(timer); finish(code); });
  });
}
async function run() {
  fs.mkdirSync(output, { recursive: true });
  if (new Set(manifest.checks.map(c => c.id)).size !== manifest.checks.length) throw Error('Duplicate quality check ids');
  const started = Date.now(), before = snapshot(root), runId = crypto.randomUUID(), catalog = inventory(root);
  fs.writeFileSync(path.join(output, 'inventory.json'), JSON.stringify(catalog, null, 2));
  const results = manifest.checks.map(c => ({ id: c.id, critical: c.critical, categories: c.categories, file: c.file ?? null, status: 'pending', elapsedMs: 0 }));
  const writeReport = complete => {
    const unchanged = JSON.stringify(before) === JSON.stringify(snapshot(root));
    const counts = Object.fromEntries(['passed','failed','pending','omitted'].map(status => [status, results.filter(r => r.status === status).length]));
    const report = { schemaVersion: 1, runId, candidate: root, baselineRelease: '2026.12.01-visit.start.1', complete,
      startedAt: new Date(started).toISOString(), elapsedMs: Date.now() - started, sourceUnchanged: unchanged, sourceHashes: before,
      automatedGate: complete && evaluate(results, unchanged) ? 'passed' : complete ? 'failed' : 'pending',
      deviceValidation: 'pending — no full working day certified by this command', readyForPublication: false,
      publication: 'Not authorized in this task; automated success does not certify a real device', counts, results,
      unregisteredInventoryFiles: catalog.entries.filter(e => !e.checkId).length, inventory: 'outputs/quality/inventory.json' };
    fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); return report;
  };
  writeReport(false);
  for (let i = 0; i < manifest.checks.length; i++) {
    const check = manifest.checks[i];
    if (check.file && !fs.existsSync(path.join(root, check.file))) results[i] = { ...results[i], status: 'pending', error: 'Registered file missing; critical evidence unavailable' };
    else results[i] = await execute(check);
    console.log(`${results[i].status.toUpperCase()} ${check.id} (${results[i].elapsedMs} ms)`); writeReport(false);
  }
  const report = writeReport(true), rows = results.map(r => `| ${r.id} | ${r.status} | ${r.elapsedMs} | ${r.file ?? r.tool ?? ''} |`).join('\n');
  for (const entry of catalog.entries) {
    if (entry.checkId) entry.executionResults = results.filter(r => r.file && path.relative(path.resolve(root,'../..'),path.resolve(root,r.file)).replaceAll('\\','/') === entry.file).map(r => ({id:r.id,status:r.status,log:r.log}));
  }
  catalog.runId = runId;
  fs.writeFileSync(path.join(output, 'inventory.json'), JSON.stringify(catalog, null, 2));
  fs.writeFileSync(path.join(output, 'REPORT.md'), `# Quality verification\n\nCandidate: ${root}\n\nAutomated gate: **${report.automatedGate}**. No publication authorized. Device validation: pending.\n\nElapsed: ${report.elapsedMs} ms. Source unchanged: ${report.sourceUnchanged}.\n\n${JSON.stringify(report.counts)}\n\n| Check | Result | Milliseconds | File/tool |\n|---|---|---:|---|\n${rows}\n\nUnregistered inventory entries are not counted as passed; see inventory.json.\n`);
  console.log(JSON.stringify({ automatedGate: report.automatedGate, counts: report.counts, elapsedMs: report.elapsedMs, report: path.join(output, 'REPORT.md') }));
  process.exitCode = report.automatedGate === 'passed' ? 0 : 1;
}
// Prevent concurrent runs from mixing logs or replacing one another's evidence.
const lock = path.join(output, 'running.json');
let ownsLock = false;
function acquire() {
  fs.mkdirSync(output,{recursive:true});
  if (fs.existsSync(lock)) {
    const old = JSON.parse(fs.readFileSync(lock,'utf8'));
    try { process.kill(old.pid,0); throw Error('Quality verifier already running (PID '+old.pid+')'); }
    catch (error) { if(error.code!=='ESRCH')throw error; fs.rmSync(lock); }
  }
  const fd=fs.openSync(lock,'wx');fs.writeFileSync(fd,JSON.stringify({pid:process.pid}));fs.closeSync(fd);ownsLock=true;
}
try {
  acquire();
  run().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>{if(ownsLock)fs.rmSync(lock,{force:true});});
} catch(error){console.error(error);process.exitCode=1;}
