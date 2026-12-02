require('fake-indexeddb/auto');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { makeDb } = require('./test-sync-durability.cjs');
const { fixture } = require('./test-sync-recovery.cjs');

async function localTests() {
  const db = makeDb(); await db.delete(); await db.open();
  try {
    const f = fixture({ realDb: db });
    const repository = f.load('@/lib/offline/localRouteReceptionRepository');
    const closureId = randomUUID(), alias = randomUUID(), productId = randomUUID();
    await db.routeClosures.put({ id: closureId, local_id: closureId, remote_id: alias, reception_status: 'pending', sync_status: 'synced' });
    const input = { route_closure_id: closureId, supervisor_id: f.control.userId, supervisor_roles: ['Administrador'],
      cash_expected: 1863, cash_received: 1863, notes: 'QA only', items: [{ product_id: productId, expected_quantity: 43, received_quantity: 43 }] };
    await db.inventory.put({ local_id: randomUUID(), product_id: productId, seller_id: randomUUID(), quantity: 43, sync_status: 'synced' });
    const failQueue = () => { throw new Error('Outbox unavailable'); };
    db.syncQueue.hook('creating', failQueue);
    await assert.rejects(repository.registerLocalRouteReception(input), /Outbox unavailable/);
    assert.equal(await db.routeReceptions.count(), 0);
    assert.equal(await db.routeReceptionItems.count(), 0);
    assert.equal((await db.routeClosures.get(closureId)).reception_status, 'pending');
    db.syncQueue.hook('creating').unsubscribe(failQueue);
    const received = await Promise.all([repository.registerLocalRouteReception(input), repository.registerLocalRouteReception({ ...input, route_closure_id: alias })]);
    assert.equal(received[0].reception.id, received[1].reception.id, 'aliases and double clicks produce one receipt');
    assert.equal(await db.routeReceptions.count(), 1);
    assert.equal(await db.syncQueue.count(), 2);
    assert.equal((await db.inventory.toArray())[0].quantity, 43, 'receiving confirmation does not silently zero seller stock');
    const receiptAlias = randomUUID();
    await db.routeReceptions.update(received[0].reception.local_id, { remote_id: receiptAlias });
    await db.routeReceptionItems.update(received[0].items[0].local_id, { route_reception_id: receiptAlias });
    await repository.registerLocalRouteReception(input);
    assert.equal(await db.routeReceptions.count(), 1, 'downloaded details may refer to the acknowledged remote receipt ID');
    await assert.rejects(repository.registerLocalRouteReception({ ...input, cash_received: 1900 }), /otros datos/);
    assert.equal((await db.routeReceptions.toArray())[0].cash_received, 1863);
    await assert.rejects(repository.registerLocalRouteReception({ ...input, items: [...input.items, ...input.items] }), /repetido/);
    await assert.rejects(repository.registerLocalRouteReception({ ...input, items: [{ ...input.items[0], received_quantity: -1 }] }), /no es valida/);

    const missing = randomUUID();
    await db.routeClosures.put({ id: missing, local_id: missing, reception_status: 'received', reception_id: randomUUID(), sync_status: 'synced' });
    await assert.rejects(repository.registerLocalRouteReception({ ...input, route_closure_id: missing }), /falta descargar/);
    assert.equal((await db.routeClosures.get(missing)).reception_status, 'received', 'incomplete download cannot reopen received work');
    const executionId = randomUUID();
    await db.routeExecutions.put({ id: executionId, local_id: executionId, route_id: randomUUID(), seller_id: randomUUID(), status: 'completed' });
    await repository.registerLocalRouteReception({ ...input, route_closure_id: executionId });
    assert.equal(await db.routeReceptions.count(), 2, 'legacy execution lookup is included in the local transaction');
    const atomicId = randomUUID();
    await db.routeClosures.put({ id:atomicId, local_id:atomicId, reception_status:'pending', sync_status:'synced' });
    const atomicInput = {...input,route_closure_id:atomicId};
    await db.routeClosureItems.put({id:randomUUID(),local_id:randomUUID(),route_closure_id:atomicId,product_id:productId,expected_quantity:43});
    const financialClose = {id:atomicId,daily_closure_status:'closed',daily_closure_closed_by:f.control.userId,daily_closure_received_cash:1863,
      daily_closure_snapshot:{inventoryContract:'physical-count-v2',receivedCash:1863,money:{expectedCash:1863,receivedCash:1863,difference:0},
        merchandise:{finalStock:[{productId,quantity:43}],expectedFinalStock:[{productId,quantity:43}],differences:[]},
        differences:[],totals:{inventoryDifferenceUnits:0}}};
    await assert.rejects(repository.registerAndCloseLocalRouteReception({...atomicInput,items:[]},financialClose),/Faltan productos/);
    await assert.rejects(repository.registerAndCloseLocalRouteReception(atomicInput,{...financialClose,daily_closure_snapshot:{}}),/resumen/);
    const failClose = (_key,row) => { if(row.entityName === 'route_closure') throw new Error('Financial outbox unavailable'); };
    db.syncQueue.hook('creating',failClose);
    await assert.rejects(repository.registerAndCloseLocalRouteReception(atomicInput,financialClose),/Financial outbox unavailable/);
    assert.equal(await db.routeReceptions.count(),2,'financial failure rolls back receipt and products');
    assert.equal((await db.routeClosures.get(atomicId)).reception_status,'pending');
    db.syncQueue.hook('creating').unsubscribe(failClose);
    await repository.registerAndCloseLocalRouteReception(atomicInput,financialClose);
    assert.equal((await db.routeClosures.get(atomicId)).daily_closure_status,'closed');
    assert.equal((await db.routeClosures.get(atomicId)).reception_status,'received');
    await repository.registerAndCloseLocalRouteReception(atomicInput,financialClose);
    assert.equal(await db.routeReceptions.count(),3,'completed local confirmation is idempotent');
  } finally { await db.delete(); }
}

