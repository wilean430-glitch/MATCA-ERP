// Offline inventory check only. Never connects to or modifies a database.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const normalize = sql => sql.replace(/\r\n/g, '\n').trim().replace(/[;\s]+$/, '').replace(/\s+/g, ' ');
const sha = sql => createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex');
const md5 = sql => createHash('md5').update(normalize(sql)).digest('hex');
const cronComments = '-- Explicitly authorized automatic retirement of one-day routes.\n-- No new grants to application roles.\n';

function validate(manifest, files) {
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.projectRef, 'kvccjejzoyboeombabhs');
  assert.equal(manifest.baselineRequired, true, 'This history is not an empty-database bootstrap');
  const versions = new Set(), names = new Set(), recorded = new Set();
  for (const entry of manifest.installed) {
    assert.match(entry.version, /^\d{14}$/);
    assert.equal(entry.filename, entry.version + '_' + entry.name + '.sql');
    assert(!versions.has(entry.version), 'Duplicate recorded version');
    assert(!names.has(entry.name), 'Duplicate recorded name');
    versions.add(entry.version); names.add(entry.name); recorded.add(entry.filename);
    const key = 'supabase/migrations/' + entry.filename, sql = files.get(key);
    assert.equal(typeof sql, 'string', 'Missing installed migration: ' + key);
    assert.equal(sha(sql), entry.localSha256, 'Installed SQL changed: ' + key);
    const executable = entry.name === 'enable_cron_temporary_routes' && sql.replace(/\r\n/g, '\n').startsWith(cronComments)
      ? sql.replace(/\r\n/g, '\n').slice(cronComments.length) : sql;
    assert([entry.normalized_md5, entry.joined_normalized_md5].includes(md5(executable)), 'SQL differs from captured remote history: ' + key);
  }
  assert(versions.size > 0);
  const origins = new Set();
  for (const entry of manifest.originalFiles) {
    assert(!origins.has(entry.original), 'Duplicate original file');
    origins.add(entry.original);
    assert.match(entry.current, /^supabase\/(migrations|migration-archive\/(legacy|superseded))\/[^/]+\.sql$/);
    const sql = files.get(entry.current);
    assert.equal(typeof sql, 'string', 'Original file was not preserved: ' + entry.original);
    assert.equal(sha(sql), entry.originalSha256, 'Original SQL changed: ' + entry.original);
    if (entry.classification === 'superseded') assert(!entry.current.startsWith('supabase/migrations/'));
  }
  const latest = [...versions].sort().at(-1), pending = [];
  for (const key of files.keys()) {
    if (!key.startsWith('supabase/migrations/')) continue;
    const filename = key.slice('supabase/migrations/'.length);
    assert.match(filename, /^\d{14}_[a-z0-9_]+\.sql$/, 'Invalid migration filename: ' + filename);
    if (!recorded.has(filename)) {
      const version = filename.slice(0, 14);
      assert(version > latest && !versions.has(version), 'Old, duplicate or unclassified migration: ' + filename);
      versions.add(version); pending.push(filename);
    }
  }
  assert(recorded.has('20261207191606_visit_recoveries_combined_compatible.sql'), 'Keep current Reprogramaciones');
  return {installed: recorded.size, archived: manifest.originalFiles.filter(x => ['legacy','superseded'].includes(x.classification)).length, futureMigrations: pending};
}

function run() {
  const root = path.resolve(__dirname, '..'), manifest = JSON.parse(fs.readFileSync(path.join(root, 'supabase/migration-history.json'), 'utf8'));
  const files = new Map();
  for (const directory of ['supabase/migrations','supabase/migration-archive/legacy','supabase/migration-archive/superseded']) {
    for (const file of fs.readdirSync(path.join(root, directory))) if (file.endsWith('.sql')) {
      files.set(directory + '/' + file, fs.readFileSync(path.join(root, directory, file), 'utf8'));
    }
  }
  const result = validate(manifest, files), first = 'supabase/migrations/' + manifest.installed[0].filename;
  const missing = new Map(files); missing.delete(first);
  assert.throws(() => validate(manifest, missing), /Missing installed/);
  const edited = new Map(files); edited.set(first, files.get(first) + '\nselect 1;');
  assert.throws(() => validate(manifest, edited), /Installed SQL changed/);
  const duplicate = structuredClone(manifest); duplicate.installed.push(duplicate.installed[0]);
  assert.throws(() => validate(duplicate, files), /Duplicate recorded version/);
  const old = new Map(files); old.set('supabase/migrations/20261103230432_visit_recovery_requests.sql', 'select 1;');
  assert.throws(() => validate(manifest, old), /unclassified/);
  const invalid = new Map(files); invalid.set('supabase/migrations/2026-08-07_old.sql', 'select 1;');
  assert.throws(() => validate(manifest, invalid), /Invalid migration filename/);
  const archive = manifest.originalFiles.find(x => x.classification === 'superseded');
  const lost = new Map(files); lost.delete(archive.current);
  assert.throws(() => validate(manifest, lost), /Original file was not preserved/);
  const forged = structuredClone(manifest); forged.installed[0].localSha256 = sha(edited.get(first));
  assert.throws(() => validate(forged, edited), /captured remote history/);
  const future = new Map(files); future.set('supabase/migrations/20990101000000_future_review.sql', 'select 1;');
  assert.deepEqual([...validate(manifest, future).futureMigrations].sort(),
    [...result.futureMigrations, '20990101000000_future_review.sql'].sort(),
    'Legitimate future migrations remain possible without treating pending files as installed');
  console.log(JSON.stringify({passed: true, ...result, faultChecks: 8, scope: 'Local files and captured migration history only; no hosted calls'}));
}
if (require.main === module) run();
module.exports = {validate};
