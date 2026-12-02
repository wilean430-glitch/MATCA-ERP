const fs=require('node:fs'),assert=require('node:assert/strict');
const base='work/report-period-review-20261107/',stage='work/production-reads-review-20261107/',read=p=>fs.readFileSync(p,'utf8').replaceAll('\r','');
const writes=new Map();
for(const file of ['src/features/production/staffApi.ts','src/features/production/StaffWorkspace.tsx','src/lib/pwa/registerPwa.ts','public/sw.js']){assert.equal(read(file),read(base+file),'Concurrent local change: '+file);writes.set(file,read(stage+file));}
const file='src/features/production/StaffAdmin.tsx';let ui=read(file);
const old="  const [params, setParams] = useSearchParams();\n  const tab = section ?? (mode === 'orders' ? 'tasks' : params.get('tab') === 'payments' ? 'payments' : 'team');\n";
assert.ok(ui.includes(old)&&ui.includes('  const workspace = useStaffWorkspace();'),'Local staff admin anchors changed');
ui=ui.replace(old,'').replace('  const workspace = useStaffWorkspace();',old+"  const workspace = useStaffWorkspace(tab === 'tasks' ? 'orders' : tab === 'payments' ? 'pay' : 'team', undefined, worker);");
for(const token of ['embedded','data: snapshot','worker ?? params.get'])assert.ok(ui.includes(token),'Local feature lost: '+token);
writes.set(file,ui);
const migration='supabase/migrations/20261107192950_production_staff_scoped_reads.sql';assert.ok(!fs.existsSync(migration),'Migration already exists');writes.set(migration,read(stage+migration));
for(const[file,text]of writes)fs.writeFileSync(file,text);
console.log('Mirrored next block locally; retained embedded/selected-worker Team features. Database migration not applied.');
