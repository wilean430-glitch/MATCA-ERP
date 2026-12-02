begin;
create function public.list_inventory_transfer_targets(p_source uuid)
returns table(id uuid,code text,name text,active boolean)
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or not sync_private.can_warehouse(p_source) then
    raise exception 'Warehouse permission required' using errcode='42501';
  end if;
  return query select o.id,o.code,o.name,o.active from public.operators o where o.active and o.id<>p_source order by o.name,o.id;
end; $$;
revoke all on function public.list_inventory_transfer_targets(uuid) from public,anon;
grant execute on function public.list_inventory_transfer_targets(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
