const fs=require('node:fs');
const field='scripts/test-field-stability-browser.mjs';let source=fs.readFileSync(field,'utf8');
source=source.replace('rpc(name){if(',"rpc(name){if(name==='production_staff_view_snapshot')return Promise.resolve({data:null,error:{code:'PGRST202',message:'Legacy fixture has no scoped read'}});if(");fs.writeFileSync(field,source);
const sales='scripts/test-sales-reports-browser.mjs';source=fs.readFileSync(sales,'utf8');
const start=source.indexOf('const {build}=await import('),end=source.indexOf('let browser;',start);
if(start<0||end<0)throw Error('Unexpected sales fixture');
const replacement=`const {createServer}=await import('./compiled-browser-fixture.mjs');
const server=await createServer({cacheDir:'outputs/sales-reports-browser/build',resolve:{alias:{'@':path.resolve('src')}},plugins:[{name:'reports-read-only-fixture',enforce:'pre',transform(code,id){const file=id.replaceAll('\\\\','/').split('?')[0];if(file.endsWith('/src/main.tsx'))return main;if(file.endsWith('/AuthProvider.tsx'))return "export const useAuth=()=>({user:{id:'admin'},roles:[window.qaRole],primaryRole:window.qaRole});";if(file.endsWith('/salesReportApi.ts'))return "export async function readSalesArchive(){window.qaReads=(window.qaReads||0)+1;if(window.qaFail)throw Error('Sin conexión de prueba');return structuredClone(window.qaFixture);}";if(file.endsWith('/OperationalReports.tsx'))return 'export const OperationalReports=()=> <h2>Resumen operativo conservado</h2>;';}}]});`;
source=source.slice(0,start)+replacement+source.slice(end);fs.writeFileSync(sales,source);
