const fs=require('node:fs'),file='scripts/preview-workspace-simplification-20261103.mjs';let s=fs.readFileSync(file,'utf8');
const old='window.reviewWriteAttempts=0;window.recoveryDemoActions=0;';
if(!s.includes(old))throw Error('Preview startup missing');
s=s.replace(old,old+"try{const saved=JSON.parse(sessionStorage.getItem('matca-recovery-review-demo'));if(saved?.protocol===1&&Array.isArray(saved.requests)&&Array.isArray(saved.routes))window.reviewFixtures.recoveryDemo=saved;}catch{};");
s=s.replaceAll('window.dispatchEvent(new Event(RECOVERIES_CHANGED));return structuredClone(r);',"sessionStorage.setItem('matca-recovery-review-demo',JSON.stringify(window.reviewFixtures.recoveryDemo));window.dispatchEvent(new Event(RECOVERIES_CHANGED));return structuredClone(r);");
s=s.replace('Review available: http://127.0.0.1:4320/revision (fixture data; no real writes)','Review available on configured local port (fixture data; no real writes)');fs.writeFileSync(file,s);
const test='scripts/test-workspace-simplification-review.mjs';fs.writeFileSync(test,fs.readFileSync(test,'utf8').replace("const origin='http://127.0.0.1:4320'","const origin='http://127.0.0.1:4321'"));
