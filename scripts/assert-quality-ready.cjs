const path = require('node:path');
const { assertReady } = require('./quality-core.cjs');
if (require.main === module) {
  try { console.log(JSON.stringify(assertReady(path.resolve(process.argv[2] || path.join(__dirname, '..'))))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { assertReady };
