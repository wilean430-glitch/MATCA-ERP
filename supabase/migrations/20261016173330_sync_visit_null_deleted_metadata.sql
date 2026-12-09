-- Downloaded visit rows carry a null tombstone. It is metadata, not a delete command.
do $migration$
declare
  definition text;
  needle text := $needle$  packet := p_visit - array['updated_at','visit_number','sync_status','completion_movement_ids'];$needle$;
  replacement text := $replacement$  packet := p_visit - array['updated_at','visit_number','sync_status','completion_movement_ids'];
  if packet->'deleted_at' = 'null'::jsonb then
    packet := packet - 'deleted_at';
  end if;$replacement$;
begin
  definition := pg_get_functiondef('public.sync_visit(jsonb,timestamptz)'::regprocedure);
  if strpos(definition,replacement)>0 then return; end if;
  if length(definition)-length(replace(definition,needle,'')) <> length(needle) then
    raise exception 'Unexpected sync_visit definition; null tombstone compatibility not applied';
  end if;
  execute replace(definition,needle,replacement);
end
$migration$;
