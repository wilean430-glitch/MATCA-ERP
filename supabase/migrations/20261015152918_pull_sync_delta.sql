begin;

-- Protocol 1 is a complete reconciliation, not a timestamp cursor. All source,
-- permission, nested-row and removal reads below share one statement snapshot.
create function public.pull_sync_delta(
  p_known jsonb default '[]'::jsonb,
  p_include_team boolean default false,
  p_include_planning boolean default false
)
returns jsonb
language plpgsql stable security invoker
set search_path = ''
set row_security = on
set timezone = 'UTC'
set datestyle = 'ISO, YMD'
as $function$
declare
  -- These are remote SQL table names, never client cache names. Auxiliary
  -- routes, locations and load plans are embedded, not separate protocol rows.
  sources constant text[] := array[
    'products','stores','operators','user_operator_memberships',
    'operator_products','operator_inventory_stock','commercial_agreements',
    'settlements','settlement_items','prospects','prospect_followups',
    'route_assignments','route_stores','sales','sale_items','payments','visits',
    'seller_journeys','route_executions','change_headers','change_items','movements',
    'seller_loads','seller_load_items','route_closures','route_closure_items',
    'route_receptions','route_reception_items','prospectist_commission_payments',
    'smart_production_orders','smart_production_order_items','route_load_proposals',
    'route_load_proposal_items','warehouse_orders','warehouse_movements'
  ];
  source_name text;
  row_expression text;
  union_sql text := '';
  result jsonb;
  authorized boolean;
  full_bytes bigint;
  output_rows bigint;
