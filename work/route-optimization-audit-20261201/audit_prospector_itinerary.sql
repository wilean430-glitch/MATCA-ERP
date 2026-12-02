CREATE OR REPLACE FUNCTION sync_private.audit_prospector_itinerary()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if auth.uid() is null then raise exception 'Sesion requerida.' using errcode='42501'; end if;
  if tg_op='UPDATE' and to_jsonb(new)=to_jsonb(old) then return new; end if;
  insert into public.prospector_itinerary_audit(route_id,seller_id,operator_id,actor_id,source_table,previous_value,confirmed_value)
    values(new.route_id,new.seller_id,new.operator_id,auth.uid(),tg_table_name,case when tg_op='UPDATE' then to_jsonb(old) end,to_jsonb(new));
  return new;
end $function$

