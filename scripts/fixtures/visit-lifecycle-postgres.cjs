const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
async function fixture(){
 const {PGlite}=await import('@electric-sql/pglite'),db=new PGlite();
 const ids=Object.fromEntries(['admin','supervisor','foreignSupervisor','seller','foreignSeller','operator','foreignOperator','store','foreignStore','route','product'].map(k=>[k,randomUUID()]));
 const {admin,supervisor,foreignSupervisor,seller,operator,store,foreignStore,route}=ids;
 try{
 await db.exec(`create role anon;create role authenticated;create schema auth;create schema sync_private;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create function sync_private.can_sell(op uuid,s uuid) returns boolean language sql stable as $$select auth.uid()=s and op='${operator}'::uuid$$;
 create function sync_private.can_supervise(op uuid) returns boolean language sql stable as $$select op='${operator}'::uuid and auth.uid() in ('${admin}'::uuid,'${supervisor}'::uuid)$$;
 create function sync_private.is_member(op uuid) returns boolean language sql stable as $$select op='${operator}'::uuid$$;
 create function sync_private.has_role(names text[]) returns boolean language sql stable as $$select
   auth.uid()='${admin}'::uuid and 'Administrador'=any(names) or auth.uid() in ('${supervisor}'::uuid,'${foreignSupervisor}'::uuid) and 'Supervisor'=any(names)
   or auth.uid()='${seller}'::uuid and 'Prospector'=any(names)$$;
 grant usage on schema auth,sync_private to authenticated;grant execute on all functions in schema auth,sync_private to authenticated;
 create table public.visits(id uuid primary key,client_uuid uuid unique,visit_number bigint generated always as identity,
  store_id uuid not null,seller_id uuid not null,operator_id uuid,route_id uuid,route_plan_id uuid,route_plan_stop_id uuid,
  status text not null default 'pendiente' constraint visits_status_check check(status in ('pendiente','en_curso','cerrada','cancelada','synced','conflict')),
  arrival_at timestamptz,departure_at timestamptz,arrival_latitude numeric(10,7),arrival_longitude numeric(10,7),departure_latitude numeric(10,7),departure_longitude numeric(10,7),
  device_id text,idempotency_key text,sync_status text default 'synced',created_at timestamptz not null default now(),updated_at timestamptz not null default now(),deleted_at timestamptz);
 alter table public.visits enable row level security;
 create policy visit_read on public.visits for select to authenticated using(seller_id=auth.uid() or sync_private.can_supervise(operator_id));
 create policy visit_insert on public.visits for insert to authenticated with check(sync_private.can_sell(operator_id,seller_id));
 create policy visit_update on public.visits for update to authenticated using(sync_private.can_sell(operator_id,seller_id)) with check(sync_private.can_sell(operator_id,seller_id));
 grant select,insert,update on public.visits to authenticated;grant usage,select on all sequences in schema public to authenticated;
 create table public.stores(id uuid primary key,name text);insert into public.stores values('${store}','Tienda de ejemplo'),('${foreignStore}','Otra tienda');
 create table public.user_profiles(id uuid primary key,user_id uuid,full_name text);insert into public.user_profiles values('${admin}','${admin}','Administración de ejemplo');
 create table public.seller_journeys(id uuid primary key,seller_id uuid,operator_id uuid,route_id uuid,started_at timestamptz,status text,additional_request_id uuid,deleted_at timestamptz);
 create table sync_private.denue_plans(id uuid,payload jsonb,assignee uuid);
 create table sync_private.denue_leads(id uuid,plan_id uuid,operator_id uuid,store_id uuid,owner_id uuid,business_id text,payload jsonb);
 create function sync_private.prospector_day_stores(r uuid,s uuid,d date) returns table(store_id uuid) language sql as $$select '${store}'::uuid where r='${route}'::uuid$$;
 `);
 const schema=require('./public-schema-20261010.json');
 for(const name of ['sales','sale_items','payments','movements','change_headers','change_items']){
  const table=schema.find(t=>t.name===name);const columns=table.columns.map(c=>`${c.name} ${c.type}${c.name==='id'?' primary key':c.name==='visit_id'?' references public.visits(id)':c.name==='sale_id'?' references public.sales(id)':c.name==='change_id'?' references public.change_headers(id)':''}`).join(',');
  await db.exec(`create table public.${name}(${columns});grant select on public.${name} to authenticated;`);
 }
 await db.exec('grant insert,update on public.sales,public.payments,public.movements,public.sale_items to authenticated');
 const read=file=>fs.readFileSync(path.join(__dirname,'../../supabase/migrations',file),'utf8');
 await db.exec(read('20261015052256_sync_visit_domain_contract.sql'));
 await db.exec(read('20261016173330_sync_visit_null_deleted_metadata.sql'));
 const guard=read('20261117192341_denue_commercial_workspace.sql');const start=guard.indexOf('create or replace function sync_private.guard_additional_journey_visit()');
 await db.exec(guard.slice(start,guard.indexOf('end $$;',start)+8));
 await db.exec('create trigger guard_additional_journey_visit before insert or update on public.visits for each row execute function sync_private.guard_additional_journey_visit()');
 await db.exec(read('20261208052311_visit_lifecycle_review.sql'));
 await db.exec(`create table public.route_closures(id uuid primary key,journey_id uuid,seller_id uuid,operator_id uuid,sync_manifest jsonb,daily_closure_status text,daily_closure_snapshot jsonb,started_at timestamptz,closed_at timestamptz,deleted_at timestamptz);
 create table public.journey_historical_recoveries(id uuid primary key,seller_id uuid,summary jsonb,original_finished_at timestamptz,administrative_finished_at timestamptz);
 grant select on public.route_closures,public.journey_historical_recoveries,public.seller_journeys to authenticated;
 alter table public.seller_journeys add column finished_at timestamptz;`);
 await db.exec(fs.readFileSync(path.join(__dirname,'migrations/guard_sealed_journey_write_20261208.sql'),'utf8'));
 for(const table of ['visits','sales','sale_items','payments','movements','change_headers','change_items','seller_journeys'])await db.exec(`create trigger guard_sealed_journey_write before insert or update or delete on public.${table} for each row execute function sync_private.guard_sealed_journey_write()`);
 const manifest=read('20261016221224_journey_completeness_seal.sql');
 await db.exec(manifest.slice(manifest.indexOf('create function sync_private.manifest_time'),manifest.indexOf('create function sync_private.verify_journey_manifest')));
 await db.exec(read('20261208145559_visit_lifecycle_sealed_metadata.sql'));
 async function actor(id,role='authenticated'){await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id||'']);await db.exec('set role '+role);}
 async function insert(table,row){const keys=Object.keys(row);await db.query(`insert into public.${table}(${keys.join(',')}) values(${keys.map((_,i)=>'$'+(i+1)).join(',')})`,Object.values(row));}
 async function visit(extra={}){await actor(null,'postgres');const row={id:randomUUID(),seller_id:seller,operator_id:operator,store_id:store,route_id:route,status:'en_curso',domain_state:'EN_PRIMER_INTENTO',arrival_at:'2020-01-02T12:00:00Z',created_at:'2020-01-02T12:00:00Z',...extra};await insert('visits',row);return row;}
 async function command(c,body={}){return(await db.query('select public.visit_review_command($1,$2::jsonb) result',[c,JSON.stringify(body)])).rows[0].result;}
 async function finance(v){await actor(null,'postgres');const sale=randomUUID();await insert('sales',{id:sale,visit_id:v.id,seller_id:seller,store_id:store,seller_operator_id:operator,status:'cobrada',sale_type:'contado',subtotal:140,discount_total:0,total:140});
  await insert('sale_items',{id:randomUUID(),sale_id:sale,product_id:ids.product,quantity:10,unit_price:14,discount_amount:0,subtotal:140});
  await insert('payments',{id:randomUUID(),visit_id:v.id,seller_id:seller,store_id:store,status:'capturado',amount:140,paid_at:'2020-01-02T13:00:00Z'});
  await insert('movements',{id:randomUUID(),visit_id:v.id,seller_id:seller,store_id:store,product_id:ids.product,quantity:-10,reason:'SALIDA_VENTA_VENDEDOR'});
 }
 async function fingerprints(){await actor(null,'postgres');const rows={};for(const name of ['sales','sale_items','payments','movements','change_headers','change_items'])rows[name]=(await db.query(`select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]') rows from public.${name} x`)).rows[0].rows;return rows;}
 return{db,ids,actor,insert,visit,command,finance,fingerprints,close:()=>db.close()};
 }catch(e){await db.close();throw e;}
}
module.exports={fixture};
