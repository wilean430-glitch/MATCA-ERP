begin;
set local lock_timeout='3s';
-- OR is commutative, including NULL: permissions are identical.
-- Check the common owner path first; its membership and active-role gates stay.
-- No role cache, RLS policy, grant, table or business-row changes.
do $owner_guard$
declare p record;
begin
  select * into p from pg_proc where oid='sync_private.can_sell(uuid,uuid)'::regprocedure;
  if p.prosecdef or p.provolatile<>'s' or p.proconfig is distinct from array['search_path=""']::text[]
    or regexp_replace(p.prosrc,'\s+',' ','g') <> all(array[
      regexp_replace('
  select sync_private.can_supervise(p_operator) or (p_seller=auth.uid() and sync_private.is_member(p_operator)
    and sync_private.has_role(array[''Vendedor'',''Prospector'']))
','\s+',' ','g'),
      regexp_replace('
  select (p_seller=auth.uid() and sync_private.is_member(p_operator)
    and sync_private.has_role(array[''Vendedor'',''Prospector''])) or sync_private.can_supervise(p_operator)
','\s+',' ','g')]) then
    raise exception 'can_sell definition drift; refusing unreviewed permission change';
  end if;
end;
$owner_guard$;
CREATE OR REPLACE FUNCTION sync_private.can_sell(p_operator uuid, p_seller uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select (p_seller=auth.uid() and sync_private.is_member(p_operator)
    and sync_private.has_role(array['Vendedor','Prospector'])) or sync_private.can_supervise(p_operator)
$function$;
commit;

