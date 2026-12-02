const fs=require('node:fs');
// Reuse the real SQL warehouse fixture and its legacy guards. Only its test
// cases are replaced, so this suite exercises production functions in PGlite.
const fixture=fs.readFileSync('scripts/test-warehouse-postgres.cjs','utf8');
const prefix=fixture.slice(0,fixture.indexOf('    const batch=randomUUID();'));
const cases=fs.readFileSync('scripts/test-delivery-review-cases.cjs','utf8');
new Function('require',prefix+'\n'+cases+'\n}finally{await db.close();}} run().catch(e=>{console.error(e);process.exitCode=1;});')(require);
