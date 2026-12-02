import fs from 'node:fs';
import { createServer } from 'vite';

// Isolated browser QA: all production access here is GET-only. The browser
// receives a static fixture and a mock client that rejects every database write.
const env = {};
for (const file of ['.env', '.env.local']) {
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^([A-Z_]+)=(.*)$/);
    if (match) env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
}
const seller = 'b414788b-c1a5-456a-8e85-ed1cff616d9c';
const operator = '9eb71413-8d16-4f6a-84cc-19dd6588f7bc';
const fixture = {};
for (const table of ['sales', 'sale_items', 'payments', 'visits', 'seller_journeys', 'route_executions', 'route_closures',
  'prospectist_rules', 'prospectist_commission_payments', 'prospects', 'products', 'stores', 'store_locations', 'routes',
  'route_stores', 'route_assignments', 'seller_loads', 'seller_load_items', 'prospect_followups', 'movements']) {
  const response = await fetch(`${env.VITE_SUPABASE_URL}/rest/v1/${table}?select=*&limit=1000`, {
    headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` },
  });
  if (!response.ok) throw new Error(`Read-only QA fetch failed: ${table} ${response.status}`);
  fixture[table] = await response.json();
}
fixture.stores = fixture.stores.map(row => ({ ...row, store_locations: fixture.store_locations.filter(item => item.store_id === row.id) }));
fixture.route_stores = fixture.route_stores.map(row => ({ ...row, stores: fixture.stores.find(item => item.id === row.store_id), routes: fixture.routes.find(item => item.id === row.route_id) }));
fixture.route_assignments = fixture.route_assignments.map(row => ({ ...row, routes: fixture.routes.find(item => item.id === row.route_id) }));
fixture.seller_loads = fixture.seller_loads.map(row => ({ ...row, seller_load_items: fixture.seller_load_items.filter(item => item.seller_load_id === row.id) }));
const state = {
  user: { id: seller, email: 'cicero@qa.local' }, session: { access_token: 'qa-not-a-credential', user: { id: seller } },
  profile: { display_name: 'Cicero', full_name: 'Cicero', is_active: true }, roles: ['Prospector'], primaryRole: 'Prospector',
  currentOperator: { id: operator, name: 'MATCA', active: true }, currentMembership: { operator_id: operator, active: true },
  operatorContext: { status: 'ready', memberships: [{ operator_id: operator, active: true }], currentOperator: { id: operator, active: true }, currentMembership: { operator_id: operator, active: true } },
  isLoading: false, authError: null,
};
const mockClient = `
const fixture=${JSON.stringify(fixture)};
export const supabase={
 auth:{getSession:async()=>({data:{session:null}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),signOut:async()=>({error:null})},
 rpc:async()=>({data:[],error:null}),
 from(table){let rows=[...(fixture[table]??[])],single=false,write=false;
 const q={select(){return this},eq(k,v){rows=rows.filter(r=>r[k]===v);return this},neq(k,v){rows=rows.filter(r=>r[k]!==v);return this},
 is(k,v){rows=rows.filter(r=>v===null?r[k]==null:r[k]===v);return this},not(k,op,v){rows=rows.filter(r=>op==='is'&&v===null?r[k]!=null:r[k]!==v);return this},in(k,v){rows=rows.filter(r=>v.includes(r[k]));return this},
 gte(k,v){rows=rows.filter(r=>r[k]>=v);return this},lte(k,v){rows=rows.filter(r=>r[k]<=v);return this},
 order(k,o={}){rows.sort((a,b)=>String(a[k]??'').localeCompare(String(b[k]??''))*(o.ascending===false?-1:1));return this},
 range(a,b){rows=rows.slice(a,b+1);return this},limit(n){rows=rows.slice(0,n);return this},
 single(){single=true;return this},maybeSingle(){single=true;return this},
 insert(){write=true;return this},update(){write=true;return this},upsert(){write=true;return this},delete(){write=true;return this},
 then(resolve,reject){return Promise.resolve(write?{data:null,error:{message:'QA refuses database writes',code:'42501'}}:{data:single?rows[0]??null:rows,error:null}).then(resolve,reject)}};return q}
};`;
const seed = `
import {offlineDb as qaDb} from '@/lib/offline/db';
import {confirmCurrentDataEpoch as qaEpoch} from '@/lib/offline/dataEpoch';
const qaFixture=${JSON.stringify(fixture)};
for(const [remote,local] of Object.entries({sales:'sales',sale_items:'saleItems',payments:'payments',visits:'visits',seller_journeys:'sellerJourneys',route_executions:'routeExecutions',route_closures:'routeClosures',prospects:'prospects',products:'products',stores:'stores',route_stores:'routeStops',route_assignments:'routeAssignments',seller_loads:'routeLoads',seller_load_items:'routeLoadItems'})){
 await qaDb.table(local).bulkPut(qaFixture[remote].map(row=>({...row,local_id:row.id,remote_id:row.id,sync_status:'synced',created_offline_at:row.created_at,updated_offline_at:row.updated_at})));}
qaEpoch();
`;
const server = await createServer({
  server: { host: '127.0.0.1', port: 5197, strictPort: true },
  plugins: [{ name: 'readonly-cicero-fixture', enforce: 'pre', transform(code, id) {
    const file = id.replace(/\\/g, '/').split('?')[0];
    if (file.endsWith('/src/lib/supabase/client.ts')) return mockClient;
    if (file.endsWith('/src/app/providers/AuthProvider.tsx')) return `const state=${JSON.stringify(state)};export function useAuth(){const admin=location.search.includes('qa-admin=1');return {...state,...(admin?{roles:['Administrador'],primaryRole:'Administrador'}:{}),refreshProfile:async()=>{}}}export function AuthProvider({children}){return children}`;
    if (file.endsWith('/src/main.tsx')) return seed + code.replace('registerMatcaPwa();', '');
    return null;
  } }],
});
await server.listen();
console.log('READ-ONLY QA: http://127.0.0.1:5197/prospectos');
process.on('SIGINT', async () => { await server.close(); process.exit(0); });
