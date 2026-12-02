const fs=require('node:fs'),file='scripts/preview-workspace-simplification-20261103.mjs';let s=fs.readFileSync(file,'utf8');
const old='stops={pending} visits={[]}/>';if(!s.includes(old))throw Error('Missing fixture visits');
s=s.replace(old,`stops={pending} visits={window.reviewFixtures.recoveryDemo.requests.filter(r=>r.source_visit_id).map(r=>({id:r.source_visit_id,seller_id:r.seller_id,operator_id:r.operator_id,store_id:r.store_id,route_id:r.source_route_id,arrival_at:r.source_date+'T18:00:00Z',departure_at:r.source_date+'T18:10:00Z',created_at:r.created_at,status:'cerrada',final_outcome:'TIENDA_CERRADA'}))}/>`);
fs.writeFileSync(file,s);
const test='scripts/test-visit-recoveries-browser.mjs';let t=fs.readFileSync(test,'utf8').replace('/Propuesta enviada/','/Propuesta enviada|ya tiene regreso autorizado/');
t=t.replaceAll('await page.screenshot(', 'await page.evaluate(()=>scrollTo(0,0));await page.screenshot(');fs.writeFileSync(test,t);
