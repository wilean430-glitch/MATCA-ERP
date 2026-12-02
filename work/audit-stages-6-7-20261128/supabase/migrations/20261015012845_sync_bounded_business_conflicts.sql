begin;
set local lock_timeout = '5s';

-- Business conflicts must not use serialization_failure: PostgREST 14 retries it internally.
do $migration$
declare
  target record;
  function_oid oid;
  definition text;
  patched text;
  touched integer := 0;
begin
  for target in
    select * from (values
      ('sync_private.update_sale_with_items(jsonb,jsonb,timestamp with time zone,jsonb)', 1),
      ('public.confirm_route_liquidation(uuid,jsonb,jsonb,jsonb,timestamp with time zone)', 1),
      ('public.commit_warehouse_order(jsonb,jsonb,timestamp with time zone)', 1),
      ('public.commit_smart_production(jsonb,jsonb,jsonb,jsonb)', 2),
      ('public.receive_seller_load(uuid,jsonb,timestamp with time zone,timestamp with time zone)', 1)
    ) as functions(signature, expected_conflicts)
  loop
    function_oid := to_regprocedure(target.signature);
    -- Some isolated contract fixtures contain only the relevant subset of functions.
    if function_oid is null then continue; end if;
    definition := pg_get_functiondef(function_oid);
    patched := regexp_replace(definition, 'errcode[[:space:]]*=[[:space:]]*''40001''', 'errcode = ''PT409''', 'g');
    if patched = definition and definition not like '%PT409%' then
      raise exception 'Expected business conflict contract missing: %', target.signature;
    end if;
    if patched <> definition then
      if (select count(*) from regexp_matches(definition, 'errcode[[:space:]]*=[[:space:]]*''40001''', 'g')) <> target.expected_conflicts then
        raise exception 'Business conflict contract changed: %', target.signature;
      end if;
      execute patched;
    end if;
    -- Function-local configuration restores the caller setting on success or rollback.
    execute format('alter function %s set lock_timeout = %L', function_oid::regprocedure, '3s');
    touched := touched + 1;
  end loop;
  if touched = 0 then raise exception 'No operational conflict contracts found'; end if;
end;
$migration$;

commit;
