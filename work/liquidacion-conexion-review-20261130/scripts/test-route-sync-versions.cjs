const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { fixture } = require('./test-sync-recovery.cjs');

async function run() {
  const loads = fixture();
  const oldLoadId = randomUUID(), newLoadId = randomUUID(), routeId = randomUUID();
  const oldLoad = { id: oldLoadId, seller_id: loads.control.userId, route_plan_id: routeId, load_plan_id: randomUUID(), status: 'cerrada', updated_at: '2026-10-06T20:00:00Z' };
  loads.remote.set('seller_loads:' + oldLoadId, oldLoad);
  await loads.seed('route_load', 'routeLoads', 'seller_loads', { id: newLoadId, seller_id: loads.control.userId,
    route_plan_id: routeId, load_plan_id: randomUUID(), status: 'pending', updated_at: '2026-10-09T20:00:00Z' });
  await loads.processor.processSyncQueue();
  assert.equal(loads.remote.get('seller_loads:' + oldLoadId).status, 'cerrada');
  assert.equal(loads.remote.get('seller_loads:' + newLoadId).status, 'pendiente_recepcion', 'same route on a later plan is a different load');
  assert.equal((await loads.db.routeLoads.get(newLoadId)).server_updated_at, '2026-10-09T20:00:00Z');
  const repo = loads.load('@/lib/offline/localRouteLoadRepository');
  await repo.saveLocalRouteLoad({ id: newLoadId, status: 'received', received_at: '2026-10-09T20:10:00Z', updated_at: '2026-10-09T20:10:00Z' });
  loads.control.afterWrite = async () => { loads.control.afterWrite = null; throw new Error('Network response lost after commit'); };
  await loads.processor.processSyncQueue();
  const writes = loads.writes.length;
  await loads.processor.processSyncQueue({ retryErrors: true });
  assert.equal(loads.writes.length, writes, 'response loss reuses confirmed receipt instead of rewriting it');
  assert.equal((await loads.db.routeLoads.get(newLoadId)).sync_status, 'synced');

  loads.remote.set('seller_loads:' + newLoadId, { ...loads.remote.get('seller_loads:' + newLoadId), status: 'cerrada', updated_at: '2026-10-09T23:00:00Z' });
  await repo.saveLocalRouteLoad({ id: newLoadId, status: 'started' });
  await loads.processor.processSyncQueue();
  assert.equal(loads.remote.get('seller_loads:' + newLoadId).status, 'cerrada', 'old phone cannot reopen a load closed elsewhere');
  assert.equal((await loads.db.syncQueue.get(3)).status, 'error');

  const zeros = fixture();
  const loadId = randomUUID(), itemId = randomUUID();
  await zeros.db.routeLoads.put({ local_id: loadId, id: loadId, remote_id: loadId, sync_status: 'synced', received_at: '2026-10-09T20:00:00Z' });
  zeros.remote.set('seller_loads:' + loadId, { id: loadId });
  await zeros.seed('route_load_item', 'routeLoadItems', 'seller_load_items', { id: itemId, seller_load_id: loadId, product_id: randomUUID(),
    planned_quantity: 20, loaded_quantity: 20, received_quantity: 0, current_quantity: 0 });
  await zeros.processor.processSyncQueue();
  assert.equal(zeros.remote.get('seller_load_items:' + itemId).received_quantity, 0);
  assert.equal(zeros.remote.get('seller_load_items:' + itemId).current_quantity, 0);

  const closed = fixture();
  const executionId = randomUUID();
  closed.remote.set('route_executions:' + executionId, { id: executionId, route_id: routeId, seller_id: closed.control.userId,
    status: 'completed', started_at: '2026-10-06T20:00:00Z', completed_at: '2026-10-07T03:30:00Z' });
  await closed.seed('route_execution', 'routeExecutions', 'route_executions', { id: executionId, remote_id: executionId,
    route_id: routeId, seller_id: closed.control.userId, status: 'active' });
  await closed.processor.processSyncQueue();
  assert.equal(closed.writes.length, 0, 'even a legacy payload without start time cannot reopen a closed execution');
  assert.equal((await closed.db.routeExecutions.get(executionId)).status, 'completed');

  const missing = fixture();
  await missing.seed('route_closure', 'routeClosures', 'route_closures', { id: randomUUID(), seller_id: missing.control.userId,
    daily_closure_status: 'closed', daily_closure_received_cash: 1863 });
  await missing.processor.processSyncQueue();
  assert.equal(missing.writes.length, 0, 'missing financial-close columns cannot silently acknowledge a close');
  assert.equal((await missing.db.syncQueue.get(1)).status, 'error');
  const missingQuantity = fixture();
  missingQuantity.control.omittedColumn = 'expected_quantity';
  await missingQuantity.seed('route_closure_item', 'routeClosureItems', 'route_closure_items', { id: randomUUID(),
    route_closure_id: randomUUID(), product_id: randomUUID(), quantity: 43 });
  await missingQuantity.processor.processSyncQueue();
  assert.equal(missingQuantity.writes.length, 0, 'closing stock cannot be dropped to force a successful upload');
  assert.equal((await missingQuantity.db.syncQueue.get(1)).status, 'error');
  const expected = fixture();
  const expectedItem = randomUUID();
  await expected.seed('route_closure_item', 'routeClosureItems', 'route_closure_items', { id: expectedItem,
    route_closure_id: randomUUID(), product_id: randomUUID(), quantity: 43 });
  await expected.processor.processSyncQueue();
  assert.equal(expected.remote.get('route_closure_items:' + expectedItem).expected_quantity,43);
  assert.equal(expected.remote.get('route_closure_items:' + expectedItem).counted_quantity,undefined,'physical counts are never fabricated');
  const packet=fixture();
  const localClosure=randomUUID(),remoteClosure=randomUUID(),localExecution=randomUUID(),remoteExecution=randomUUID(),receipt=randomUUID();
  const version='2026-10-14T23:00:00Z';
  packet.remote.set('route_closures:'+remoteClosure,{id:remoteClosure,seller_id:packet.control.userId,route_execution_id:remoteExecution,updated_at:version});
  packet.remote.set('route_executions:'+remoteExecution,{id:remoteExecution,seller_id:packet.control.userId,route_id:routeId,status:'completed'});
  await packet.db.routeExecutions.put({id:localExecution,local_id:localExecution,remote_id:remoteExecution,sync_status:'synced'});
  await packet.db.routeReceptions.put({id:receipt,local_id:receipt,route_closure_id:localClosure,supervisor_id:packet.control.userId,
    cash_expected:0,cash_received:0,total_expected_units:0,total_received_units:0,notes:''});
  let calls=0;
  packet.control.rpc=async(name,args)=>{
    assert.equal(name,'confirm_route_liquidation');
    assert.equal(args.p_closure_id,remoteClosure);
    assert.equal(args.p_close.daily_closure_snapshot.identity.closureId,remoteClosure);
    assert.equal(args.p_close.daily_closure_snapshot.identity.routeExecutionId,remoteExecution);
    assert.equal(args.p_close.daily_closure_snapshot.money.expectedCash,0,'canonical IDs do not rewrite amounts');
    calls++;
    return {data:{id:remoteClosure,updated_at:'2026-10-15T00:00:00Z',reception_id:receipt},error:null};
  };
  await packet.seed('route_closure','routeClosures','route_closures',{id:localClosure,remote_id:remoteClosure,server_updated_at:version,
    route_id:routeId,route_execution_id:localExecution,seller_id:packet.control.userId,reception_id:receipt,
    daily_closure_status:'closed',daily_closure_received_cash:0,daily_closure_cash_difference:0,
    daily_closure_closed_by:packet.control.userId,daily_closure_closed_at:'2026-10-14T23:01:00Z',
    daily_closure_snapshot:{identity:{closureId:localClosure,routeExecutionId:localExecution},money:{expectedCash:0}},daily_closure_justification:null});
  await packet.processor.processSyncQueue();
  assert.equal(calls,1,'a full confirmation canonicalizes acknowledged parent aliases');
  assert.equal((await packet.db.syncQueue.get(1)).status,'synced');
  for(const mode of ['missingSchema','missingSeal','wrongSeal','wrongClosure','validSeal','missingReturn','wrongReturn','validReturn']) {
    const f=fixture({journeySeals:mode!=='missingSchema'}),id=randomUUID(),receiptId=randomUUID();
    const manifest={contract:'journey-v1',sellerId:f.control.userId,operatorId:randomUUID(),startedAt:'2026-10-16T00:00:00Z',
      finishedAt:'2026-10-16T01:00:00Z',visits:[],sales:[],saleItems:[],payments:[],changes:[],changeItems:[],movements:[]};
    f.remote.set('route_closures:'+id,{id,seller_id:f.control.userId,updated_at:version});
    await f.db.routeReceptions.put({id:receiptId,local_id:receiptId,route_closure_id:id,supervisor_id:f.control.userId,
      cash_expected:0,cash_received:0,total_expected_units:0,total_received_units:0});
    f.control.rpc=async()=>({data:{id:mode==='wrongClosure'?randomUUID():id,updated_at:version,reception_id:receiptId,
      ...(['wrongReturn','validReturn'].includes(mode)?{inventory_returned_at:version,inventory_closed_through_at:mode==='wrongReturn'?'2020-01-01T00:00:00Z':manifest.finishedAt}:{}),
      ...(mode==='missingSeal'?{}:{server_seal:{contract:'journey-v1',hash:'a'.repeat(32),verifiedAt:version,
        visits:mode==='wrongSeal'?1:0,sales:0,payments:0,movements:0}})},error:null});
    await f.seed('route_closure','routeClosures','route_closures',{id,remote_id:id,server_updated_at:version,
      seller_id:f.control.userId,closed_at:manifest.finishedAt,sync_manifest:manifest,reception_id:receiptId,daily_closure_status:'closed',
      daily_closure_received_cash:0,daily_closure_cash_difference:0,daily_closure_closed_by:f.control.userId,
      daily_closure_closed_at:version,daily_closure_snapshot:{journeyManifest:manifest,money:{expectedCash:0},
        ...(['missingReturn','wrongReturn','validReturn'].includes(mode)?{inventoryContract:'physical-count-v3'}:{})},daily_closure_justification:null});
    await f.processor.processSyncQueue();
    assert.equal((await f.db.syncQueue.get(1)).status,['validSeal','validReturn'].includes(mode)?'synced':'error',mode+' cannot produce a false confirmed ACK');
    if(mode==='validReturn')assert.equal((await f.db.routeReceptions.get(receiptId)).inventory_closed_through_at,manifest.finishedAt,'confirmed return marker is cached with the receipt');
    assert.ok(await f.db.routeReceptions.get(receiptId),'receipt survives a failed seal ACK');
  }
  console.log('PASS: distinct route loads, acknowledged versions, lost-response retry, closed-route protection, explicit zero receipts and financial-close schema checks.');
}
run().catch(error => { console.error(error); process.exitCode = 1; });
