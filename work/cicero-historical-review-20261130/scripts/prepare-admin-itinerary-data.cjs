const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict');const dir='outputs/weekly-route-audit-20261113';
const road=JSON.parse(fs.readFileSync(`${dir}/road-preview.json`)),stock=JSON.parse(fs.readFileSync(`${dir}/preview-data-36.json`));
const file=`${dir}/approved-admin-itinerary.json`;let plan=fs.existsSync(file)?JSON.parse(fs.readFileSync(file)):null;
if(!plan){plan={id:crypto.randomUUID(),user_id:'d098f850-9555-4012-8c57-be46a7ee9f6e',operator_id:'9eb71413-8d16-4f6a-84cc-19dd6588f7bc',title:'Pendientes · 9 al 15 de noviembre',active:true,payload:{origin:road.origin,geometry:road.geometry,meters:road.meters,seconds:road.seconds,stops:road.stops.map(s=>({store_id:s.id,name:s.name,code:s.code,number:s.order,lat:s.location.lat,lon:s.location.lon})),load:stock.products.map(p=>({product_id:p.id,name:p.name,base:p.base,recommended:p.recommended})),source:'Propuesta revisada y aprobada por el administrador; Los Angelitos excluida',estimated_store_ids:stock.rows.filter(s=>s.estimated).map(s=>s.id)}};fs.writeFileSync(file,JSON.stringify(plan,null,2));}
assert.equal(plan.payload.stops.length,36);assert.equal(new Set(plan.payload.stops.map(s=>s.store_id)).size,36);assert(plan.payload.stops.every(s=>s.code!=='MAT00001'));assert.equal(plan.payload.load.reduce((n,p)=>n+p.recommended,0),675);
const quote=x=>"'"+String(x).replace(/'/g,"''")+"'",payload=quote(JSON.stringify(plan.payload));
const sql=`begin;
do $checks$ begin
 if not exists(select 1 from public.user_roles ur join public.roles r on r.id=ur.role_id where ur.user_id=${quote(plan.user_id)}::uuid and ur.deleted_at is null and r.name='Administrador') then raise exception 'Administrator not found';end if;
 if (select count(*) from public.stores s join jsonb_array_elements(${payload}::jsonb->'stops') p on s.id=(p->>'store_id')::uuid where s.owner_operator_id=${quote(plan.operator_id)}::uuid and s.deleted_at is null)<>36 then raise exception 'Store scope changed';end if;
end $checks$;
insert into public.admin_visit_itineraries(id,user_id,operator_id,title,active,payload) values(${quote(plan.id)}::uuid,${quote(plan.user_id)}::uuid,${quote(plan.operator_id)}::uuid,${quote(plan.title)},true,${payload}::jsonb) on conflict(id) do nothing;
do $checks$ begin
 if not exists(select 1 from public.admin_visit_itineraries where id=${quote(plan.id)}::uuid and user_id=${quote(plan.user_id)}::uuid and operator_id=${quote(plan.operator_id)}::uuid and payload=${payload}::jsonb) then raise exception 'Saved plan differs from approved preview';end if;
end $checks$;
commit;`;
fs.writeFileSync(`${dir}/save-approved-admin-itinerary.sql`,sql);console.log(JSON.stringify({id:plan.id,stops:plan.payload.stops.length,recommended:675}));
