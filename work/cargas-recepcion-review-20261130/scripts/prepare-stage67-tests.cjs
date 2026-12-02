const fs=require('node:fs');
const p='scripts/test-warehouse-order-boundary.cjs';
fs.writeFileSync(p,fs.readFileSync(p,'utf8').replace('owner_operator_id:owner,current_stock:10',"owner_operator_id:owner,name:owner,remote_id:id,sync_status:'synced',current_stock:10"));
for(const file of ['test-production-scoped-client.cjs']){
 let s=fs.readFileSync('scripts/'+file,'utf8').replaceAll('work/production-reads-review-20261107/src/','src/');fs.writeFileSync('scripts/'+file,s);
}
for(const file of ['test-auth-resume-browser.mjs','test-field-stability-browser.mjs','test-production-scoped-regression-browser.mjs','test-module-recovery-browser.mjs']){
 let s=fs.readFileSync('scripts/'+file,'utf8').replaceAll("from 'vite'","from './compiled-browser-fixture.mjs'")
 .replaceAll("path.resolve('work/production-reads-review-20261107')",'path.resolve()')
 .replaceAll("process.env.MATCA_STABILITY_SOURCE || 'work/field-stability-review-20261106'",'process.cwd()')
 .replaceAll("path.resolve('work/module-recovery-20261118/src')","path.resolve('src')");
 fs.writeFileSync('scripts/'+file,s);
}
const q='scripts/regression-suites.json',a=JSON.parse(fs.readFileSync(q));
for(const n of ['test-warehouse-order-boundary.cjs','test-production-staff-client.cjs','test-production-staff-postgres.cjs','test-production-scoped-client.cjs'])if(!a.includes(n))a.push(n);
fs.writeFileSync(q,JSON.stringify(a,null,2));
