const fs=require('node:fs'),assert=require('node:assert/strict');
const base='work/ui-refresh-review-20261107/',review='work/large-lists-review-20261107/';
const read=p=>fs.readFileSync(p,'utf8').replaceAll('\r','');
const replacements=new Map();
for(const file of ['src/features/reports/salesReportModel.ts','src/features/monitoring/locationTypes.ts','src/features/monitoring/TeamLocationMap.tsx','src/pages/StoresPage.tsx','src/lib/pwa/registerPwa.ts','public/sw.js']){
 assert.equal(read(file),read(base+file),'Unreviewed concurrent changes: '+file);replacements.set(file,read(review+file));
}
function merge(file,edits){let text=read(review+file),expected=read(base+file);for(const[from,to]of edits){assert.ok(text.includes(from)&&expected.includes(from),'Missing merge anchor '+file);text=text.replace(from,to);expected=expected.replace(from,to);}assert.equal(read(file),expected,'Unexpected local changes: '+file);replacements.set(file,text);}
merge('src/features/reports/SalesReports.tsx',[
 ["import { useEffect", "import { useSearchParams } from 'react-router-dom';\nimport { useEffect"],
 ['export function SalesReports() {','export function SalesReports() {\n const [params] = useSearchParams(); const historyRef=useRef<HTMLElement>(null);'],
 [' const sales=useMemo'," useEffect(()=>{if(source && params.get('section')==='historial')historyRef.current?.scrollIntoView({block:'start'});},[Boolean(source),params.get('section')]);\n const sales=useMemo"],
 ['<section className="mr-panel mr-history"','<section ref={historyRef} className="mr-panel mr-history"'],
]);
merge('src/pages/OperationalMonitorPage.tsx',[
 ["import { useCompensation } from '@/features/commissions/useCompensation';","import { useCompensation } from '@/features/commissions/useCompensation';\nimport { RecoveryBoard } from '@/features/recovery/RecoveryBoard';"],
 ['Boolean(error || elapsed > 45000)','Boolean(error || data?.recoveryError || elapsed > 45000)'],
 ['    {workerId ? data &&', '    {data?.recoveryError && <p role="alert" className="op-monitor-warning">{data.recoveryError}</p>}\n    {workerId ? data &&'],
 ['        {!view.routes.length ?', "        {worker.roles.includes('Prospector') && <RecoveryBoard compact sellerId={worker.id}/>}\n        {!view.routes.length ?"],
]);
const pagination='src/components/navigation/ListPagination.tsx';assert.ok(!fs.existsSync(pagination),'Pagination already exists');replacements.set(pagination,read(review+pagination));
// All guards pass before any file is changed. Keep unrelated unpublished features.
for(const[file,text]of replacements){fs.mkdirSync(require('node:path').dirname(file),{recursive:true});fs.writeFileSync(file,text);}
console.log('Mirrored '+replacements.size+' reviewed files; retained local history shortcut and RecoveryBoard.');
