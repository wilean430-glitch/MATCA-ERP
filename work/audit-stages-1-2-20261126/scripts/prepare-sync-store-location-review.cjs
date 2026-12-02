const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const before=fs.readFileSync(path.join(root,'outputs/sync-server-review-20261108/pull-sync-before.sql'),'utf8');
let next=before;
function replace(old,value){assert.equal(next.split(old).length,2,'Expected one exact SQL anchor: '+old);next=next.replace(old,()=>value);}
replace("row_expression := 'to_jsonb(s) || jsonb_build_object(''store_locations'', coalesce((select jsonb_agg(to_jsonb(l) order by l.id) from public.store_locations l where l.store_id=s.id and l.deleted_at is null),''[]''::jsonb))';", "row_expression := 's.row';");
replace("row_expression := 'to_jsonb(s) || jsonb_build_object(''stores'',(select to_jsonb(t) || jsonb_build_object(''store_locations'',coalesce((select jsonb_agg(to_jsonb(l) order by l.id) from public.store_locations l where l.store_id=t.id and l.deleted_at is null),''[]''::jsonb)) from s_stores t where t.id=s.store_id))';", "row_expression := 'to_jsonb(s) || jsonb_build_object(''stores'',(select t.row from rich_stores t where t.id=s.store_id))';");
replace("source_name,row_expression,'s_'||source_name);", "source_name,row_expression,case when source_name='stores' then 'rich_stores' else 's_'||source_name end);");
replace('    ), s_operator_products as materialized (', `    ), locations_by_store as materialized (
      -- One request-local, RLS-visible location aggregate shared by both outputs.
      select l.store_id,jsonb_agg(to_jsonb(l) order by l.id) as locations
      from public.store_locations l
      where l.deleted_at is null and l.store_id in(select id from s_stores)
      group by l.store_id
    ), rich_stores as materialized (
      select s.id,to_jsonb(s) || jsonb_build_object('store_locations',coalesce(l.locations,'[]'::jsonb)) as row
      from s_stores s left join locations_by_store l on l.store_id=s.id
    ), s_operator_products as materialized (`);
fs.writeFileSync(path.join(root,'supabase/migrations/20261108060506_sync_snapshot_store_locations_once.sql'), '-- Preserve the complete snapshot protocol and invoker permissions.\n'+next.trim()+';\n');
fs.writeFileSync(path.join(root,'outputs/sync-server-review-20261108/rollback.sql'),before.trim()+';\n');
console.log('Generated exact four-anchor migration and original-function rollback.');
