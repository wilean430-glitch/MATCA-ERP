const fs=require('node:fs');
const file='scripts/test-sales-reports-browser.mjs';fs.writeFileSync(file,fs.readFileSync(file,'utf8').replace("filter({hasText:'No se pudo actualizar'})","filter({hasText:'No se pudo actualizar el historial'})"));
for(const name of ['test-monitor-itinerary-browser.mjs','test-operational-monitor-browser.mjs']){
 const p='scripts/'+name;let s=fs.readFileSync(p,'utf8').replaceAll("from'vite'","from'./compiled-browser-fixture.mjs'").replaceAll("from 'vite'","from './compiled-browser-fixture.mjs'");fs.writeFileSync(p,s);
}
