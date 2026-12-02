create or replace function sync_private.prospect_default_cycle(
  p_store_id uuid,p_seller_id uuid,p_visit_day text,p_first_sale_at timestamptz
) returns date language plpgsql stable security invoker set search_path='' as $$
declare base date; chosen date; weekday integer;
  today date:=(now() at time zone 'America/Mexico_City')::date;
begin
  weekday:=sync_private.prospect_weekday(p_visit_day);
  if weekday is null or p_first_sale_at is null then return null; end if;
  select greatest((p_first_sale_at at time zone 'America/Mexico_City')::date,
    max((v.arrival_at at time zone 'America/Mexico_City')::date)) into base
  from public.visits v where v.store_id=p_store_id and v.seller_id=p_seller_id
    and v.deleted_at is null and v.departure_at is not null
    and v.status in('cerrada','completada','completed','closed')
    and (v.arrival_at at time zone 'America/Mexico_City')::date<=today
    and extract(dow from v.arrival_at at time zone 'America/Mexico_City')=weekday;
  chosen:=base+14;
  chosen:=chosen+((weekday-extract(dow from chosen)::integer+7)%7);
  if chosen<today then chosen:=chosen+(((today-chosen+13)/14)*14); end if;
  return chosen;
end $$;
revoke all on function sync_private.prospect_default_cycle(uuid,uuid,text,timestamptz) from public,anon;
grant execute on function sync_private.prospect_default_cycle(uuid,uuid,text,timestamptz) to authenticated;
