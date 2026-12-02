const fs=require('node:fs');
// Reuse the complete IndexedDB close fixture (real repositories and wizard
// validation), replacing only its evidence with route-independent deliveries.
const source=fs.readFileSync('scripts/test-liquidation-ledger-close.cjs','utf8');
const prefix=source.slice(0,source.indexOf(' const service=f.load('));
const cases=fs.readFileSync('scripts/test-vehicle-liquidation-client-cases.cjs','utf8');
new Function('require',prefix+'\n'+cases+'\n}finally{await db.delete();}})().catch(e=>{console.error(e);process.exitCode=1;});')(require);
