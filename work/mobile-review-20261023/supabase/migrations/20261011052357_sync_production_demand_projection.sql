begin;
create function public.get_production_demand(p_operator uuid,p_offset integer,p_limit integer)
returns table(id text,product_id uuid,route_id uuid,route_name text,store_id uuid,store_name text,date timestamptz,quantity numeric,kind text)
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or not sync_private.can_warehouse(p_operator) then
    raise exception 'Warehouse permission required for planning demand' using errcode='42501';
  end if;
  if p_offset is null or p_offset<0 or p_limit is null or p_limit not between 1 and 1000 then
    raise exception 'Invalid planning pagination' using errcode='23514';
  end if;
  return query select d.* from (
    select 'sale:'||i.id::text id,i.product_id,v.route_id,r.name route_name,v.store_id,st.name store_name,
      coalesce(s.sold_at,s.created_at) date,i.quantity::numeric quantity,'sale'::text kind
      from public.sale_items i join public.sales s on s.id=i.sale_id join public.visits v on v.id=s.visit_id
      left join public.routes r on r.id=v.route_id left join public.stores st on st.id=v.store_id
      where v.operator_id=p_operator and v.deleted_at is null and s.deleted_at is null and s.superseded_by is null
        and i.deleted_at is null and i.superseded_by is null and i.quantity>0 and s.status not in ('cancelada','cancelled','anulada')
    union all
    select 'change:'||i.id::text,i.product_id,v.route_id,r.name,v.store_id,st.name,h.created_at,i.quantity::numeric,
      case when lower(i.direction) like '%recib%' or lower(i.direction) like '%in%' or lower(i.direction) like '%entrada%'
        then 'change_received' else 'change_delivered' end
      from public.change_items i join public.change_headers h on h.id=i.change_id join public.visits v on v.id=h.visit_id
      left join public.routes r on r.id=v.route_id left join public.stores st on st.id=v.store_id
      where v.operator_id=p_operator and v.deleted_at is null and i.quantity>0
  ) d order by d.id offset p_offset limit p_limit;
end; $$;
revoke all on function public.get_production_demand(uuid,integer,integer) from public,anon;
grant execute on function public.get_production_demand(uuid,integer,integer) to authenticated;
notify pgrst,'reload schema';
commit;
