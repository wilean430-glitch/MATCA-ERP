const fs=require('node:fs'),p='work/report-period-review-20261107/src/features/reports/SalesReports.tsx';
let s=fs.readFileSync(p,'utf8');
function replace(from,to){if(!s.includes(from))throw Error('UI anchor missing: '+from.slice(0,80));s=s.replace(from,to);}
replace("import { readSalesArchive } from './salesReportApi';",`import { useAuth } from '@/app/providers/AuthProvider';
import { createReportArchiveReader } from './reportArchiveReader';
import { useReportArchive } from './useReportArchive';
import { salesDateFilter } from './reportDateRange';`);
const a=s.indexOf(' const today=businessDateKey()'),b=s.indexOf(' const historyTotal=',a);
if(a<0||b<0)throw Error('State anchors missing');
s=s.slice(0,a)+` const {user}=useAuth();
 const today=businessDateKey(),[period,setPeriod]=useState('month'),[day,setDay]=useState(today),[person,setPerson]=useState('all');
 const [from,setFrom]=useState(periodBounds(today,'month')[0]),[to,setTo]=useState(periodBounds(today,'month')[1]),[query,setQuery]=useState(''),[status,setStatus]=useState('all'),[page,setPage]=useState(0),[saleId,setSaleId]=useState<string|null>(null),[rank,setRank]=useState('pieces'),[refreshKey,setRefreshKey]=useState(0);
 const [start,end]=periodBounds(day,period);
 const read=useMemo(()=>createReportArchiveReader(),[]);
 const summarySelection=useMemo(()=>({from:start,to:end,day,period}),[start,end,day,period]);
 const historySelection=useMemo(()=>({from,to}),[from,to]);
 const rangeError=useMemo(()=>{try{salesDateFilter(historySelection);return '';}catch(error){return String((error as Error).message);}},[historySelection]);
 const invalid=Boolean(rangeError);
 const summary=useReportArchive(summarySelection,refreshKey,read);
 const archive=useReportArchive(historySelection,refreshKey,read,!invalid);
 const source=summary.source,loading=summary.loading||(!invalid&&archive.loading),error=summary.error;
 const confirmed=summary.selection,historyConfirmed=archive.selection;
 const summaryPending=confirmed.from!==start||confirmed.to!==end;
 const historyPending=historyConfirmed.from!==from||historyConfirmed.to!==to;
 useEffect(()=>{setPerson('all');setSaleId(null);setQuery('');setPage(0);},[user?.id]);
 const sales=useMemo(()=>source?buildSalesReport(source):[],[source]);
 const historySales=useMemo(()=>archive.source?buildSalesReport(archive.source):[],[archive.source]);
 const people=useMemo(()=>{const names=new Map([...sales,...historySales].map(s=>[s.sellerId,s.sellerName]));if(person!=='all'&&!names.has(person))names.set(person,'Persona seleccionada');return [...names.entries()].sort((a,b)=>a[1].localeCompare(b[1]));},[sales,historySales,person]);
 const periodSales=useMemo(()=>sales.filter(s=>!s.cancelled&&s.day>=confirmed.from&&s.day<=confirmed.to&&(person==='all'||s.sellerId===person)),[sales,confirmed.from,confirmed.to,person]),total=useMemo(()=>salesTotal(periodSales),[periodSales]),pieces=useMemo(()=>periodSales.flatMap(s=>s.lines).reduce((n,l)=>n+l.quantity,0),[periodSales]),incomplete=useMemo(()=>periodSales.filter(s=>s.incomplete).length,[periodSales]);
 const filtered=useMemo(()=>invalid?[]:filterHistory(historySales,historyConfirmed.from||'',historyConfirmed.to||'',person,query,status),[historySales,historyConfirmed.from,historyConfirmed.to,person,query,status,invalid]),pages=Math.max(1,Math.ceil(filtered.length/10)),current=Math.min(page,pages-1),shown=filtered.slice(current*10,current*10+10),selected=useMemo(()=>filtered.find(s=>s.id===saleId),[filtered,saleId]);
`+s.slice(b);
replace('onClick={()=>void refresh()}','onClick={()=>setRefreshKey(value=>value+1)}');
replace('No se pudo actualizar el historial','No se pudo actualizar el resumen');
replace(' <div className="mr-period-heading"><strong>{reportDate(start)}{start!==end?\' – \'+reportDate(end):\'\'}</strong>',` {summaryPending&&<p role="status" className="report-warning">{summary.loading?'Consultando el periodo solicitado…':'El periodo nuevo no está confirmado.'} Se conserva el resumen anterior con sus fechas.</p>}
 <div className="mr-period-heading"><strong>{reportDate(confirmed.from)}{confirmed.from!==confirmed.to?' – '+reportDate(confirmed.to):''}</strong>`);
replace('<Chart sales={periodSales} day={day} period={period}/>','<Chart sales={periodSales} day={confirmed.day} period={confirmed.period}/>');
replace("{period==='day'?'Ventas por horario · bloques de 4 horas':period==='month'?'Ventas en bloques de 7 días':'Ventas de lunes a domingo'}","{confirmed.period==='day'?'Ventas por horario · bloques de 4 horas':confirmed.period==='month'?'Ventas en bloques de 7 días':'Ventas de lunes a domingo'}");
replace('<div className="mr-history-filters">',`{archive.error&&<p role="alert" className="report-warning">No se pudo actualizar el historial. {archive.error} {archive.source?'Se conserva la consulta anterior: '+(historyConfirmed.from||'inicio')+' a '+(historyConfirmed.to||'hoy')+'.':'No hay una consulta confirmada.'}</p>}
 {historyPending&&!invalid&&<p role="status" className="report-warning">{archive.loading?'Consultando las fechas solicitadas…':'Las fechas nuevas no están confirmadas.'} {archive.source?'Todavía se muestra la consulta de '+(historyConfirmed.from||'inicio')+' a '+(historyConfirmed.to||'hoy')+'.':''}</p>}
 <div className="mr-history-filters">`);
replace('La fecha de inicio debe ser anterior o igual a la fecha final.</p>}<div className="mr-history-summary"','{rangeError}</p>}{archive.source&&!invalid&&<div className="mr-history-summary"');
replace('(sin canceladas)</small></strong></div>','(sin canceladas)</small></strong></div>}');
replace("{invalid?'Corrige las fechas para consultar.':'No se encontraron ventas con estos filtros.'}","{invalid?'Corrige las fechas para consultar.':!archive.source?archive.loading?'Consultando las ventas de estas fechas…':'El historial no está disponible. Reintenta con conexión.':'No se encontraron ventas con estos filtros.'}");
replace('<div className="mr-history-pagination">','{archive.source&&!invalid&&<div className="mr-history-pagination">');
replace('</div></div>{selected&&<Detail','</div></div>}{selected&&<Detail');
replace('Sus fechas son independientes del resumen. Las ventas anteriores siguen disponibles.','Al abrir se consulta este mes. Las fechas son independientes del resumen y puedes consultar todo el historial.');
replace('<option value="all">Todo el equipo</option>{people.map','<option value="all">Todo el equipo</option>{people.map');
fs.writeFileSync(p,s);
console.log('Separated period summary and historical date reads; retained filters, ranking, detail and full-history access.');
