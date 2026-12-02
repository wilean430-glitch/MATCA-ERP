const fs=require('node:fs'),crypto=require('node:crypto');
const directory='outputs/server-queries-review-20261107/';
const original=fs.readFileSync(directory+'compensation_sales-before.sql','utf8').replaceAll('\r','');
const person=fs.readFileSync(directory+'compensation_person-before.sql','utf8').replaceAll('\r','');
const body=text=>text.split('$function$')[1];
const normalized=text=>text.replace(/\s+/g,' ').trim();
const md5=text=>crypto.createHash('md5').update(normalized(text)).digest('hex');
const old=body(original),oldPerson=body(person);
const helperBody="\n  with authorized_rules as materialized (\n    select v.* from public.prospectist_compensation_rules v where v.user_id=person\n  )\n"+old.replace('from public.prospectist_compensation_rules v where v.user_id=person','from authorized_rules v where v.user_id=person')
 .replace('and s.total>0 and',"and (p_start_date is null or (coalesce(s.sold_at,s.created_at) at time zone 'America/Mexico_City')::date >= p_start_date)\n    and s.total>0 and");
const newPerson=person.replace('sync_private.compensation_sales(person,as_of)','sync_private.compensation_sales(person,as_of,(select start_date from account))');
if(newPerson===person||!helperBody.includes('p_start_date is null'))throw Error('Source anchors changed');
const header=original.slice(0,original.indexOf('AS $function$')).replace('as_of timestamp with time zone)','as_of timestamp with time zone, p_start_date date)');
if(!header.includes('p_start_date date'))throw Error('Signature changed');
const sql=`begin;
set local lock_timeout='3s';
-- This read-only helper retains the original formula, invoker security and RLS.
-- Older sales are already represented by the immutable opening balance.
do $guard$
declare sales record; person record; helper record;
begin
 select prosrc,prosecdef,provolatile into sales from pg_proc where oid='sync_private.compensation_sales(uuid,timestamptz)'::regprocedure;
 select prosrc,prosecdef,provolatile into person from pg_proc where oid='sync_private.compensation_person(uuid,timestamptz)'::regprocedure;
 if sales.prosecdef or sales.provolatile<>'s' or md5(btrim(regexp_replace(sales.prosrc,'\\s+',' ','g')))<>'${md5(old)}'
 or person.prosecdef or person.provolatile<>'s' or md5(btrim(regexp_replace(person.prosrc,'\\s+',' ','g'))) not in ('${md5(oldPerson)}','${md5(body(newPerson))}') then
  raise exception 'Commission read source changed; review before applying.';
 end if;
 if to_regprocedure('sync_private.compensation_sales(uuid,timestamptz,date)') is not null then
  select prosrc,prosecdef,provolatile into helper from pg_proc where oid=to_regprocedure('sync_private.compensation_sales(uuid,timestamptz,date)');
  if helper.prosecdef or helper.provolatile<>'s' or md5(btrim(regexp_replace(helper.prosrc,'\\s+',' ','g')))<>'${md5(helperBody)}' then
   raise exception 'Existing commission period helper differs; review before applying.';
  end if;
 end if;
end $guard$;

${header}AS $function$${helperBody}$function$;
revoke all on function sync_private.compensation_sales(uuid,timestamptz,date) from public,anon;
grant execute on function sync_private.compensation_sales(uuid,timestamptz,date) to authenticated;

${newPerson.trim()};
commit;
`;
const file='supabase/migrations/20261108053243_compensation_period_read_optimization.sql';
fs.writeFileSync(file,sql);
fs.writeFileSync(directory+'compensation-person-rollback.sql',person.trim()+';\n');
console.log('Prepared guarded period helper; original full-history reader, policies, grants and financial formulas retained.');
