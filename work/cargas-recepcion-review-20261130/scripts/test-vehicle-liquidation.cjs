const fs=require('node:fs');
const fixture=fs.readFileSync('scripts/test-warehouse-postgres.cjs','utf8');
const prefix=fixture.slice(0,fixture.indexOf('    const batch=randomUUID();'));
const setup=fs.readFileSync('scripts/test-delivery-review-cases.cjs','utf8').split('const route=randomUUID();')[0];
const cases=fs.readFileSync('scripts/test-vehicle-liquidation-cases.cjs','utf8');
new Function('require',prefix+'\n'+setup+'\n'+cases+'\n}finally{await db.close();}}run().catch(e=>{console.error(e);process.exitCode=1;});')(require);