async function networkTests() {
  const f = fixture();
  const closureId = randomUUID(), receptionId = randomUUID(), productId = randomUUID();
  f.remote.set('route_closures:' + closureId, { id: closureId, seller_id: f.control.userId });
  const reception = { id: receptionId, route_closure_id: closureId, supervisor_id: f.control.userId,
    cash_expected: 1863, cash_received: 1863, total_expected_units: 43, total_received_units: 43, notes: 'QA only' };
  await f.seed('route_reception', 'routeReceptions', 'route_receptions', reception);
  f.control.afterWrite = async () => { f.control.afterWrite = null; throw new Error('Network response lost after commit'); };
  await f.processor.processSyncQueue();
  await f.processor.processSyncQueue({ retryErrors: true });
  assert.equal(f.writes.length, 1, 'lost response retry does not rewrite a receipt');
  assert.equal((await f.db.syncQueue.get(1)).status, 'synced');

  const duplicateId = randomUUID();
  await f.seed('route_reception', 'routeReceptions', 'route_receptions', { ...reception, id: duplicateId });
  await f.processor.processSyncQueue();
  assert.equal(f.writes.length, 1, 'same closure maps to its existing receipt without another insert');
  assert.equal((await f.db.routeReceptions.get(duplicateId)).remote_id, receptionId);
  const conflictId = randomUUID();
  await f.seed('route_reception', 'routeReceptions', 'route_receptions', { ...reception, id: conflictId, cash_received: 999 });
  await f.processor.processSyncQueue();
  assert.equal((await f.db.syncQueue.get(3)).status, 'error');
  assert.equal(f.remote.get('route_receptions:' + receptionId).cash_received, 1863);
  const detailId = randomUUID();
  await f.seed('route_reception_item', 'routeReceptionItems', 'route_reception_items', { id: detailId, route_reception_id: receptionId,
    product_id: productId, expected_quantity: 43, received_quantity: 43, discrepancy_quantity: 0 });
  await f.processor.processSyncQueue();
  await f.seed('route_reception_item', 'routeReceptionItems', 'route_reception_items', { id: randomUUID(), route_reception_id: receptionId,
    product_id: productId, expected_quantity: 43, received_quantity: 0, discrepancy_quantity: -43 });
  await f.processor.processSyncQueue();
  assert.equal(f.remote.get('route_reception_items:' + detailId).received_quantity, 43, 'another device cannot overwrite a confirmed product count');

  const download = fixture({ deniedTable: 'route_reception_items' });
  download.remote.set('route_closures:' + closureId, { id: closureId, seller_id: download.control.userId });
  download.remote.set('route_receptions:' + receptionId, reception);
  download.remote.set('route_reception_items:' + detailId, { id: detailId, route_reception_id: receptionId, product_id: productId, received_quantity: 43 });
  const expectedItemId = randomUUID();
  download.remote.set('route_closure_items:' + expectedItemId, { id: expectedItemId, route_closure_id: closureId, product_id: productId,
    expected_quantity: 43, counted_quantity: 0 });
  const shared = download.load('@/lib/offline/sharedCommercialData');
  await assert.rejects(shared.refreshSharedSellerActivity([download.control.userId]));
  assert.equal((await download.db.routeClosures.toArray()).length, 0, 'failed receipt detail download does not publish an incomplete closure snapshot');
  download.control.deniedTable = null;
  await shared.refreshSharedSellerActivity([download.control.userId]);
  assert.equal((await download.db.routeReceptions.toArray()).length, 1);
  assert.equal((await download.db.routeReceptionItems.get(detailId)).received_quantity, 43);
  assert.equal((await download.db.routeClosureItems.get(expectedItemId)).quantity, 43, 'expected closing inventory is not confused with supervisor physical count');
  await shared.cacheRemoteActivityRows('routeClosureItems', [{ id: expectedItemId, route_closure_id: closureId, product_id: productId,
    expected_quantity: 0, counted_quantity: 43 }]);
  assert.equal((await download.db.routeClosureItems.get(expectedItemId)).quantity, 0, 'explicit expected zero is preserved');
}

