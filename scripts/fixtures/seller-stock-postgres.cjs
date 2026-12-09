const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

async function fixture(options = {}) {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = options.db || new PGlite();
  const seller = randomUUID(), admin = randomUUID(), outsider = randomUUID(), operator = randomUUID();
  const visitId = randomUUID(), store = randomUUID(), product = randomUUID(), secondProduct = randomUUID();
  const saleId = randomUUID();
  {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth; create schema sync_private;
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      create function sync_private.can_supervise(operator_uuid uuid) returns boolean language sql stable as
        $$ select auth.uid()='${admin}'::uuid and operator_uuid='${operator}'::uuid $$;
      grant usage on schema auth,sync_private to authenticated;
      create table public.products(id uuid primary key,current_stock integer,owner_operator_id uuid);
      create table public.operators(id uuid primary key,code text);
      create table public.commercial_agreements(id uuid primary key,owner_operator_id uuid,seller_operator_id uuid,active boolean);
      create table public.visits(id uuid primary key,seller_id uuid,store_id uuid,operator_id uuid,deleted_at timestamptz);
      create table public.sales(id uuid primary key,client_uuid uuid unique,visit_id uuid references public.visits,
        store_id uuid,seller_id uuid,sale_number bigint generated always as identity,sale_type text not null default 'contado',status text not null default 'capturada',
        subtotal numeric not null,discount_total numeric not null,total numeric not null,sold_at timestamptz,
        sync_status text,idempotency_key text unique,seller_operator_id uuid,updated_at timestamptz default now(),
        deleted_at timestamptz,superseded_by uuid,seller_flow_remission_printed_at timestamptz,seller_flow_remission_hash text,
        seller_flow_receipt_printed_at timestamptz,seller_flow_receipt_print_channel text);
      create table public.sale_items(id uuid primary key,sale_id uuid references public.sales,product_id uuid references public.products,
        quantity integer check(quantity>0),unit_price numeric,discount_amount numeric default 0,subtotal numeric,
        owner_operator_id uuid,custodian_operator_id uuid,commercial_agreement_id uuid,deleted_at timestamptz,superseded_by uuid,
        updated_at timestamptz default now());
      create table public.payments(id uuid primary key,visit_id uuid,deleted_at timestamptz);
      create table public.seller_journeys(seller_id uuid,started_at timestamptz,finished_at timestamptz);
      create function public.fill_item_operator() returns trigger language plpgsql as $$ begin
        new.owner_operator_id=coalesce(new.owner_operator_id,'${operator}'::uuid);
        new.custodian_operator_id=coalesce(new.custodian_operator_id,'${operator}'::uuid); return new; end $$;
      create trigger defaults before insert on public.sale_items for each row execute function public.fill_item_operator();
      grant all on all tables in schema public to authenticated;
      grant usage on all sequences in schema public to authenticated;
      insert into public.products values('${product}',43,'${operator}'),('${secondProduct}',20,'${operator}');
      insert into public.operators values('${operator}','MATCA');
      insert into public.visits values('${visitId}','${seller}','${store}','${operator}',null);
    `);

    await db.exec(fs.readFileSync(path.join(__dirname,'../../supabase/migrations/20261010074550_sync_atomic_sale.sql'),'utf8'));
    await db.exec(fs.readFileSync(path.join(__dirname,'../../supabase/migrations/20261010084726_sync_atomic_sale_updates.sql'),'utf8'));
    const guards=fs.readFileSync(path.join(__dirname,'../../supabase/migrations/20261011133846_sync_atomic_write_guards.sql'),'utf8');
    await db.exec(guards.slice(0,guards.indexOf('create function sync_private.guard_load_receipt()'))+'commit;');
    await db.exec(fs.readFileSync(path.join(__dirname,'../../supabase/migrations/20261012202250_sync_sale_generated_identity.sql'),'utf8'));
    await db.exec(fs.readFileSync(path.join(__dirname,'../../supabase/migrations/20261015013940_sync_bounded_business_conflicts.sql'),'utf8'));
    await db.exec(`
 alter table products add column deleted_at timestamptz,add column is_active boolean default true,add column is_sellable boolean default true;
 alter table visits add column domain_state text default 'EN_CURSO';
 create table user_operator_memberships(user_id uuid,operator_id uuid,active boolean);
 insert into user_operator_memberships values('${seller}','${operator}',true),('${outsider}','${operator}',true);
 create function sync_private.has_role(text[]) returns boolean language sql stable as $$select auth.uid() in ('${seller}'::uuid,'${admin}'::uuid,'${outsider}'::uuid)$$;
 create function sync_private.is_member(uuid) returns boolean language sql stable as $$select $1='${operator}'::uuid and auth.uid() in ('${seller}'::uuid,'${admin}'::uuid,'${outsider}'::uuid)$$;
 create function sync_private.can_sell(uuid,uuid) returns boolean language sql stable as $$select sync_private.can_supervise($1) or ($2=auth.uid() and sync_private.is_member($1) and sync_private.has_role(array['Vendedor','Prospector']))$$;
 create table movements(id uuid primary key,store_id uuid not null,visit_id uuid not null,seller_id uuid,product_id uuid references products,quantity numeric not null,reason text not null,notes text,created_at timestamptz default now());
 create table seller_loads(id uuid primary key,seller_id uuid,operator_id uuid,received_at timestamptz,created_at timestamptz default now(),deleted_at timestamptz,status text,closed_at timestamptz,updated_at timestamptz default now());
 create table seller_load_items(id uuid primary key,seller_load_id uuid,product_id uuid,received_quantity numeric,current_quantity numeric,deleted_at timestamptz,updated_at timestamptz default now());
 create table route_closures(id uuid primary key,seller_id uuid,operator_id uuid);
 create table route_receptions(id uuid primary key,route_closure_id uuid,inventory_returned_at timestamptz,inventory_closed_through_at timestamptz);
 create table route_reception_items(id uuid primary key,route_reception_id uuid,product_id uuid);
 create table change_headers(id uuid primary key,visit_id uuid,seller_id uuid,store_id uuid,change_type text,created_at timestamptz default now());
 create table change_items(id uuid primary key,change_id uuid,product_id uuid,direction text,quantity numeric,created_at timestamptz default now());
 grant all on all tables in schema public to authenticated;
 `);
 const baseline=JSON.parse(fs.readFileSync(path.join(__dirname,'public-schema-20261010.json'),'utf8'));
 for(const name of ['change_headers','change_items']){
  const expected=baseline.find(t=>t.name===name).columns.map(c=>c.name).sort();
  const actual=(await db.query('select column_name from information_schema.columns where table_schema=$1 and table_name=$2',['public',name])).rows.map(c=>c.column_name).sort();
  assert.deepEqual(actual,expected,'fixture must not invent change-table columns');
 }

 await db.exec(`
 alter table seller_loads add column load_plan_id uuid,add column route_plan_id uuid;
 alter table seller_load_items add column expected_quantity numeric,add column owner_operator_id uuid,add column custodian_operator_id uuid;
 create table warehouse_movements(id uuid primary key,batch_id uuid,product_id uuid,operator_id uuid,delta numeric,actor_user_id uuid,reason text);
 create table operator_inventory_movements(id uuid primary key,product_id uuid,owner_operator_id uuid,custodian_operator_id uuid,quantity numeric,direction text,movement_type text,reference_type text,reference_id uuid,actor_user_id uuid,occurred_at timestamptz);
 create table load_plans(id uuid primary key,route_id uuid);
 create function sync_private.can_warehouse(uuid) returns boolean language sql stable as $$select sync_private.can_supervise($1)$$;
 alter table sales add column created_at timestamptz default now();
 alter table visits add column route_id uuid,add column arrival_at timestamptz,add column created_at timestamptz default now();
 alter table seller_journeys add column id uuid;
 alter table route_closures add column journey_id uuid,add column sync_manifest jsonb,add column daily_closure_status text,add column daily_closure_snapshot jsonb,add column started_at timestamptz,add column closed_at timestamptz;
 grant all on all tables in schema public to authenticated;
 `);
 await db.exec(`
 alter table operators add column active boolean default true;
 create table user_profiles(user_id uuid primary key,is_active boolean,deleted_at timestamptz);
 create table roles(id uuid primary key,name text,deleted_at timestamptz);
 create table user_roles(user_id uuid,role_id uuid,deleted_at timestamptz);
 insert into user_profiles values('${seller}',true,null),('${outsider}',true,null),('${admin}',true,null);
 insert into roles values('${seller}','Vendedor',null),('${admin}','Administrador',null);
 insert into user_roles values('${seller}','${seller}',null),('${outsider}','${seller}',null),('${admin}','${admin}',null);
 grant all on all tables in schema public to authenticated;
 `);
 const sql=name=>fs.readFileSync(path.join(__dirname,'../../supabase/migrations',name),'utf8');
 const permissions=sql('20261011051816_sync_profile_permissions.sql');
 await db.exec(permissions.slice(permissions.indexOf('create or replace function sync_private.has_role('),permissions.indexOf('revoke all on function sync_private.can_read_user')));
 await db.exec(sql('20261011051203_sync_atomic_seller_load.sql'));
 await db.exec(sql('20261130072716_loads_confirmation_only.sql'));
 const direct=sql('20261016172336_direct_sale_visit_audit.sql');
 await db.exec(direct.slice(0,direct.indexOf('-- Retain every financial check'))+'commit;');
 const seal=sql('20261016221224_journey_completeness_seal.sql');
 await db.exec(seal.slice(seal.indexOf('create function sync_private.guard_sealed_journey_write()'),seal.indexOf('-- Return the stored server proof')));
 await db.exec(guards.slice(guards.indexOf('create function sync_private.guard_load_receipt()'),guards.indexOf('create function sync_private.guard_inventory_ledger()')));
 await db.exec(sql('20261019213120_admin_seller_inventory_adjustment.sql'));
 const boundary=sql('20261130195115_journey_liquidation_connection_compare.sql');
 await db.exec(boundary.slice(boundary.indexOf('create or replace function sync_private.guard_liquidation_source_boundary()'),boundary.indexOf('-- Existing confirm_route_liquidation')));
 const visit=sql('20261015052256_sync_visit_domain_contract.sql');
 await db.exec(visit.slice(visit.indexOf('create function sync_private.guard_visit_child_insert()'),visit.indexOf('create function sync_private.guard_sale_cancellation()')));
 async function actor(id,role='authenticated'){await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id||'']);await db.exec('set role '+role);}
 return {db,seller,admin,outsider,operator,visitId,store,product,secondProduct,actor};
 }
}
module.exports={fixture};