begin
  if p_include_team is null or p_include_planning is null
    or p_known is null or jsonb_typeof(p_known) <> 'array' then
    raise exception using errcode='22023', message='pull_sync_delta: expected known array and non-null flags';
  end if;
  if jsonb_array_length(p_known) > 50000 then
    raise exception using errcode='54000', message='pull_sync_delta: known exceeds 50000 rows';
  end if;
  if exists(select 1 from jsonb_array_elements(p_known) e
    where jsonb_typeof(e) <> 'object'
      or jsonb_typeof(e->'table') is distinct from 'string'
      or jsonb_typeof(e->'id') is distinct from 'string'
      or jsonb_typeof(e->'hash') is distinct from 'string'
      or not coalesce(e->>'table'=any(sources),false)
      or not coalesce(e->>'id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',false)
      or not coalesce(e->>'hash' ~* '^[0-9a-f]{32}$',false)) then
    raise exception using errcode='22023', message='pull_sync_delta: invalid known table, UUID or MD5';
  end if;
  if exists(select 1 from jsonb_array_elements(p_known) e
    where e - array['table','id','hash'] <> '{}'::jsonb)
    or exists(select 1 from jsonb_array_elements(p_known) e
      group by e->>'table',(e->>'id')::uuid having count(*) > 1) then
    raise exception using errcode='22023', message='pull_sync_delta: extra known fields or duplicate table/UUID';
  end if;

  -- Only static identifiers/expressions enter the SQL text. Caller data is bound.
  foreach source_name in array sources loop
    row_expression := 'to_jsonb(s)';
    case source_name
      when 'stores' then
        row_expression := 'to_jsonb(s) || jsonb_build_object(''store_locations'', coalesce((select jsonb_agg(to_jsonb(l) order by l.id) from public.store_locations l where l.store_id=s.id and l.deleted_at is null),''[]''::jsonb))';
      when 'user_operator_memberships' then
        row_expression := 'to_jsonb(s) || jsonb_build_object(''operators'',(select to_jsonb(o) from s_operators o where o.id=s.operator_id))';
      when 'operator_products' then
        row_expression := 'to_jsonb(s) || jsonb_build_object(''products'',(select to_jsonb(p) from s_products p where p.id=s.product_id))';
      when 'operator_inventory_stock' then
        row_expression := 'to_jsonb(s) || jsonb_build_object(''products'',(select jsonb_build_object(''name'',p.name,''sku'',p.sku,''sale_price'',p.sale_price) from s_products p where p.id=s.product_id))';
      when 'route_assignments' then
        row_expression := 'to_jsonb(s) || jsonb_build_object(''routes'',(select to_jsonb(r) from scoped_routes r where r.id=s.route_id))';
      when 'route_stores' then
        row_expression := 'to_jsonb(s) || jsonb_build_object(''stores'',(select to_jsonb(t) || jsonb_build_object(''store_locations'',coalesce((select jsonb_agg(to_jsonb(l) order by l.id) from public.store_locations l where l.store_id=t.id and l.deleted_at is null),''[]''::jsonb)) from s_stores t where t.id=s.store_id))';
      when 'seller_loads' then
        row_expression := 'to_jsonb(s) || jsonb_build_object(''load_plans'',(select jsonb_build_object(''route_id'',p.route_id) from public.load_plans p where p.id=s.load_plan_id and p.deleted_at is null),''route_id'',coalesce((select p.route_id from public.load_plans p where p.id=s.load_plan_id and p.deleted_at is null),s.route_plan_id))';
      else null;
    end case;
    union_sql := union_sql || case when union_sql='' then '' else ' union all ' end
      || format('select %L::text as table_name,s.id,%s as row from %I s',
        source_name,row_expression,'s_'||source_name);
  end loop;

  execute $query$
    with role_names as materialized (
      select r.name from public.user_roles ur join public.roles r on r.id=ur.role_id
      where ur.user_id=auth.uid() and ur.deleted_at is null and r.deleted_at is null
    ), actor as materialized (
      select auth.uid() as user_id,
        auth.uid() is not null
        and exists(select 1 from public.user_profiles p where p.user_id=auth.uid() and p.is_active and p.deleted_at is null)
        and exists(select 1 from role_names where name in ('Administrador','Supervisor','Vendedor','Prospector','Produccion','Socio'))
        and (not $2 or exists(select 1 from role_names where name in ('Administrador','Supervisor')))
        and (not $3 or exists(select 1 from role_names where name in ('Administrador','Produccion'))) as allowed
    ), s_operators as materialized (
      select o.* from public.operators o cross join actor a
      where a.allowed and o.active and exists(select 1 from public.user_operator_memberships m
        where m.user_id=a.user_id and m.operator_id=o.id and m.active)
    ), s_user_operator_memberships as materialized (
      select m.* from public.user_operator_memberships m cross join actor a
      where a.allowed and m.user_id=a.user_id and m.active and m.operator_id in(select id from s_operators)
    ), scoped_users as materialized (
      select user_id from actor where allowed
      union
      select m.user_id from public.user_operator_memberships m
      where $2 and m.active and m.operator_id in(select id from s_operators)
    ), s_products as materialized (
      select p.* from public.products p where p.deleted_at is null and (
        p.owner_operator_id in(select id from s_operators)
        or exists(select 1 from public.operator_products op where op.product_id=p.id
          and op.active and op.operator_id in(select id from s_operators)))
    ), s_stores as materialized (
      select s.* from public.stores s where s.deleted_at is null and s.owner_operator_id in(select id from s_operators)
    ), s_operator_products as materialized (
      select p.* from public.operator_products p where p.active and p.operator_id in(select id from s_operators)
    ), s_operator_inventory_stock as materialized (
      select s.* from public.operator_inventory_stock s where s.custodian_operator_id in(select id from s_operators)
    ), s_commercial_agreements as materialized (
      select c.* from public.commercial_agreements c where c.active and
        (c.owner_operator_id in(select id from s_operators) or c.seller_operator_id in(select id from s_operators))
    ), s_settlements as materialized (
      select s.* from public.settlements s where s.owner_operator_id in(select id from s_operators)
        or s.seller_operator_id in(select id from s_operators)
    ), s_settlement_items as materialized (
      select i.* from public.settlement_items i where i.settlement_id in(select id from s_settlements)
    ), s_prospects as materialized (
      select p.* from public.prospects p where p.deleted_at is null
        and (p.prospectist_user_id in(select user_id from scoped_users) or p.assigned_to in(select user_id from scoped_users))
    ), s_prospect_followups as materialized (
      select f.* from public.prospect_followups f where f.assigned_user_id in(select user_id from scoped_users)
        and f.prospect_id in(select id from s_prospects)
    ), scoped_routes as materialized (
      select r.* from public.routes r where r.deleted_at is null and r.is_active
        and r.owner_operator_id in(select id from s_operators)
    ), s_route_assignments as materialized (
      select ra.* from public.route_assignments ra where ra.is_active
        and ra.user_id in(select user_id from scoped_users) and ra.route_id in(select id from scoped_routes)
    ), s_route_stores as materialized (
      select rs.* from public.route_stores rs where rs.deleted_at is null and rs.is_active
        and rs.store_id in(select id from s_stores)
        and rs.route_id in(select route_id from s_route_assignments)
    ), s_visits as materialized (
      select v.* from public.visits v where v.deleted_at is null
        and v.seller_id in(select user_id from scoped_users)
        and (v.operator_id in(select id from s_operators)
          or (v.operator_id is null and v.store_id in(select id from s_stores)))
    ), s_sales as materialized (
      select s.* from public.sales s where s.deleted_at is null
        and s.seller_id in(select user_id from scoped_users)
        and (s.seller_operator_id in(select id from s_operators)
          or (s.seller_operator_id is null and s.store_id in(select id from s_stores)))
    ), s_sale_items as materialized (
      select i.* from public.sale_items i where i.deleted_at is null and i.sale_id in(select id from s_sales)
    ), s_payments as materialized (
      select p.* from public.payments p where p.deleted_at is null
        and p.seller_id in(select user_id from scoped_users) and p.store_id in(select id from s_stores)
    ), s_seller_journeys as materialized (
      select j.* from public.seller_journeys j where j.deleted_at is null
        and j.seller_id in(select user_id from scoped_users)
        and (j.operator_id in(select id from s_operators)
          or (j.operator_id is null and exists(select 1 from public.routes r where r.id=j.route_id
            and r.owner_operator_id in(select id from s_operators))))
    ), s_route_executions as materialized (
      select e.* from public.route_executions e where e.deleted_at is null
        and e.seller_id in(select user_id from scoped_users)
        and (e.operator_id in(select id from s_operators)
          or (e.operator_id is null and exists(select 1 from public.routes r where r.id=e.route_id
            and r.owner_operator_id in(select id from s_operators))))
    ), s_change_headers as materialized (
      select c.* from public.change_headers c where c.seller_id in(select user_id from scoped_users)
        and c.store_id in(select id from s_stores)
    ), s_change_items as materialized (
      select i.* from public.change_items i where i.change_id in(select id from s_change_headers)
    ), s_movements as materialized (
      -- Legacy inventory ledger rows may have no visit or store. Product access
      -- supplies their operator boundary without discarding that raw evidence.
      select m.* from public.movements m where m.seller_id in(select user_id from scoped_users)
        and m.product_id in(select id from s_products)
        and (m.store_id is null or m.store_id in(select id from s_stores))
    ), s_seller_loads as materialized (
      select l.* from public.seller_loads l where l.deleted_at is null
        and l.seller_id in(select user_id from scoped_users)
        and (l.operator_id in(select id from s_operators)
          or (l.operator_id is null and exists(select 1 from public.load_plans p
            join public.routes r on r.id=p.route_id where p.id=l.load_plan_id
            and r.owner_operator_id in(select id from s_operators))))
    ), s_seller_load_items as materialized (
      select i.* from public.seller_load_items i where i.deleted_at is null and i.seller_load_id in(select id from s_seller_loads)
    ), s_route_closures as materialized (
      select c.* from public.route_closures c where c.deleted_at is null
        and c.seller_id in(select user_id from scoped_users)
        and (c.operator_id in(select id from s_operators)
          or (c.operator_id is null and exists(select 1 from public.routes r where r.id=c.route_id
            and r.owner_operator_id in(select id from s_operators))))
    ), s_route_closure_items as materialized (
      select i.* from public.route_closure_items i where i.deleted_at is null and i.route_closure_id in(select id from s_route_closures)
    ), s_route_receptions as materialized (
      select r.* from public.route_receptions r where r.route_closure_id in(select id from s_route_closures)
    ), s_route_reception_items as materialized (
      select i.* from public.route_reception_items i where i.route_reception_id in(select id from s_route_receptions)
    ), s_prospectist_commission_payments as materialized (
      select p.* from public.prospectist_commission_payments p where p.user_id in(select user_id from scoped_users)
    ), s_smart_production_orders as materialized (
      select o.* from public.smart_production_orders o where $3 and o.operator_id in(select id from s_operators)
    ), s_smart_production_order_items as materialized (
      select i.* from public.smart_production_order_items i where i.production_order_id in(select id from s_smart_production_orders)
    ), s_route_load_proposals as materialized (
      select p.* from public.route_load_proposals p where p.production_order_id in(select id from s_smart_production_orders)
        and p.route_id in(select id from scoped_routes)
    ), s_route_load_proposal_items as materialized (
      select i.* from public.route_load_proposal_items i where i.proposal_id in(select id from s_route_load_proposals)
    ), s_warehouse_orders as materialized (
      select o.* from public.warehouse_orders o where $3 and o.operator_id in(select id from s_operators)
    ), s_warehouse_movements as materialized (
      select m.* from public.warehouse_movements m where $3 and m.operator_id in(select id from s_operators)
    ), source_rows as materialized (
  $query$ || union_sql || $query$
    ), hashed as materialized (
      select table_name,id,row,md5(row::jsonb::text) as hash from source_rows
    ), known as materialized (
      select e->>'table' as table_name,(e->>'id')::uuid as id,lower(e->>'hash') as hash
      from jsonb_array_elements($1) e
    ), changed as materialized (
      select s.* from hashed s left join known k using(table_name,id) where k.hash is distinct from s.hash
    ), removed as materialized (
      select k.table_name,k.id from known k where not exists(
        select 1 from hashed s where s.table_name=k.table_name and s.id=k.id)
    ), envelope as (
      select jsonb_build_object('protocol',1,'complete',true,
        'scope',jsonb_build_object('userId',a.user_id,'includeTeam',$2,'includePlanning',$3),
        'snapshotAt',statement_timestamp(),'totalRows',(select count(*) from hashed)) as base,
        a.allowed from actor a
    )
    select base || jsonb_build_object(
      'changes',coalesce((select jsonb_agg(jsonb_build_object('table',table_name,'id',id,'hash',hash,'row',row)
        order by table_name,id) from changed),'[]'::jsonb),
      'removed',coalesce((select jsonb_agg(jsonb_build_object('table',table_name,'id',id)
        order by table_name,id) from removed),'[]'::jsonb)),
      allowed,
      -- Exact UTF-8 JSONB text size of the full response with every source row
      -- in changes and an empty removed array, including envelope/delimiters.
      octet_length((base || jsonb_build_object('changes','[]'::jsonb,'removed','[]'::jsonb))::text)::bigint
        + coalesce((select sum(octet_length(jsonb_build_object('table',table_name,'id',id,'hash',hash,'row',row)::text))
          + greatest(count(*)-1,0)*2 from hashed),0),
      (select count(*) from changed)+(select count(*) from removed)
    from envelope
  $query$ into result,authorized,full_bytes,output_rows
    using p_known,p_include_team,p_include_planning;

  if not authorized then
    raise exception using errcode='42501', message='pull_sync_delta: active app role and authorized scope required';
  end if;
  if (result->>'totalRows')::bigint > 50000 or output_rows > 100000 then
    raise exception using errcode='54000', message='pull_sync_delta: snapshot exceeds 50000 rows or output exceeds 100000 rows';
  end if;
  if full_bytes > 20000000 or octet_length(result::text) > 20000000 then
    raise exception using errcode='54000', message='pull_sync_delta: snapshot or output exceeds 20 MB';
  end if;
  return result;
end;
$function$;

revoke all on function public.pull_sync_delta(jsonb,boolean,boolean) from public,anon;
grant execute on function public.pull_sync_delta(jsonb,boolean,boolean) to authenticated;

comment on function public.pull_sync_delta(jsonb,boolean,boolean) is
  'Read-only invoker protocol 1; complete RLS-visible membership/owner snapshot, MD5 JSONB rows, client-known-only removals; 50000 rows / 20000000 UTF-8 bytes, no truncation.';

notify pgrst,'reload schema';
commit;