async function run() {
  await localTests(); await networkTests(); await atomicNetworkTests();
  await draftRecoveryTests('draft'); await draftRecoveryTests('confirmation'); await draftRecoveryTests('changed');
  console.log('PASS: receipt rollback, alias/double-click recovery, immutable money/quantities, no implicit stock reset and complete cross-device downloads.');
}
async function atomicNetworkTests() {
  const f = fixture();
  const closureId=randomUUID(),receiptId=randomUUID(),productId=randomUUID(),itemId=randomUUID();
  const version='2026-10-10T04:00:00Z';
  const receipt={id:receiptId,route_closure_id:closureId,supervisor_id:f.control.userId,received_by:f.control.userId,
    cash_expected:1863,cash_received:1863,cash_difference:0,total_expected_units:43,total_received_units:43,notes:'Atomic QA'};
  await f.seed('route_reception','routeReceptions','route_receptions',receipt);
  const item={id:itemId,route_reception_id:receiptId,product_id:productId,expected_quantity:43,received_quantity:43,discrepancy_quantity:0};
  await f.seed('route_reception_item','routeReceptionItems','route_reception_items',item);
  f.remote.set('route_closures:'+closureId,{id:closureId,seller_id:f.control.userId,updated_at:version});
  await f.seed('route_closure','routeClosures','route_closures',{id:closureId,remote_id:closureId,seller_id:f.control.userId,
    server_updated_at:version,reception_id:receiptId,reception_status:'received',daily_closure_status:'closed',
    daily_closure_received_cash:1863,daily_closure_closed_by:f.control.userId,daily_closure_snapshot:{receivedCash:1863}});
  let commits=0,loseResponse=true;
  f.control.rpc=async (name,args)=>{
    assert.equal(name,'confirm_route_liquidation');
    assert.equal(args.p_items.length,1);
    const current=f.remote.get('route_closures:'+closureId);
    if(current.daily_closure_status !== 'closed') {
      assert.equal(args.p_expected_version,version);
      f.remote.set('route_receptions:'+receiptId,args.p_receipt);
      f.remote.set('route_reception_items:'+itemId,args.p_items[0]);
      f.remote.set('route_closures:'+closureId,{...current,...args.p_close,updated_at:'2026-10-10T05:00:00Z'});
      commits++;
    }
    if(loseResponse) {loseResponse=false;throw new Error('Network response lost after commit');}
    return {data:{id:closureId,reception_id:receiptId,updated_at:'2026-10-10T05:00:00Z'},error:null};
  };
  await f.processor.processSyncQueue();
  assert.equal(f.writes.length,0,'receipt rows cannot bypass the pending atomic financial confirmation');
  await f.processor.processSyncQueue({retryErrors:true});
  assert.equal(commits,1,'RPC retry cannot create another liquidation');
  assert.ok((await f.db.syncQueue.toArray()).every(row=>row.status==='synced'));
  assert.equal(f.writes.length,0,'recovery acknowledges receipt rows without rewriting money or quantities');
}
async function draftRecoveryTests(loss) {
  const f = fixture();
  const closureId = randomUUID(), receiptId = randomUUID(), itemId = randomUUID();
  const version = '2026-10-10T04:00:00Z';
  await f.seed('route_reception', 'routeReceptions', 'route_receptions', {
    id: receiptId, route_closure_id: closureId, supervisor_id: f.control.userId, received_by: f.control.userId,
    cash_expected: 100, cash_received: 100, total_expected_units: 1, total_received_units: 1,
  });
  await f.seed('route_reception_item', 'routeReceptionItems', 'route_reception_items', {
    id: itemId, route_reception_id: receiptId, product_id: randomUUID(), expected_quantity: 1, received_quantity: 1,
  });
  await f.seed('route_closure', 'routeClosures', 'route_closures', {
    id: closureId, seller_id: f.control.userId, route_execution_id: randomUUID(), updated_at: version,
    status: 'completed', reception_id: receiptId, reception_status: 'received', daily_closure_status: 'closed',
    daily_closure_received_cash: 100, daily_closure_closed_by: f.control.userId, daily_closure_snapshot: {},
  });
  let calls = 0, commits = 0;
  f.control.rpc = async (_name, args) => {
    calls++;
    const current = f.remote.get('route_closures:' + closureId);
    if (current.daily_closure_status !== 'closed') {
      assert.equal(args.p_expected_version, version, 'only an identical draft recovers its server version');
      commits++;
      f.remote.set('route_closures:' + closureId, { ...current, ...args.p_close, updated_at: version });
      f.remote.set('route_receptions:' + receiptId, args.p_receipt);
      f.remote.set('route_reception_items:' + itemId, args.p_items[0]);
      if (loss === 'confirmation') throw new Error('Confirmation response lost');
    }
    return { data: { id: closureId, reception_id: receiptId, updated_at: version }, error: null };
  };
  if (loss !== 'confirmation') f.control.afterWrite = async ({ table }) => {
    if (table !== 'route_closures') return;
    f.control.afterWrite = null;
    if (loss === 'changed') f.remote.set('route_closures:' + closureId, {
      ...f.remote.get('route_closures:' + closureId), status: 'changed_elsewhere',
    });
    throw new Error('Draft response lost');
  };
  await f.processor.processSyncQueue();
  await f.processor.processSyncQueue({ retryErrors: true });
  assert.equal(f.writes.filter(write => write.table === 'route_closures').length, 1, 'a lost draft never creates a second closure');
  if (loss === 'changed') {
    assert.equal(calls, 0, 'a changed draft cannot acquire a fresh version and silently overwrite another device');
    assert.equal((await f.db.routeClosures.get(closureId)).sync_status, 'error');
  } else {
    assert.equal(commits, 1, 'draft and confirmation response losses recover exactly once');
    assert.ok((await f.db.syncQueue.toArray()).every(row => row.status === 'synced'));
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
