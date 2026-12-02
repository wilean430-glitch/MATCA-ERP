const fs=require('node:fs'),base='work/team-production-block-review-20261107/';
function team(file){let s=fs.readFileSync(file,'utf8').replaceAll('\r','');const replace=(from,to)=>{if(!s.includes(from))throw Error('Team anchor missing '+from.slice(0,75));s=s.replace(from,to);};
replace("import { useEffect, useState } from 'react';","import { useEffect, useMemo, useState } from 'react';\nimport { ListPagination, useListPage } from '@/components/navigation/ListPagination';\nimport { useTeamDirectory } from '@/features/team/useTeamDirectory';\nimport { indexTeam } from '@/features/team/teamProjection';");
replace("import { useAuth } from '@/app/providers/AuthProvider';\n",'');
replace('  const { user } = useAuth();','  const directory = useTeamDirectory();');
const start=s.indexOf('  const [data, setData]'),end=s.indexOf('  const selected = people.find',start);if(start<0||end<0)throw Error('Team state anchors missing');
s=s.slice(0,start)+`  const { data: snapshot, error, loading } = directory;
  const [query, setQuery] = useState(''), [area, setArea] = useState('all'), [status, setStatus] = useState('active');
  useEffect(() => { setQuery(''); setArea('all'); setStatus('active'); }, [directory.scope]);
  const people = snapshot?.people ?? [];
  const index = useMemo(() => indexTeam(people), [snapshot?.people]);
  const counts = useMemo(() => Object.fromEntries(Object.entries(index.groups).map(([key,rows]) => [key, rows.filter(p => status==='all'||p.is_active===(status==='active')).length])), [index,status]);
  const { visible, ordered, areaTotals } = useMemo(() => {
    const term=query.trim().toLocaleLowerCase('es');
    const visible=index.groups[group].filter(p=>(status==='all'||p.is_active===(status==='active'))
      &&(group!=='Produccion'||area==='all'||(p.area??'unassigned')===area)&&index.search.get(p.user_id)!.includes(term));
    const buckets=Object.fromEntries(Object.keys(areaNames).map(key=>[key,[] as TeamPerson[]]));
    for(const person of visible) (buckets[person.area??'unassigned']??buckets.unassigned).push(person);
    return {visible,ordered:group==='Produccion'?Object.values(buckets).flat():visible,areaTotals:Object.fromEntries(Object.entries(buckets).map(([key,rows])=>[key,rows.length]))};
  },[index,group,status,area,query]);
  const page=useListPage(ordered,JSON.stringify([directory.scope,group,status,area,query]));
  const sections=useMemo(()=>group==='Produccion'?Object.entries(areaNames).map(([key,label])=>({key,label,total:areaTotals[key],people:page.visible.filter(p=>(p.area??'unassigned')===key)})):[{key:group,label:teamGroups[group],total:visible.length,people:page.visible}],[group,areaTotals,page.visible,visible.length]);
`+s.slice(end);
replace("  const selected = people.find(p => p.user_id === params.get('person') && p.roles.includes(group));","  const person = index.byId.get(params.get('person') ?? '');\n  const selected = person?.roles.includes(group) ? person : undefined;");
s=s.replaceAll('setRevision(n => n + 1)','void directory.refresh()');
replace("people.filter(p => p.roles.includes(key as TeamGroup) && matchingStatus(p)).length","counts[key]");
replace("{error && <div className=\"staff-error\" role=\"alert\">{error}","{error && <div className=\"staff-error\" role=\"alert\">{error}{snapshot && <p>Se conserva la última consulta confirmada; no se pudo actualizar.</p>}");
replace('    <div className="team-groups"',`    {snapshot && <p className="staff-muted" role="status">{loading?'Actualizando equipo…':'Última consulta: '+new Date(directory.loadedAt).toLocaleTimeString('es-MX',{hour:'2-digit',minute:'2-digit'})}</p>}
    <div className="team-groups"`);
replace('{section.people.length} {section.people.length === 1', '{section.total} {section.total === 1');
const endMarker='      </section>)}\n    </section>';replace(endMarker,'      </section>)}\n      <ListPagination pagination={page} label="Paginación de equipo"/>\n    </section>');
fs.writeFileSync(file,s);}
function employee(file){let s=fs.readFileSync(file,'utf8').replaceAll('\r','');const replace=(from,to)=>{if(!s.includes(from))throw Error('Employee anchor missing '+from.slice(0,70));s=s.replace(from,to);};
replace('data.payments.filter(p => p.worker_id === data.actor_id).map','paymentPage.visible.map');
replace('!data.payments.some(p => p.worker_id === data.actor_id)','!ownPayments.length');
replace('Sin pagos registrados.</p>}</section>','Sin pagos registrados.</p>}<ListPagination pagination={paymentPage} label="Paginación de mis pagos"/></section>');
replace('{ownWeeks.map(w =>','{weekPage.visible.map(w =>');
replace('<strong>{staffMoney(Number(w.pending))}</strong></div>)}</section>','<strong>{staffMoney(Number(w.pending))}</strong></div>)}<ListPagination pagination={weekPage} label="Paginación de mis semanas"/></section>');
fs.writeFileSync(file,s);}
team(base+'src/pages/TeamPage.tsx');employee(base+'src/features/production/StaffWorkspace.tsx');
fs.writeFileSync('outputs/team-production-block-review-20261107/transform-functions.cjs','module.exports={team:'+team.toString()+',employee:'+employee.toString()+'};');
console.log('Prepared Team indexing/pagination and employee pay/week pages.');
