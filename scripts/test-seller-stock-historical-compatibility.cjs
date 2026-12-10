const assert=require('node:assert/strict'),fs=require('node:fs');
const {historicalFixture}=require('./fixtures/historical-review-postgres.cjs');
async function run(){const f=await historicalFixture();try{
 const complete=await f.visit(),unpaid=await f.visit({arrival_at:'2020-02-01T12:00:00Z',created_at:'2020-02-01T12:00:00Z'});await f.finance(complete);await f.finance(unpaid);await f.actor(null,'postgres');await f.db.query('delete from public.payments where visit_id=$1',[unpaid.id]);await f.db.query('delete from public.movements where visit_id=$1',[unpaid.id]);
 // Only supplementary fixture tables; source functions/triggers come from the actual migrations.
 await f.db.exec('create table products(id uuid primary key,current_stock integer,owner_operator_id uuid);create table seller_loads(id uuid primary key,seller_id uuid,operator_id uuid,received_at timestamptz,created_at timestamptz,deleted_at timestamptz,status text,closed_at timestamptz,updated_at timestamptz);create table seller_load_items(id uuid primary key,seller_load_id uuid,product_id uuid,received_quantity numeric,current_quantity numeric,deleted_at timestamptz,updated_at timestamptz);');
 const before=await f.fingerprints();await f.db.exec(fs.readFileSync('supabase/migrations/20261209060000_seller_stock_atomic_confirmation.sql','utf8'));await f.actor(f.ids.admin);
 for(const visit of [complete,unpaid]){const row=(await f.command('snapshot',{seller_id:f.ids.seller})).rows.find(x=>x.visit.id===visit.id);assert(row);await f.command('close',{visit_id:visit.id,review_token:row.review_token,reason:'Prueba de compatibilidad: constancia antigua sin alterar las operaciones.',origin_device_confirmed:true,...(visit.id===unpaid.id?{historical_gap_confirmed:true}:{})});}
 assert.deepEqual(await f.fingerprints(),before);console.log('PASS merged SQL: complete and unpaid historical administrative reviews coexist with seller stock guards; financial fingerprints unchanged');
 }finally{await f.close();}}
run().catch(e=>{console.error(e);process.exitCode=1});
