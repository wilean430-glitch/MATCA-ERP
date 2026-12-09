const fs=require('node:fs'),assert=require('node:assert/strict');
const {fixture}=require('./visit-lifecycle-postgres.cjs');
async function historicalFixture(){const f=await fixture();try{
await f.db.exec("create table public.routes(id uuid primary key,name text);create table public.route_executions(id uuid,seller_id uuid,operator_id uuid,started_at timestamptz);alter table public.seller_journeys add column updated_at timestamptz;alter table public.seller_journeys add column void_reason text;alter table public.seller_journeys add column voided_by uuid;create table public.additional_journey_requests(id uuid,status text,seller_id uuid,operator_id uuid,route_id uuid,work_date date);");
function definition(file,name){const sql=fs.readFileSync('supabase/migrations/'+file,'utf8'),start=sql.indexOf('create function '+name);assert(start>=0);return sql.slice(start,sql.indexOf('end $$;' ,start)+8);}
await f.db.exec(definition('20261130202759_historical_liquidation_reconciliation.sql','sync_private.guard_historical_liquidation_immutable()'));
let e=fs.readFileSync('supabase/migrations/20261130211313_recover_historical_journeys_without_closure.sql','utf8');let start=e.indexOf('create function sync_private.journey_recovery_evidence(');await f.db.exec(e.slice(start,e.indexOf('$$;',start)+3));
await f.db.exec("create function sync_private.journey_route_allowed(uuid,uuid,uuid,date) returns boolean language sql as 'select true';");
await f.db.exec(definition('20261105161707_controlled_additional_journeys.sql','sync_private.guard_controlled_journey()'));
await f.db.exec('create trigger guard_controlled_journey before insert or update on public.seller_journeys for each row execute function sync_private.guard_controlled_journey()');
await f.db.exec("create table public.warehouse_movements(id uuid,product_id uuid,delta numeric,reason text,operator_id uuid,actor_user_id uuid);create function sync_private.can_read_user(uuid) returns boolean language sql as 'select true';");
await f.db.exec(fs.readFileSync('supabase/migrations/20261016172336_direct_sale_visit_audit.sql','utf8'));
const path='supabase/migrations/20261209150000_historical_visit_stock_review.sql';if(fs.existsSync(path))await f.db.exec(fs.readFileSync(path,'utf8').replaceAll('\r\n','\n'));

const followup='supabase/migrations/20261209210000_historical_review_incomplete_records.sql';if(fs.existsSync(followup))await f.db.exec(fs.readFileSync(followup,'utf8').replaceAll('\r\n','\n'));
return f;}catch(e){await f.close();throw e;}}
module.exports={historicalFixture};
