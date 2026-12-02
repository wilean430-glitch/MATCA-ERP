const fs=require('fs'),assert=require('assert/strict');
const rows=JSON.parse(fs.readFileSync('backups/prospect-calendar-20261124-functions.json'));
let guard=rows.find(x=>x.proname==='guard_store_visit_calendar').definition;
const start="  if not managed then\n";
assert.equal(guard.split(start).length,2);
guard=guard.replace(start,start+`    -- Only the authenticated owner's validated trial decision may fill a missing default.
    -- Direct date/frequency edits still require administration or supervision.
    if tg_op='UPDATE' and pg_trigger_depth()>1
      and nullif(btrim(old.visit_frequency),'') is null and new.visit_frequency='Quincenal'
      and new.owner_operator_id=old.owner_operator_id
      and sync_private.has_role(array['Prospector'])
      and sync_private.is_member(new.owner_operator_id) and exists(
        select 1 from public.prospects p where p.store_id=new.id and p.prospectist_user_id=auth.uid()
          and p.status='EN_PRUEBA' and p.deleted_at is null
          and sync_private.prospect_weekday(p.visit_day)=sync_private.prospect_weekday(new.visit_day)
          and new.visit_cycle_start_date=coalesce(old.visit_cycle_start_date,
            sync_private.prospect_default_cycle(p.store_id,p.prospectist_user_id,p.visit_day,p.first_sale_at))
      ) then return new; end if;
`);
let trial=rows.find(x=>x.proname==='guard_prospect_trial_review').definition;
const old="update public.stores set commercial_status='active',visit_day=initcap(new.visit_day) where id=new.store_id;";
assert.equal(trial.split(old).length,2);
trial=trial.replace(old,`update public.stores set commercial_status='active',visit_day=initcap(new.visit_day),
      visit_frequency=coalesce(nullif(btrim(visit_frequency),''),'Quincenal'),
      visit_cycle_start_date=case when nullif(btrim(visit_frequency),'') is null
        then coalesce(visit_cycle_start_date,sync_private.prospect_default_cycle(new.store_id,new.prospectist_user_id,new.visit_day,new.first_sale_at))
        else visit_cycle_start_date end
      where id=new.store_id;`);
const sql=fs.readFileSync('scripts/prospect-default-cycle-20261124.sql','utf8')+'\n'+guard+';\n'+trial+';\n';
fs.writeFileSync('scripts/prospect-calendar-patch-20261124.sql',sql);
console.log('Prepared private invoker-only default and two narrowly scoped existing guards.');
