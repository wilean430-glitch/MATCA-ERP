const fs=require('node:fs'),assert=require('node:assert/strict');
const base='work/large-lists-review-20261107/',review='work/report-period-review-20261107/',read=p=>fs.readFileSync(p,'utf8').replaceAll('\r','');
const edits=[
 ["import { useEffect", "import { useSearchParams } from 'react-router-dom';\nimport { useEffect"],
 ['export function SalesReports() {','export function SalesReports() {\n const [params] = useSearchParams(); const historyRef=useRef<HTMLElement>(null);'],
 [' const sales=useMemo'," useEffect(()=>{if(source && params.get('section')==='historial')historyRef.current?.scrollIntoView({block:'start'});},[Boolean(source),params.get('section')]);\n const sales=useMemo"],
 ['<section className="mr-panel mr-history"','<section ref={historyRef} className="mr-panel mr-history"'],
];
const files=['src/features/reports/salesReportApi.ts','src/features/reports/salesReportModel.ts','src/lib/pwa/registerPwa.ts','public/sw.js'],writes=new Map();
for(const file of files){assert.equal(read(file),read(base+file),'Concurrent changes: '+file);writes.set(file,read(review+file));}
const ui='src/features/reports/SalesReports.tsx';let expected=read(base+ui),next=read(review+ui);
for(const[from,to]of edits){assert.ok(expected.includes(from)&&next.includes(from),'Merge anchor missing');expected=expected.replace(from,to);next=next.replace(from,to);}
assert.equal(read(ui),expected,'Unexpected local report edits');writes.set(ui,next);
for(const name of ['reportDateRange.ts','reportArchiveReader.ts','useReportArchive.ts']){const file='src/features/reports/'+name;assert.ok(!fs.existsSync(file),'Already exists: '+file);writes.set(file,read(review+file));}
for(const[file,text]of writes)fs.writeFileSync(file,text);
console.log('Mirrored reviewed Report changes locally; kept the local history shortcut and other unpublished features.');
