CREATE OR REPLACE FUNCTION sync_private.can_sell(p_operator uuid, p_seller uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select sync_private.can_supervise(p_operator) or (p_seller=auth.uid() and sync_private.is_member(p_operator)
    and sync_private.has_role(array['Vendedor','Prospector']))
$function$;

