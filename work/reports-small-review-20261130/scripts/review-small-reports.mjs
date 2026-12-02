import fs from 'node:fs/promises';
import path from 'node:path';
import { createServer } from './compiled-browser-fixture.mjs';
export async function smallReportsServer(){
 const root=process.cwd().replaceAll('\\','/'),entry=await fs.readFile('scripts/review-small-reports-entry.txt','utf8');
 return createServer({cacheDir:root+'/outputs/reports-small-review',resolve:{alias:{'@':root+'/src'}},plugins:[{
  name:'reports-local-review',enforce:'pre',transform(code,id){const file=id.replaceAll('\\','/').split('?')[0];
   if(file.endsWith('/src/main.tsx'))return entry;
   if(file.endsWith('/app/providers/AuthProvider.tsx'))return "export const useAuth=()=>({user:{id:'admin'},profile:{full_name:'Revisión local'},roles:[window.qaRole],primaryRole:window.qaRole});";
   if(file.endsWith('/lib/supabase/auth.ts'))return "export const signOut=async()=>{throw Error('Esta revisión no inicia ni cierra sesiones reales')};";
   if(file.endsWith('/features/reports/salesReportApi.ts'))return "export const readSalesArchive=(dates,signal)=>window.readReportExample(dates,signal);";
   if(file.endsWith('/features/reports/OperationalReports.tsx'))return "export const OperationalReports=()=> <section><h2>Resumen operativo sin cambios</h2><p>Esta revisión se concentra en Ventas e historial.</p></section>;";
   return null;
  }
 }]});
}
if(process.argv.includes('--serve')){const server=await smallReportsServer();await new Promise(resolve=>server.httpServer.listen(4336,'127.0.0.1',resolve));console.log('LOCAL REVIEW: http://127.0.0.1:4336/reportes · example data, no real APIs or publication');}
