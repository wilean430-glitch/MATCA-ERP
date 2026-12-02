import fs from 'node:fs/promises';
import path from 'node:path';
import { createServer } from './compiled-browser-fixture.mjs';
export async function reviewServer() {
  const root=process.cwd().replaceAll('\\','/');
  const entry=await fs.readFile('scripts/review-deliveries-entry.txt','utf8');
  const mocks={
    '/app/providers/AuthProvider.tsx':`export const useAuth=()=>({user:{id:'admin'},roles:['Administrador'],currentOperator:{id:'op'},currentMembership:{operator_id:'op'}});`,
    '/domain/products/productsApi.ts':`export async function getProducts(){return window.demo.products.map(p=>({...p,current_stock:window.demo.warehouse[p.id]}));}`,
    '/domain/operators/operatorsApi.ts':`export const getOperatorProducts=async()=>[];`,
    '/pages/RouteLoadPlanningPage.tsx':`export const fetchSellerOptions=async()=>[{id:'cicero',label:'Cicero · ejemplo'}];`,
    '/lib/offline/localInventoryRepository.ts':`export const getLocalInventoryForSeller=async()=>window.demo.products.map(p=>({product_id:p.id,quantity:window.demo.vehicle[p.id]}));`,
    '/lib/offline/initialDataSync.ts':`export const rebuildSellerInventoryFromMovements=async()=>0;`,
    '/lib/offline/sharedRefresh.ts':`export const invalidateSharedRefresh=()=>{};`,
    '/features/loads/deliveryCache.ts':`export const cacheDeliveryRows=async()=>{};`,
    '/lib/supabase/client.ts':`export const supabase={from(){throw Error('Esta revisión no necesita consultar ni elegir rutas')},rpc:async(name,args)=>{if(name!=='load_delivery_workspace')throw Error('RPC fuera de la prueba');return window.demoRpc(args.p_action,args.p_input)}};`,
  };
  const server=await createServer({cacheDir:root+'/outputs/delivery-review',resolve:{alias:{'@':root+'/src'}},plugins:[{
    name:'isolated-load-review',enforce:'pre',transform(code,id){const file=id.replaceAll('\\','/').split('?')[0];if(file.endsWith('/src/main.tsx'))return entry;
      for(const[key,value]of Object.entries(mocks))if(file.endsWith(key))return value;return null;}
  }]});
  return server;
}
if(process.argv.includes('--serve')){const server=await reviewServer();await new Promise(resolve=>server.httpServer.listen(4335,'127.0.0.1',resolve));console.log('REVIEW ONLY: http://127.0.0.1:4335/revision/cargas · simulated inventory, no real APIs');}
