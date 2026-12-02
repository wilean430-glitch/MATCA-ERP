CREATE OR REPLACE FUNCTION public.prospectist_compensation_snapshot(p_user_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
 SET row_security TO 'on'
 SET statement_timeout TO '10s'
AS $function$
declare people jsonb; result jsonb; actor uuid:=auth.uid(); as_of timestamptz:=statement_timestamp(); manager boolean;
begin
  manager:=coalesce(sync_private.has_role(array['Administrador','Supervisor']),false);
  if actor is null or not (manager or coalesce(sync_private.has_role(array['Prospector','Vendedor','Socio']),false)) then
    raise exception 'No autorizado para consultar comisiones.' using errcode='42501'; end if;
  if not manager and p_user_id is not null and p_user_id<>actor then raise exception 'Solo puedes consultar tus comisiones.' using errcode='42501'; end if;
  select coalesce(jsonb_agg(sync_private.compensation_person(a.user_id,as_of)||jsonb_build_object('name',
    coalesce(nullif(p.display_name,''),nullif(p.full_name,''),'Prospectista')) order by a.user_id),'[]') into people
  from public.prospectist_compensation_accounts a left join public.user_profiles p on p.user_id=a.user_id
  where (manager or a.user_id=actor) and (p_user_id is null or a.user_id=p_user_id);
  result:=jsonb_build_object('protocol',1,'complete',true,'actorId',actor,'snapshotAt',as_of,'people',people);
  if jsonb_array_length(people)>5000 or octet_length(result::text)>20000000 then
    raise exception 'La consulta completa excede el limite de comisiones.' using errcode='54000'; end if;
  return result;
end $function$
