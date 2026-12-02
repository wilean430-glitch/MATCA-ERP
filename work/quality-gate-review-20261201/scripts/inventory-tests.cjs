const fs = require('node:fs'), path = require('node:path');
const { sha, classify } = require('./quality-core.cjs');
function inventory(candidate, searchRoot = path.resolve(candidate, '../..')) {
  const manifest = JSON.parse(fs.readFileSync(path.join(candidate, 'scripts/quality-manifest.json')));
  const active = new Map(manifest.checks.filter(c => c.file).map(c => [path.resolve(candidate, c.file), c]));
  const entries = [], excluded = new Set(['node_modules', '.git', '.npm-cache', '.vercel', 'dist', 'outputs', 'backups']);
  function scan(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isSymbolicLink() || excluded.has(e.name)) continue;
      const file = path.join(dir, e.name);
      if (e.isDirectory()) { scan(file); continue; }
      if (!/^(test[-.]|.*\.(test|spec)\.)/.test(e.name) || !/\.(cjs|mjs|js|tsx?)$/.test(e.name)) continue;
      const content = fs.readFileSync(file, 'utf8'), registered = active.get(file);
      const oldSourceReference = /(?:path\.resolve|sourceRoot|alias)[^\n]*['"`]work\//.test(content);
      const placeholder = /\b(?:test|it)\.(?:skip|todo)\s*\(/.test(content);
      entries.push({ file: path.relative(searchRoot, file).replaceAll('\\', '/'), sha256: sha(content), categories: classify(e.name, content),
        status: registered ? 'registered-not-run' : file.startsWith(candidate + path.sep) ? 'not-registered' : 'historical-or-separate-suite',
        checkId: registered?.id ?? null, reviewFlags: [...(oldSourceReference ? ['references-work-copy'] : []), ...(placeholder ? ['contains-skipped-or-todo-test'] : [])],
        execution: 'not-established-by-inventory' });
    }
  }
  scan(searchRoot);
  const groups = {};
  for (const entry of entries) (groups[entry.sha256] ??= []).push(entry.file);
  return { generatedAt: new Date().toISOString(), searchRoot, candidate, classification: 'Multiple tags; static inventory is not proof of execution or completeness',
    totalFiles: entries.length, uniqueContents: Object.keys(groups).length,
    categories: Object.fromEntries(['unit','integration','synchronization','offline','routes','production','sales','regression','build-types'].map(tag => [tag, entries.filter(e => e.categories.includes(tag)).length])),
    candidateCategories: Object.fromEntries(['unit','integration','synchronization','offline','routes','production','sales','regression','build-types'].map(tag => [tag, entries.filter(e => e.file.startsWith(path.relative(searchRoot,candidate).replaceAll('\\','/')+'/') && e.categories.includes(tag)).length])),
    registeredChecks: manifest.checks.length, duplicates: Object.values(groups).filter(g => g.length > 1), entries };
}
if (require.main === module) {
  const root = fs.realpathSync(path.resolve(__dirname, '..')), report = inventory(root);
  fs.mkdirSync(path.join(root, 'outputs/quality'), { recursive: true });
  fs.writeFileSync(path.join(root, 'outputs/quality/inventory.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ totalFiles: report.totalFiles, uniqueContents: report.uniqueContents, categories: report.categories }));
}
module.exports = { inventory };
