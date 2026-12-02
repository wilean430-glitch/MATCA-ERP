const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

async function run() {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  const seller = randomUUID(), other = randomUUID(), operator = randomUUID(), store = randomUUID();
  const legacyClosedId = randomUUID(), legacyUnchangedId=randomUUID(), blockedStore = randomUUID();
  const historical=['cancelada','synced','conflict'].map(status=>({id:randomUUID(),status}));
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth; create schema sync_private;
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      create function sync_private.can_sell(op uuid,seller uuid) returns boolean language sql stable as
        $$ select auth.uid()=seller and (op='${operator}'::uuid or op is null) $$;
      grant usage on schema auth,sync_private to authenticated;
      grant execute on all functions in schema auth,sync_private to authenticated;
      create table public.visits(
        id uuid primary key, client_uuid uuid unique,
        visit_number bigint generated always as identity,
        store_id uuid not null,seller_id uuid not null,operator_id uuid,
        route_id uuid,route_plan_id uuid,route_plan_stop_id uuid,
        status text not null default 'pendiente' constraint visits_status_check
          check(status in ('pendiente','en_curso','cerrada','cancelada','synced','conflict')),
        arrival_at timestamptz,departure_at timestamptz,
        arrival_latitude numeric(10,7),arrival_longitude numeric(10,7),
        departure_latitude numeric(10,7),departure_longitude numeric(10,7),
        device_id text,idempotency_key text,sync_status text default 'synced',
        created_at timestamptz not null default now(),updated_at timestamptz not null default now(),deleted_at timestamptz);
      insert into public.visits(id,seller_id,store_id,operator_id,status)
        values('${legacyClosedId}','${seller}','${store}',null,'cerrada'),
          ('${legacyUnchangedId}','${seller}','${store}',null,'cerrada');
      alter table public.visits enable row level security;
      create policy visit_read on public.visits for select to authenticated using(seller_id=auth.uid());
      create policy visit_insert on public.visits for insert to authenticated
        with check(sync_private.can_sell(operator_id,seller_id));
      create policy visit_update on public.visits for update to authenticated
        using(sync_private.can_sell(operator_id,seller_id)) with check(sync_private.can_sell(operator_id,seller_id));
      create policy blocked_store_insert on public.visits as restrictive for insert to authenticated
        with check(store_id<>'${blockedStore}'::uuid);
      create policy blocked_store_update on public.visits as restrictive for update to authenticated
        using(store_id<>'${blockedStore}'::uuid) with check(store_id<>'${blockedStore}'::uuid);
      grant select,insert,update on public.visits to authenticated;
      grant usage,select on all sequences in schema public to authenticated;
    `);
    // Use every financial column and its actual type from the checked-in schema snapshot.
    const schema=JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/public-schema-20261010.json'),'utf8'));
    for (const name of ['sales','sale_items','payments','movements']) {
      const table=schema.find(table=>table.name===name);
      const columns=table.columns.map(column=>`${column.name} ${column.type}${
        column.name==='id' ? ' primary key' : column.name==='sale_number' ? ' generated always as identity' :
        column.name==='visit_id' ? ' references public.visits(id)' :
        column.name==='sale_id' ? ' references public.sales(id)' : ''}`).join(',');
      await db.exec(`create table public.${name}(${columns}); grant select on public.${name} to authenticated;`);
    }
    await db.exec('grant insert on public.payments,public.movements to authenticated');
    await db.exec('grant insert,update on public.sales to authenticated; grant usage,select on all sequences in schema public to authenticated');
    await db.exec("insert into public.payments(id,amount,reference) values(gen_random_uuid(),80,'legacy cash')");
    for (const visit of historical) await db.query(
      'insert into public.visits(id,seller_id,store_id,status) values($1,$2,$3,$4)',[visit.id,seller,store,visit.status]);
    const migration = fs.readFileSync(path.join(__dirname,
      '../supabase/migrations/20261015050212_sync_visit_domain_contract.sql'),'utf8');
    await db.exec(migration);
    const metadataMigration=fs.readFileSync(path.join(__dirname,
      '../supabase/migrations/20261016173212_sync_visit_null_deleted_metadata.sql'),'utf8');
    await db.exec(metadataMigration);
    await db.exec(metadataMigration);
    const legacy = (await db.query('select * from public.payments')).rows[0];
    assert.equal(legacy.amount,'80.00');
    assert.equal(legacy.reference,'legacy cash');
    assert.equal(legacy.seller_payment_method,null);
    assert.equal(legacy.seller_cash_received,null);
    assert.equal(legacy.seller_cash_change,null);
    const security = (await db.query("select prosecdef,proconfig from pg_proc where oid='public.sync_visit(jsonb,timestamptz)'::regprocedure")).rows[0];
    assert.equal(security.prosecdef,false);
    assert.ok(security.proconfig.includes('lock_timeout=3s'));
    assert.ok(!migration.includes("errcode='40001'"),'business conflicts must not trigger PostgREST serialization retries');
    const indices=(await db.query("select indexname,indexdef from pg_indexes where indexname in ('payments_sync_visit','movements_sync_visit')")).rows;
    assert.equal(indices.length,2);
    assert.match(indices.find(index=>index.indexname==='payments_sync_visit').indexdef,/\(visit_id\).*WHERE \(deleted_at IS NULL\)/);
    assert.match(indices.find(index=>index.indexname==='movements_sync_visit').indexdef,/\(visit_id, reason\)/);

    async function actor(id,role='authenticated') {
      await db.exec('reset role');
      await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id || '']);
      await db.exec('set role '+role);
    }
    const sync = async (packet,version=null) => (await db.query(
      'select public.sync_visit($1::jsonb,$2::timestamptz) result',[JSON.stringify(packet),version])).rows[0].result;
    const row = async id => (await db.query('select * from public.visits where id=$1',[id])).rows[0];
    const base = () => ({id:randomUUID(),seller_id:seller,store_id:store,operator_id:operator,
      status:'en_curso',domain_state:'EN_PRIMER_INTENTO',attempts:[],final_outcome:null,
      departure_at:null,no_sale_reason:null,tendero_ausente_reason:null,closed_store_photo_id:null});
    const attempt = (visitId,n=1) => ({id:randomUUID(),visitId,attemptNumber:n,startedAt:'2026-10-14T10:00:00Z'});
    const insert = async (table,record) => {
      const keys=Object.keys(record);
      await db.query(`insert into public.${table}(${keys.join(',')}) values(${keys.map((_,i)=>'$'+(i+1)).join(',')})`,Object.values(record));
    };
    async function seedFinance(visit,options={}) {
      await actor(null,'postgres');
      const sale={id:randomUUID(),visit_id:visit.id,seller_id:seller,store_id:store,seller_operator_id:operator,
        sale_type:'contado',status:'capturada',subtotal:80,discount_total:0,total:80,...options.sale};
      const item={id:randomUUID(),sale_id:sale.id,product_id:randomUUID(),quantity:2,unit_price:40,
        discount_amount:0,subtotal:80,...options.item};
      const payment={id:randomUUID(),visit_id:visit.id,seller_id:seller,store_id:store,
        amount:80,status:'capturado',paid_at:'2026-10-14T10:30:00Z',...options.payment};
      const movement={id:randomUUID(),visit_id:visit.id,seller_id:seller,store_id:store,
        product_id:item.product_id,quantity:-2,reason:'SALIDA_VENTA_VENDEDOR',...options.movement};
      if (!options.noSale) await insert('sales',sale);
      if (!options.noSale && !options.noItems) await insert('sale_items',item);
      if (!options.noPayment) await insert('payments',payment);
      if (!options.noMovement) await insert('movements',movement);
      if (options.duplicateSale) await insert('sales',{...sale,id:randomUUID()});
      await actor(seller);
      return {sale,item,payment,movement};
    }
    await actor(null,'anon');
    await assert.rejects(sync(base()),{code:'42501'});
    await actor(null);
    await assert.rejects(sync(base()),{code:'42501'});
    await actor(seller);
    for (const visit of historical) {
      const prior=await row(visit.id);
      const ack=await sync({id:visit.id},'2000-01-01T00:00:00Z');
      assert.equal(ack.id,visit.id);
      assert.equal((await row(visit.id)).domain_state,null,'historical states remain untouched');
      if (visit.status==='cancelada') await assert.rejects(sync({id:visit.id,status:'en_curso',
        domain_state:'EN_PRIMER_INTENTO'},prior.updated_at),{code:'23514'});
    }
    const legacyClosed=await row(legacyClosedId);
    await assert.rejects(sync({id:legacyClosedId,status:'en_curso'},legacyClosed.updated_at),{code:'23514'});
    await assert.rejects(sync({id:legacyClosedId,operator_id:operator},legacyClosed.updated_at),{code:'23514'},
      'nullable legacy operator remains immutable');
    const legacyAck=await sync({id:legacyClosedId,device_id:'legacy-device'},legacyClosed.updated_at);
    assert.ok(legacyAck.updated_at);
    assert.equal((await row(legacyClosedId)).operator_id,null);
    const bootstrap=base();
    const first=await sync({...bootstrap,visit_number:999,updated_at:'2000-01-01T00:00:00Z'});
    assert.notEqual(Number(first.visit_number),999);
    assert.ok(first.updated_at);
    assert.deepEqual(await sync(bootstrap,'2000-01-01T00:00:00Z'),first,'stale-token exact replay');
    const closed={...bootstrap,status:'cerrada',domain_state:'FINALIZADA',final_outcome:'VENTA_REALIZADA',
      departure_at:'2026-10-14T11:00:00Z',attempts:[attempt(bootstrap.id)]};
    await seedFinance(bootstrap);
    await assert.rejects(sync(closed),{code:'PT409'});
    await assert.rejects(sync(closed,'2000-01-01T00:00:00Z'),{code:'PT409'});
    const final=await sync(closed,first.updated_at);
    assert.notEqual(final.updated_at,first.updated_at);
    assert.deepEqual(await sync(closed,first.updated_at),final,'terminal replay with stale token');
    await assert.rejects(sync(bootstrap,final.updated_at),{code:'23514'});
    await assert.rejects(sync({...closed,final_outcome:'SIN_VENTA'},final.updated_at),{code:'23514'});
    await assert.rejects(sync({...closed,final_outcome:null},final.updated_at),{code:'23514'});
    await assert.rejects(sync({...base(),store_id:blockedStore}),{code:'42501'},
      'table INSERT RLS still applies when can_sell grants permission');
    for (const field of ['seller_id','store_id','operator_id']) {
      await assert.rejects(sync({id:bootstrap.id,[field]:randomUUID()},final.updated_at),{code:'23514'});
      await assert.rejects(sync({id:bootstrap.id,[field]:null},final.updated_at),{code:'23514'});
    }
    // First upload can already contain the complete offline terminal visit.
    const offline={...base(),status:'cerrada',domain_state:'FINALIZADA',final_outcome:'SIN_VENTA',
      no_sale_reason:'No stock needed',tendero_ausente_reason:'Historical reason',
      closed_store_photo_id:'local-photo-1',departure_at:'2026-10-14T11:00:00Z'};
    offline.attempts=[attempt(offline.id)];
    const offlineAck=await sync({...offline,attempts:JSON.stringify(offline.attempts)});
    assert.deepEqual(await sync(offline,'2000-01-01T00:00:00Z'),offlineAck,'array/string equivalence');
    const before=await row(offline.id);
    const oldClientAck=await sync({id:offline.id,device_id:'old-client'},offlineAck.updated_at);
    const after=await row(offline.id);
    for (const field of ['domain_state','final_outcome','no_sale_reason','tendero_ausente_reason','closed_store_photo_id','attempts']) {
      assert.deepEqual(after[field],before[field],field+' survives omitted old-client key');
    }
    assert.equal(after.visit_number,before.visit_number);
    assert.equal(after.created_at.getTime(),before.created_at.getTime());
    assert.notEqual(oldClientAck.updated_at,offlineAck.updated_at);

    const deferred={...base(),status:'reenviada_al_final',domain_state:'REENVIADA_AL_FINAL'};
    deferred.attempts=[{...attempt(deferred.id),finishedAt:'2026-10-14T10:05:00Z',reason:'TIENDA_CERRADA'}];
    const deferAck=await sync(deferred);
    const retry={...deferred,status:'en_curso',domain_state:'EN_SEGUNDO_INTENTO',
      attempts:[...deferred.attempts,attempt(deferred.id,2)]};
    const retryAck=await sync(retry,deferAck.updated_at);
    assert.equal((await row(deferred.id)).domain_state,'EN_SEGUNDO_INTENTO');
    await sync({...retry,status:'cerrada',domain_state:'FINALIZADA',final_outcome:'TIENDA_CERRADA'},retryAck.updated_at);

    const failures=[
      ['missing sale',{noSale:true}],['duplicate active sales',{duplicateSale:true}],
      ['missing items',{noItems:true}],['deleted sale',{sale:{deleted_at:'2026-10-14T10:00:00Z'}}],
      ['superseded sale',{sale:{superseded_by:randomUUID()}}],['cancelled sale',{sale:{status:'cancelada'}}],
      ['sale seller mismatch',{sale:{seller_id:other}}],['sale store mismatch',{sale:{store_id:randomUUID()}}],
      ['sale operator mismatch',{sale:{seller_operator_id:randomUUID()}}],
      ['invalid header total',{sale:{total:79}}],['NaN header',{sale:{total:'NaN'}}],
      ['invalid gross',{sale:{subtotal:90,total:90},payment:{amount:90}}],
      ['missing item quantity',{item:{quantity:null}}],['invalid item price',{item:{unit_price:-1}}],
      ['invalid item subtotal',{item:{subtotal:79}}],['invalid item discount',{item:{discount_amount:-1}}],
      ['item discounts exceed header',{item:{discount_amount:1,subtotal:79}}],
      ['deleted items',{item:{deleted_at:'2026-10-14T10:00:00Z'}}],
      ['superseded items',{item:{superseded_by:randomUUID()}}],
      ['missing payments',{noPayment:true}],['underpayment',{payment:{amount:79}}],
      ['overpayment',{payment:{amount:81}}],['negative payment',{payment:{amount:-1}}],
      ['NaN payment',{payment:{amount:'NaN'}}],['pending payment',{payment:{status:'pendiente'}}],
      ['cancelled payment',{payment:{status:'anulado'}}],
      ['deleted payment',{payment:{deleted_at:'2026-10-14T10:00:00Z'}}],
      ['payment seller mismatch',{payment:{seller_id:other}}],
      ['payment store mismatch',{payment:{store_id:randomUUID()}}],['missing paid_at',{payment:{paid_at:null}}],
      ['missing movements',{noMovement:true}],['understated movements',{movement:{quantity:-1}}],
      ['excess movements',{movement:{quantity:-3}}],['wrong direction',{movement:{quantity:2}}],
      ['NaN movement',{movement:{quantity:'NaN'}}],['wrong product',{movement:{product_id:randomUUID()}}],
      ['wrong reason',{movement:{reason:'ENTRADA_CAMBIO'}}],['wrong seller',{movement:{seller_id:other}}],
      ['wrong store',{movement:{store_id:randomUUID()}}],['null movement quantity',{movement:{quantity:null}}],
    ];
    for (const [label,options] of failures) {
      const visit=base(),ack=await sync(visit);
      await seedFinance(visit,options);
      await assert.rejects(sync({...visit,status:'cerrada',domain_state:'FINALIZADA',
        final_outcome:'VENTA_REALIZADA'},ack.updated_at),{code:'23514'},label);
      const unchanged=await row(visit.id);
      assert.equal(unchanged.status,'en_curso',label+' cannot close the visit');
      assert.equal(unchanged.final_outcome,null,label+' cannot set a terminal outcome');
      assert.equal(unchanged.updated_at.toISOString(),new Date(ack.updated_at).toISOString(),label+' preserves CAS version');
    }
    const completed=base(),completedAck=await sync(completed);
    const evidence=await seedFinance(completed,{movement:{quantity:-1},payment:{amount:40}});
    await actor(null,'postgres');
    const extraMovement={...evidence.movement,id:randomUUID()};
    const changeMovement={...evidence.movement,id:randomUUID(),quantity:1,reason:'ENTRADA_CAMBIO'};
    await insert('movements',extraMovement);
    await insert('movements',changeMovement);
    await insert('payments',{...evidence.payment,id:randomUUID(),amount:40});
    // Retired financial history is ignored; unrelated products must not affect the sale quantity aggregate.
    await insert('sales',{...evidence.sale,id:randomUUID(),deleted_at:'2026-10-14T11:00:00Z'});
    await insert('sale_items',{...evidence.item,id:randomUUID(),quantity:999,deleted_at:'2026-10-14T11:00:00Z'});
    await insert('payments',{...evidence.payment,id:randomUUID(),amount:999,status:'anulado'});
    const foreignVisit=base();
    await insert('visits',{id:foreignVisit.id,seller_id:seller,store_id:store,operator_id:operator});
    const foreignMovement={...evidence.movement,id:randomUUID(),visit_id:foreignVisit.id};
    await insert('movements',foreignMovement);
    await actor(seller);
    const completePacket={...completed,status:'cerrada',domain_state:'FINALIZADA',final_outcome:'VENTA_REALIZADA',
      completion_movement_ids:[evidence.movement.id,extraMovement.id,changeMovement.id]};
    for (const ids of [null,{},[null],['bad-uuid'],[randomUUID()],[foreignMovement.id],
      [evidence.movement.id,evidence.movement.id],[evidence.movement.id,evidence.movement.id.toUpperCase()]]) {
      await assert.rejects(sync({...completePacket,completion_movement_ids:ids},completedAck.updated_at),{code:'23514'});
    }
    const completeAck=await sync(completePacket,completedAck.updated_at);
    assert.deepEqual(await sync(completePacket,completedAck.updated_at),completeAck,'manifest terminal lost-response replay');
    assert.equal('completion_movement_ids' in await row(completed.id),false);
    await assert.rejects(sync({...completePacket,completion_movement_ids:[foreignMovement.id]},completeAck.updated_at),{code:'23514'},
      'replay must still validate the manifest');
    const credit=base(),creditAck=await sync(credit);
    const creditEvidence=await seedFinance(credit,{sale:{sale_type:'credito'},noPayment:true});
    await insert('payments',{...creditEvidence.payment,id:randomUUID(),amount:999,status:'anulado'});
    await insert('payments',{...creditEvidence.payment,id:randomUUID(),amount:999,deleted_at:'2026-10-14T10:00:00Z'});
    await sync({...credit,status:'cerrada',domain_state:'FINALIZADA',final_outcome:'VENTA_REALIZADA'},creditAck.updated_at);
    const firstTerminalSale=base();
    await assert.rejects(sync({...firstTerminalSale,status:'cerrada',domain_state:'FINALIZADA',final_outcome:'VENTA_REALIZADA'}),
      {code:'23514'},'sale outcome needs bootstrap before financial dependents can exist');

    for (const bad of [null,{},'bad json','{}','null',[null],[{}],
      [{...attempt(bootstrap.id),attemptNumber:2}],
      [{...attempt(bootstrap.id),startedAt:'bad date'}],
      [{...attempt(bootstrap.id),finishedAt:'2020-01-01T00:00:00Z'}],
      [{...attempt(bootstrap.id),reason:{}}]]) {
      const visit=base();
      const attempts=Array.isArray(bad) ? bad.map(item=>item && 'visitId' in item ? {...item,visitId:visit.id} : item) : bad;
      await assert.rejects(sync({...visit,attempts}),{code:'23514'},JSON.stringify(bad));
    }
    const duplicateVisit=base(),duplicate=attempt(duplicateVisit.id);
    await assert.rejects(sync({...duplicateVisit,attempts:[duplicate,{...duplicate,attemptNumber:2}]}),{code:'23514'});
    const wrongAttemptVisit=base();
    await assert.rejects(sync({...wrongAttemptVisit,attempts:[attempt(randomUUID())]}),{code:'23514'},
      'attempt visitId must match the stable incoming visit UUID');
    assert.equal(await row(wrongAttemptVisit.id),undefined,'mismatched attempt cannot create a visit');
    const correctAttemptVisit=base();
    const correctAttempt=attempt(correctAttemptVisit.id);
    const correctAttemptAck=await sync({...correctAttemptVisit,attempts:[correctAttempt]});
    await assert.rejects(sync({id:correctAttemptVisit.id,attempts:[{...correctAttempt,visitId:randomUUID()}]},
      correctAttemptAck.updated_at),{code:'23514'},'attempt identity mismatch cannot edit an existing visit');
    assert.equal((await row(correctAttemptVisit.id)).attempts[0].visitId,correctAttemptVisit.id);
    // Exercise legacy table writes directly, with the authenticated role still active.
    const directUpdate=(id,patch)=>{
      const keys=Object.keys(patch);
      return db.query(`update public.visits set ${keys.map((key,i)=>key+'=$'+(i+1)).join(',')} where id=$${keys.length+1}`,
        [...Object.values(patch),id]);
    };
    for (const field of ['id','seller_id','store_id','operator_id']) {
      await assert.rejects(directUpdate(correctAttemptVisit.id,{[field]:randomUUID()}),{code:'23514'},
        'direct UPDATE cannot replace '+field);
    }
    for (const id of [bootstrap.id,legacyClosedId,legacyUnchangedId,historical[0].id]) {
      await assert.rejects(directUpdate(id,{status:'en_curso',domain_state:'EN_PRIMER_INTENTO',final_outcome:null}),
        {code:'23514'},'direct UPDATE cannot reopen a completed/cancelled/legacy closed visit');
    }
    await assert.rejects(directUpdate(bootstrap.id,{domain_state:null}),{code:'23514'},'direct UPDATE cannot clear terminal state');
    await assert.rejects(directUpdate(bootstrap.id,{final_outcome:'SIN_VENTA'}),{code:'23514'},'direct UPDATE cannot reverse outcome');
    await assert.rejects(directUpdate(bootstrap.id,{final_outcome:null}),{code:'23514'},'direct UPDATE cannot erase outcome');
    await assert.rejects(db.query(`insert into public.visits(id,seller_id,store_id,operator_id,status,domain_state)
      values($1,$2,$3,$4,'en_curso','EN_PRIMER_INTENTO') on conflict(id) do update
      set status=excluded.status,domain_state=excluded.domain_state`,[bootstrap.id,seller,store,operator]),
      {code:'23514'},'legacy direct UPSERT cannot reopen a terminal visit');
    await directUpdate(legacyUnchangedId,{device_id:'legacy-direct'});
    assert.equal((await row(legacyUnchangedId)).final_outcome,null,'legacy closure needs no invented sale outcome');
    assert.equal((await row(legacyUnchangedId)).domain_state,null,'direct historical metadata does not rewrite domain state');
    const directVisit=base();
    await sync(directVisit);
    const terminalPatch={status:'cerrada',domain_state:'FINALIZADA',final_outcome:'VENTA_REALIZADA'};
    await assert.rejects(directUpdate(directVisit.id,terminalPatch),{code:'23514'},'direct completion needs financial evidence');
    const directEvidence=await seedFinance(directVisit,{noMovement:true});
    await assert.rejects(directUpdate(directVisit.id,terminalPatch),{code:'23514'},'direct completion needs sale quantities');
    assert.equal((await row(directVisit.id)).status,'en_curso');
    await insert('movements',directEvidence.movement);
    await directUpdate(directVisit.id,terminalPatch);
    assert.equal((await row(directVisit.id)).final_outcome,'VENTA_REALIZADA');
    const paymentCount=(await db.query('select count(*) n from public.payments where visit_id=$1',[directVisit.id])).rows[0].n;
    const movementCount=(await db.query('select count(*) n from public.movements where visit_id=$1',[directVisit.id])).rows[0].n;
    await assert.rejects(insert('payments',{...directEvidence.payment,id:randomUUID()}),{code:'23514'},
      'new payment cannot arrive after finalization');
    await assert.rejects(insert('movements',{...directEvidence.movement,id:randomUUID()}),{code:'23514'},
      'new quantity cannot arrive after finalization');
    assert.equal((await db.query('select count(*) n from public.payments where visit_id=$1',[directVisit.id])).rows[0].n,paymentCount);
    assert.equal((await db.query('select count(*) n from public.movements where visit_id=$1',[directVisit.id])).rows[0].n,movementCount);
    await insert('payments',{...directEvidence.payment,id:randomUUID(),visit_id:legacyUnchangedId});
    await insert('movements',{...directEvidence.movement,id:randomUUID(),visit_id:legacyUnchangedId});
    const noFinanceInsert={...base(),status:'cerrada',domain_state:'FINALIZADA',final_outcome:'VENTA_REALIZADA'};
    await assert.rejects(insert('visits',{
      id:noFinanceInsert.id,seller_id:seller,store_id:store,operator_id:operator,...terminalPatch}),
      {code:'23514'},'direct INSERT cannot invent a completed sale either');
    const creditSaleBefore=(await db.query('select to_jsonb(s) snapshot from public.sales s where id=$1',[creditEvidence.sale.id])).rows[0].snapshot;
    const creditStockBefore=(await db.query('select to_jsonb(m) snapshot from public.movements m where visit_id=$1 order by id',[credit.id])).rows;
    const collect=patch=>insert('payments',{...creditEvidence.payment,id:randomUUID(),...patch});
    await collect({amount:30});
    await collect({amount:20});
    assert.equal((await db.query("select sum(amount) total from public.payments where visit_id=$1 and deleted_at is null and status='capturado'",[credit.id])).rows[0].total,'50.00',
      'later partial credit collections accumulate, excluding retired payments');
    for (const patch of [{amount:31},{amount:0},{amount:-1},{amount:'NaN'},{amount:null},
      {amount:1,store_id:randomUUID()},{amount:1,seller_id:other},{amount:1,status:'pendiente'},
      {amount:1,status:'anulado'},{amount:1,paid_at:null},{amount:1,deleted_at:'2026-10-14T11:00:00Z'}]) {
      await assert.rejects(collect(patch),{code:'23514'},'invalid or excessive later credit collection');
    }
    await collect({amount:30});
    await assert.rejects(collect({amount:1}),{code:'23514'},'fully collected credit cannot be collected twice');
    assert.equal((await db.query("select sum(amount) total from public.payments where visit_id=$1 and deleted_at is null and status='capturado'",[credit.id])).rows[0].total,'80.00');
    await assert.rejects(insert('movements',{...creditEvidence.movement,id:randomUUID()}),{code:'23514'},
      'later credit collection never permits additional sold quantities');
    assert.deepEqual((await db.query('select to_jsonb(s) snapshot from public.sales s where id=$1',[creditEvidence.sale.id])).rows[0].snapshot,creditSaleBefore,
      'later collections do not mutate sale history');
    assert.deepEqual((await db.query('select to_jsonb(m) snapshot from public.movements m where visit_id=$1 order by id',[credit.id])).rows,creditStockBefore,
      'later collections do not mutate sold stock');
    const cancelSale=id=>db.query("update public.sales set status='cancelada' where id=$1",[id]);
    for (const [label,options] of [
      ['positive active payment',{noMovement:true}],
      ['applied sale movement',{noPayment:true}],
    ]) {
      const visit=base();
      await sync(visit);
      const evidence=await seedFinance(visit,options);
      const before=(await db.query('select to_jsonb(s) snapshot from public.sales s where id=$1',[evidence.sale.id])).rows[0].snapshot;
      await assert.rejects(cancelSale(evidence.sale.id),{code:'23514'},label+' prevents status-only cancellation');
      assert.deepEqual((await db.query('select to_jsonb(s) snapshot from public.sales s where id=$1',[evidence.sale.id])).rows[0].snapshot,before,
        'rejected cancellation preserves the complete historical sale');
      assert.equal((await db.query('select count(*) n from public.sale_items where sale_id=$1 and deleted_at is null',[evidence.sale.id])).rows[0].n,1,
        'rejected cancellation preserves active items');
      await assert.rejects(insert('sales',{...evidence.sale,id:randomUUID(),status:'cancelada'}),{code:'23514'},
        label+' also blocks cancelled sale INSERT');
      const clean=base();
      await sync(clean);
      await assert.rejects(db.query("update public.sales set status='cancelada',visit_id=$2 where id=$1",[evidence.sale.id,clean.id]),
        {code:'23514'},'changing the visit cannot hide paid or applied history');
    }
    const unpaid=base();
    await sync(unpaid);
    const unpaidEvidence=await seedFinance(unpaid,{noPayment:true,noMovement:true});
    await insert('payments',{...unpaidEvidence.payment,id:randomUUID(),status:'anulado'});
    await insert('payments',{...unpaidEvidence.payment,id:randomUUID(),deleted_at:'2026-10-14T10:00:00Z'});
    await insert('payments',{...unpaidEvidence.payment,id:randomUUID(),amount:0});
    await insert('movements',{...unpaidEvidence.movement,id:randomUUID(),reason:'ENTRADA_CAMBIO',quantity:1});
    await cancelSale(unpaidEvidence.sale.id);
    assert.equal((await db.query('select status from public.sales where id=$1',[unpaidEvidence.sale.id])).rows[0].status,'cancelada',
      'unpaid, unapplied sale can cancel without erasing its totals or products');
    assert.equal((await db.query('select total from public.sales where id=$1',[unpaidEvidence.sale.id])).rows[0].total,'80.00');
    assert.equal((await db.query('select count(*) n from public.sale_items where sale_id=$1 and deleted_at is null',[unpaidEvidence.sale.id])).rows[0].n,1);
    // An existing cancelled record can be replayed even when legacy evidence remains.
    await insert('payments',{...unpaidEvidence.payment,id:randomUUID()});
    await insert('movements',{...unpaidEvidence.movement,id:randomUUID()});
    const cancelledBefore=(await db.query('select to_jsonb(s) snapshot from public.sales s where id=$1',[unpaidEvidence.sale.id])).rows[0].snapshot;
    await cancelSale(unpaidEvidence.sale.id);
    assert.deepEqual((await db.query('select to_jsonb(s) snapshot from public.sales s where id=$1',[unpaidEvidence.sale.id])).rows[0].snapshot,cancelledBefore,
      'unchanged existing cancellation replay leaves history untouched');
    const freshCancelled=base();
    await sync(freshCancelled);
    await insert('sales',{...unpaidEvidence.sale,id:randomUUID(),visit_id:freshCancelled.id,status:'cancelada'});
    const noDomain=base();
    delete noDomain.domain_state;
    await assert.rejects(sync({...noDomain,attempts:{}}),{code:'23514'});
    await assert.rejects(sync({...base(),deleted_at:'2026-10-14T11:00:00Z'}),{code:'23514'});
    await assert.rejects(sync({...base(),unknown_field:true}),{code:'23514'});
    for (const patch of [{domain_state:'UNKNOWN'},{status:'unknown'},{final_outcome:'SIN_VENTA'},
      {domain_state:'FINALIZADA'},{attempts:[attempt(bootstrap.id),attempt(bootstrap.id,2),attempt(bootstrap.id,3)]}]) {
      await assert.rejects(sync({...base(),...patch}),{code:'23514'});
    }
    await assert.rejects(sync({...base(),operator_id:randomUUID()}),{code:'42501'});
    await assert.rejects(sync(base(),first.updated_at),{code:'PT409'});
    await actor(other);
    assert.equal((await db.query('select * from public.visits where id=$1',[bootstrap.id])).rows.length,0);
    await assert.rejects(sync({id:bootstrap.id,device_id:'intrusion'},final.updated_at),{code:'23514'});
    await assert.rejects(sync({...closed,device_id:'intrusion'},final.updated_at),{code:'42501'});
    // An invisible collision must fail, never acknowledge or overwrite the hidden row.
    await assert.rejects(sync({...base(),id:bootstrap.id,seller_id:other}),{code:'23505'});
    await actor(null,'postgres');
    assert.equal((await row(bootstrap.id)).seller_id,seller);
    const filteredId=randomUUID();
    await db.query('insert into public.visits(id,seller_id,store_id,operator_id) values($1,$2,$3,$4)',
      [filteredId,seller,blockedStore,operator]);
    await actor(seller);
    const filtered=await row(filteredId);
    await assert.rejects(sync({id:filteredId,device_id:'denied'},filtered.updated_at),{code:'23514'},
      'table UPDATE RLS cannot yield a false successful acknowledgement');
    assert.equal((await row(filteredId)).device_id,null);
    await actor(null,'postgres');
    const payment = (method,received,change,amount=80) => db.query(`insert into public.payments
      (id,amount,seller_payment_method,seller_cash_received,seller_cash_change) values($1,$2,$3,$4,$5)`,
      [randomUUID(),amount,method,received,change]);
    await payment('EFECTIVO',100,20);
    await payment('TARJETA',null,null);
    await payment(null,null,null);
    for (const args of [['UNKNOWN',null,null],['EFECTIVO',-1,0],['EFECTIVO',100,-1],
      ['EFECTIVO',100,0],['EFECTIVO',70,0],['EFECTIVO','NaN',0],['EFECTIVO',100,'NaN']]) {
      await assert.rejects(payment(...args),{code:'23514'});
    }
    console.log(`PASS: visit preservation, invoker/RLS, PT409 CAS, 3s lock timeout, replay, offline final/bootstrap/retry, identity/state/attempt guards, nullable payment evidence, ${failures.length} incomplete-finance/quantity cases, manifests, direct-write/late-child guards, bounded credit collections, completion indices and paid/stock-applied sale cancellation guards.`);
    await actor(null,'postgres');
    await db.exec(`
      create function sync_private.can_supervise(op uuid) returns boolean language sql stable as
        $$ select auth.uid()='${seller}'::uuid and op='${operator}'::uuid $$;
      create function sync_private.can_read_user(id uuid) returns boolean language sql stable as $$ select auth.uid()=id $$;
      create table public.warehouse_movements(id uuid primary key,product_id uuid,delta numeric,
        reason text,operator_id uuid,actor_user_id uuid);
      grant select on public.warehouse_movements to authenticated;
      alter table public.movements alter column seller_id set not null;
      alter table public.movements enable row level security;
      create policy original_seller_insert on public.movements for insert to authenticated
        with check(seller_id=auth.uid());
      create policy original_seller_read on public.movements for select to authenticated
        using(seller_id=auth.uid());
    `);
    await db.exec(fs.readFileSync(path.join(__dirname,
      '../supabase/migrations/20261016171955_direct_sale_visit_audit.sql'),'utf8'));
    for (const failure of [null,'missing warehouse','wrong actor','wrong operator','wrong quantity','route visit','unpaid','mixed stock']) {
      await actor(seller);
      const visit={...base(),route_id:failure==='route visit'?randomUUID():null};
      const started=await sync(visit);
      const evidence=await seedFinance(visit,{noMovement:true,noPayment:failure==='unpaid'});
      const audit={...evidence.movement,seller_id:null,reason:'SALIDA_VENTA_DIRECTA'};
      await actor(null,'postgres');
      if(failure!=='missing warehouse') await insert('warehouse_movements',{
        id:audit.id,product_id:audit.product_id,delta:failure==='wrong quantity'?-1:-2,
        reason:'SALIDA_VENTA_DIRECTA',operator_id:failure==='wrong operator'?other:operator,
        actor_user_id:failure==='wrong actor'?other:seller});
      await actor(seller);
      if(['missing warehouse','wrong actor','wrong operator','wrong quantity','route visit'].includes(failure)) {
        await assert.rejects(insert('movements',audit),{code:'23514'},failure);
        assert.equal((await db.query('select * from public.movements where id=$1',[audit.id])).rows.length,0);
        continue;
      }
      await insert('movements',audit);
      assert.equal((await db.query('select seller_id from public.movements where id=$1',[audit.id])).rows[0].seller_id,null);
      if(failure==='mixed stock') await insert('movements',{...evidence.movement,id:randomUUID()});
      // Replay the complete downloaded row shape sent by the phone, not only a minimal draft.
      const downloaded=await row(visit.id);
      const terminal={...downloaded,...visit,status:'cerrada',domain_state:'FINALIZADA',final_outcome:'VENTA_REALIZADA',
        departure_at:'2026-10-14T11:00:00Z',attempts:[attempt(visit.id)],
        completion_movement_ids:[audit.id]};
      assert.equal(terminal.deleted_at,null);
      if(failure) await assert.rejects(sync(terminal,started.updated_at),{code:'23514'},failure);
      else {
        for (const tombstone of ['2026-10-14T11:00:00Z','null',false,{}]) {
          await assert.rejects(sync({...terminal,deleted_at:tombstone},started.updated_at),{code:'23514'});
        }
        await assert.rejects(sync({...terminal,unknown_field:null},started.updated_at),{code:'23514'});
        await assert.rejects(sync(terminal,'2000-01-01T00:00:00Z'),{code:'PT409'});
        const ack=await sync(terminal,started.updated_at);
        assert.deepEqual(await sync(terminal,started.updated_at),ack);
        assert.equal((await row(visit.id)).status,'cerrada');
        await actor(null,'postgres');
        assert.equal((await db.query('select count(*) n from public.warehouse_movements where id=$1',[audit.id])).rows[0].n,1);
        assert.equal((await db.query('select delta from public.warehouse_movements where id=$1',[audit.id])).rows[0].delta,'-2');
      }
    }
    await actor(null,'anon');
    await assert.rejects(db.query('select sync_private.valid_direct_sale_movement(null,null)'),{code:'42501'});
    console.log('PASS: production-shaped NOT NULL/RLS direct warehouse audit migration, hydrated null tombstone compatibility, non-null/invalid tombstone and unknown-field rejection, CAS, cross-actor/operator/quantity/route rejection, unpaid/mixed-stock rejection and terminal replay without a second warehouse debit.');
  } finally { await db.close(); }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
