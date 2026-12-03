const { spawnSync } = require('node:child_process');
// These fixtures compile the candidate source and never load hosted credentials.
// Fail the verification if any visit/journey persistence regression returns.
const suites = [
  ['test-visit-start-transaction.cjs'],
  ['test-visit-start-browser.mjs'],
  ['test-visit-start-changes-browser.mjs'],
  ['test-visit-start-cancellation-browser.mjs', 'changes'],
  ['test-visit-start-cancellation-browser.mjs', 'none'],
];
for (const [file, cancelMode] of suites) {
  const result = spawnSync(process.execPath, ['scripts/' + file], {
    stdio: 'inherit', env: { ...process.env, ...(cancelMode ? { QA_CANCEL_MODE: cancelMode } : {}) },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}
