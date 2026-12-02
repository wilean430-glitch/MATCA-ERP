const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),base=path.join(root,'work/admin-sync-review-20261113'),stage=path.join(root,'work/commission-layout-review-20261113');
const files=['src/pages/ProspectistManagementPage.tsx','src/pages/OperationalMonitorPage.tsx','src/features/prospector/ProspectorItineraryAdmin.tsx','src/features/prospector/itinerary-settings.css','src/features/commissions/commission-management.css'];
if(!fs.existsSync(stage))fs.cpSync(base,stage,{recursive:true,filter:s=>!['node_modules','node_modules.incomplete','dist','.vercel','.git','work','outputs','backups','.npm-cache'].includes(path.basename(s))});
for(const f of files){fs.mkdirSync(path.dirname(path.join(stage,f)),{recursive:true});fs.copyFileSync(path.join(root,f),path.join(stage,f));}
const money=path.join(stage,files[0]);fs.writeFileSync(money,fs.readFileSync(money,'utf8').split(/\r?\n/).filter(line=>!line.includes("import { ReviewNotice }")&&!line.includes('<ReviewNotice section="commissions"')).join('\n'));
// Only the reviewed route-settings addition; keep the separate recovery preview local.
let monitor=fs.readFileSync(path.join(base,files[1]),'utf8');
const proposed=fs.readFileSync(path.join(root,files[1]),'utf8');
const first=proposed.indexOf("        {worker.roles.includes('Prospector') && canManageRoute && <details");assert(first>=0);
const end=proposed.indexOf('        </details>}',first);assert(end>first);
const panel=proposed.slice(first,end+'        </details>}'.length);
monitor=monitor.replace("const RoutePreviewMap = lazy", "import '@/features/prospector/itinerary-settings.css';\nconst ProspectorItineraryAdmin = lazy(() => import('@/features/prospector/ProspectorItineraryAdmin').then(module => ({ default: module.ProspectorItineraryAdmin })));\n\nconst RoutePreviewMap = lazy");
monitor=monitor.replace("  const [tab, setTab] = useState<string>('Resumen');", "  const [tab, setTab] = useState<string>('Resumen');\n  const [routeSettingsOpen, setRouteSettingsOpen] = useState(false);\n  const { roles, primaryRole } = useAuth();\n  const canManageRoute = (roles ?? [primaryRole]).some(role => role === 'Administrador' || role === 'Supervisor');");
const marker="      {tab === 'Ruta' ? <section className=\"op-monitor-section\"><h2><Route size={20} /> Jornada y ruta</h2><Journey view={view} />";assert(monitor.includes(marker));monitor=monitor.replace(marker,marker+'\n'+panel);fs.writeFileSync(path.join(stage,files[1]),monitor);
const release='2026.11.13-commissions.layout.1',cache='matca-erp-v2026-11-13-commissions-layout-1';
for(const[f,from,to]of[['src/lib/pwa/registerPwa.ts','2026.11.13-admin.sync.stock.1',release],['public/sw.js','matca-erp-v2026-11-13-admin-sync-stock-1',cache]]){const file=path.join(stage,f),s=fs.readFileSync(file,'utf8');assert(s.includes(from)||s.includes(to));fs.writeFileSync(file,s.replaceAll(from,to));}
const sourceHashes=Object.fromEntries([...files,'src/lib/pwa/registerPwa.ts','public/sw.js'].map(f=>[f,crypto.createHash('sha256').update(fs.readFileSync(path.join(stage,f))).digest('hex')]));
fs.writeFileSync(path.join(root,'backups/commission-layout-review-20261113.json'),JSON.stringify({release,cache,baseRelease:'2026.11.13-admin.sync.stock.1',reviewSource:stage,sourceHashes,status:'prepared; release checks pending',productionApplied:false,databaseChanges:0,businessDataChanges:0,scope:['Money-only commission view','Collapsed route permissions in Monitoring > Route','Responsive MATCA styling'],excluded:['Local navigation and reprogramming review changes']},null,2));
console.log(JSON.stringify({stage,release,files:Object.keys(sourceHashes).length}));
