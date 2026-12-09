const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

async function run() {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  const seller = randomUUID(), admin = randomUUID(), outsider = randomUUID(), operator = randomUUID();
  const visitId = randomUUID(), store = randomUUID(), product = randomUUID(), secondProduct = randomUUID();
  const saleId = randomUUID();
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth; create schema sync_private;
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      create function sync_private.can_supervise(op uuid) returns boolean language sql stable as
        $$ select auth.uid()='${admin}'::uuid and op='${operator}'::uuid $$;
      grant usage on schema auth,sync_private to authenticated;
      create table public.products(id uuid primary key,current_stock integer,owner_operator_id uuid);
      create table public.operators(id uuid primary key,code text);
      create table public.commercial_agreements(id uuid primary key,owner_operator_id uuid,seller_operator_id uuid,active boolean);
      create table public.visits(id uuid primary key,seller_id uuid,store_id uuid,operator_id uuid,deleted_at timestamptz);
      create table public.sales(id uuid primary key,client_uuid uuid unique,visit_id uuid references public.visits,
        store_id uuid,seller_id uuid,sale_number bigint generated always as identity,sale_type text not null default 'contado',status text not null default 'capturada',
        subtotal numeric not null,discount_total numeric not null,total numeric not null,sold_at timestamptz,
        sync_status text,idempotency_key text unique,seller_operator_id uuid,updated_at timestamptz default now(),
        deleted_at timestamptz,superseded_by uuid,seller_flow_remission_printed_at timestamptz,seller_flow_remission_hash text,
        seller_flow_receipt_printed_at timestamptz,seller_flow_receipt_print_channel text);
      create table public.sale_items(id uuid primary key,sale_id uuid references public.sales,product_id uuid references public.products,
        quantity integer check(quantity>0),unit_price numeric,discount_amount numeric default 0,subtotal numeric,
        owner_operator_id uuid,custodian_operator_id uuid,commercial_agreement_id uuid,deleted_at timestamptz,superseded_by uuid,
        updated_at timestamptz default now());
      create table public.payments(id uuid primary key,visit_id uuid,deleted_at timestamptz);
      create table public.seller_journeys(seller_id uuid,started_at timestamptz,finished_at timestamptz);
      create function public.fill_item_operator() returns trigger language plpgsql as $$ begin
        new.owner_operator_id=coalesce(new.owner_operator_id,'${operator}'::uuid);
        new.custodian_operator_id=coalesce(new.custodian_operator_id,'${operator}'::uuid); return new; end $$;
      create trigger defaults before insert on public.sale_items for each row execute function public.fill_item_operator();
      grant all on all tables in schema public to authenticated;
      grant usage on all sequences in schema public to authenticated;
      insert into public.products values('${product}',43,'${operator}'),('${secondProduct}',20,'${operator}');
      insert into public.operators values('${operator}','MATCA');
      insert into public.visits values('${visitId}','${seller}','${store}','${operator}',null);
    `);
    await db.exec(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261010074550_sync_atomic_sale.sql'),'utf8'));
    await db.exec(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261010084726_sync_atomic_sale_updates.sql'),'utf8'));
    const guards=fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261011133846_sync_atomic_write_guards.sql'),'utf8');
    await db.exec(guards.slice(0,guards.indexOf('create function sync_private.guard_load_receipt()'))+'commit;');
    await db.exec(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261012202250_sync_sale_generated_identity.sql'),'utf8'));
    await db.exec(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261015013940_sync_bounded_business_conflicts.sql'),'utf8'));
    async function actor(id, role='authenticated') {
      await db.exec('reset role');
      await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id || '']);
      await db.exec('set role '+role);
    }
    const sale = { id:saleId,visit_id:visitId,store_id:store,seller_id:seller,sale_number:900001,
      subtotal:39,discount_total:0,total:39,status:'capturada',sale_type:'contado',idempotency_key:'sale:'+saleId };
    const items = [ {id:randomUUID(),sale_id:saleId,product_id:product,quantity:2,unit_price:13,subtotal:26},
      {id:randomUUID(),sale_id:saleId,product_id:secondProduct,quantity:1,unit_price:13,subtotal:13} ];
    const create = (header=sale,detail=items) => db.query('select public.create_sale_with_items($1,$2) as result',
      [JSON.stringify(header),JSON.stringify(detail)]);
    await actor(null,'anon');
    await assert.rejects(create(),{code:'42501'});
    await actor(outsider);
    await assert.rejects(create(),{code:'42501'});
    await actor(seller);
    await assert.rejects(create(sale,items.map(item=>({...item,owner_operator_id:randomUUID()}))),{code:'23514'});
    await assert.rejects(create(sale,items.map(item=>({...item,custodian_operator_id:randomUUID()}))),{code:'23514'});
    await assert.rejects(create(sale,items.map(item=>({...item,commercial_agreement_id:randomUUID()}))),{code:'23514'});
    await assert.rejects(create(sale,[]),{code:'23514'});
    await assert.rejects(create({...sale,total:40}),{code:'23514'});
    await assert.rejects(create(sale,[items[0],items[0]]),{code:'23514'});
    await assert.rejects(create(sale,[{...items[0],quantity:1.5},items[1]]),{code:'23514'});
    await assert.rejects(create(sale,[items[0],{...items[1],product_id:randomUUID()}]),{code:'23503'});
    assert.equal((await db.query('select count(*)::int n from public.sales')).rows[0].n,0,'second product failure rolls back header');
    assert.equal((await db.query('select count(*)::int n from public.sale_items')).rows[0].n,0,'second product failure rolls back first product');
    const result=(await create()).rows[0].result;
    assert.equal(result.id,saleId);
    const generatedNumber=(await db.query('select sale_number from public.sales where id=$1',[saleId])).rows[0].sale_number;
    assert.notEqual(String(generatedNumber),'900001','server generates the folio, never trusts the offline number');
    assert.equal(result.item_ids.length,2);
    assert.deepEqual((await create()).rows[0].result,result,'lost response replay acknowledges without reinserting');
    const alias=randomUUID();
    assert.equal((await create({...sale,id:alias,idempotency_key:'sale:'+alias},items.map(item=>({...item,id:randomUUID(),sale_id:alias})))).rows[0].result.id,saleId,
      'another phone identity for the same visit resolves to the original sale');
    await assert.rejects(create(sale,items.map(item=>({...item,owner_operator_id:randomUUID()}))),{code:'23514'});
    await assert.rejects(create({...sale,total:42,subtotal:42},items.map(item=>({...item,unit_price:14,subtotal:item.quantity*14}))),{code:'23514'});
    assert.equal((await db.query('select count(*)::int n from public.sales')).rows[0].n,1);
    assert.equal((await db.query('select sum(current_stock)::int n from public.products')).rows[0].n,63,'creation does not invent inventory movement');
    await actor(admin);
    assert.equal((await create()).rows[0].result.id,saleId,'supervision may acknowledge the seller sale');
    await actor(seller);
    const updatedItems=items.map((item,index)=>({...item,quantity:index===0?3:1,subtotal:index===0?39:13}));
    const updatedSale={...sale,subtotal:52,total:52};
    const update=(header=updatedSale,detail=updatedItems,version=result.updated_at,versions=result.item_ids)=>db.query(
      'select public.update_sale_with_items($1,$2,$3,$4) result',[JSON.stringify(header),JSON.stringify(detail),version,JSON.stringify(versions)]);
    await db.exec('begin');
    const retired=(await update({...sale,subtotal:26,total:26},[items[0]],result.updated_at,result.item_ids)).rows[0].result;
    assert.equal(retired.item_ids.length,1);
    const retiredRow=(await db.query('select quantity,deleted_at from public.sale_items where id=$1',[items[1].id])).rows[0];
    assert.ok(retiredRow.deleted_at,'omitted product is soft-retired, not erased');assert.equal(Number(retiredRow.quantity),1,'original quantity remains in audit row');
    await db.exec('rollback');
    await assert.rejects(update(sale,[{...items[0],quantity:0,subtotal:0},items[1]],result.updated_at,result.item_ids),{code:'23514'},'server still rejects a sold row with zero quantity');
    await assert.rejects(update(updatedSale,updatedItems,null),{code:'PT409'});
    await assert.rejects(update(updatedSale,updatedItems,result.updated_at,[]),{code:'PT409'});
    const edited=(await update()).rows[0].result;
    assert.equal((await db.query('select sale_number from public.sales where id=$1',[saleId])).rows[0].sale_number,generatedNumber,'edits preserve the generated folio');
    await assert.rejects(db.query('update public.sales set total=99 where id=$1',[saleId]),{code:'42501'},'raw updates cannot bypass the packet');
    await assert.rejects(db.query('update public.sale_items set quantity=99 where id=$1',[items[0].id]),{code:'42501'});
    assert.equal((await update()).rows[0].result.id,saleId,'lost edit response replays without another write');
    await assert.rejects(update({...updatedSale,status:'confirmada'},updatedItems,result.updated_at,result.item_ids),{code:'PT409'});
    await actor(admin,'postgres');
    await db.query('insert into public.payments(id,visit_id) values($1,$2)',[randomUUID(),visitId]);
    await actor(seller);
    await assert.rejects(update(sale,items,edited.updated_at,edited.item_ids),{code:'23514'});
    const statusOnly=(await update({...updatedSale,status:'confirmada'},updatedItems,edited.updated_at,edited.item_ids)).rows[0].result;
    assert.equal(statusOnly.id,saleId,'payment preserves financial values but may confirm the sale status');
    await actor(admin,'postgres');
    await db.exec(`delete from public.payments; update public.sales set sold_at='2026-10-06T20:00:00Z';`);
    await db.query('insert into public.seller_journeys values($1,$2,$3)',[seller,'2026-10-06T18:00:00Z','2026-10-07T03:30:00Z']);
    await actor(seller);
    await assert.rejects(update(sale,items,statusOnly.updated_at,statusOnly.item_ids),{code:'23514'},'finished journeys cannot change financial amounts even without a payment');
    await actor(outsider);await assert.rejects(update(updatedSale,updatedItems,statusOnly.updated_at,statusOnly.item_ids),{code:'42501'});
    await actor(admin,'postgres');
    assert.equal((await db.query('select total from public.sales where id=$1',[saleId])).rows[0].total,'52');
    assert.equal((await db.query('select sum(quantity)::int n from public.sale_items where sale_id=$1 and deleted_at is null',[saleId])).rows[0].n,4);
    assert.equal((await db.query('select sum(current_stock)::int n from public.products')).rows[0].n,63);
    console.log('PASS: atomic sale/products creation and updates, exact replays, item version guards, paid-sale protection, actor checks and preserved stock.');
  } finally { await db.close(); }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
