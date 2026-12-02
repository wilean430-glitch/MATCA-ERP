const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const { createClient } = require('@supabase/supabase-js');
const { randomUUID } = require('node:crypto');
const { fixture: syncFixture } = require('./test-sync-recovery.cjs');
const tick = () => new Promise(resolve => setImmediate(resolve));

function fixture(fetcher) {
  const module = { exports: {} }, timers = new Map();
  let timerId = 0, fetchCalls = 0;
  const context = {
    exports: module.exports, AbortController, DOMException, Request, Response, URL,
    setTimeout: (callback, delay) => { assert.equal(delay, 25000); timers.set(++timerId, callback); return timerId; },
    clearTimeout: id => timers.delete(id),
    fetch: (...args) => { fetchCalls++; return fetcher(...args); },
  };
  const code = ts.transpileModule(fs.readFileSync('src/lib/supabase/boundedFetch.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, context);
  return { boundedFetch: module.exports.boundedFetch, timers, calls: () => fetchCalls,
    expire: () => { assert.equal(timers.size, 1); [...timers.values()][0](); } };
}

async function run() {
  {
    const f = fixture(() => new Promise(() => {}));
    const request = f.boundedFetch('https://local.test'); f.expire();
    await assert.rejects(request, { name: 'TimeoutError' });
    assert.equal(f.timers.size, 0, 'non-cooperative fetch cannot stall the caller');
    const controller = new AbortController();
    const cancelled = f.boundedFetch('https://local.test', { signal: controller.signal });
    controller.abort();
    await assert.rejects(cancelled, { name: 'AbortError' });
    const preAborted = new AbortController(); preAborted.abort();
    const before = f.calls();
    await assert.rejects(f.boundedFetch(new Request('https://local.test', { signal: preAborted.signal })), { name: 'AbortError' });
    assert.equal(f.calls(), before, 'already cancelled requests never reach fetch');
    assert.equal(f.timers.size, 0);
  }
  {
    let stream;
    const f = fixture(async () => new Response(new ReadableStream({ start(controller) {
      stream = controller;
      controller.enqueue(new TextEncoder().encode('{"id":'));
    } }), { headers: { 'Content-Type': 'application/json' } }));
    let settled = false;
    const request = f.boundedFetch('https://local.test', { method: 'POST' });
    request.then(() => { settled = true; }, () => { settled = true; });
    await tick();
    assert.equal(settled, false, 'headers alone never acknowledge a complete response');
    assert.equal(f.timers.size, 1, 'deadline remains active during partial JSON');
    f.expire();
    await assert.rejects(request, { name: 'TimeoutError' });
    stream.enqueue(new TextEncoder().encode('"late"}')); stream.close();
    await tick();
    assert.equal(f.timers.size, 0);
    assert.equal(f.calls(), 1, 'a late body cannot create an automatic duplicate POST');
  }
  {
    let stream;
    const f = fixture(async () => new Response(new ReadableStream({ start(controller) { stream = controller; } })));
    const controller = new AbortController();
    const request = f.boundedFetch('https://local.test', { signal: controller.signal });
    await tick(); controller.abort();
    await assert.rejects(request, { name: 'AbortError' });
    stream.close(); await tick();
    assert.equal(f.timers.size, 0, 'caller cancellation covers body consumption too');
  }
  {
    const original = new Response(new Uint8Array([0, 255, 128, 10]), { status: 201, statusText: 'Created', headers: { 'X-Proof': 'kept' } });
    Object.defineProperties(original, { url: { value: 'https://local.test/final' }, redirected: { value: true } });
    const f = fixture(async () => original);
    const response = await f.boundedFetch('https://local.test');
    assert.equal(response.status, 201); assert.equal(response.statusText, 'Created');
    assert.equal(response.headers.get('X-Proof'), 'kept');
    assert.equal(response.url, original.url); assert.equal(response.redirected, true); assert.equal(response.type, original.type);
    assert.deepEqual([...new Uint8Array(await response.clone().arrayBuffer())], [0, 255, 128, 10]);
    assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [0, 255, 128, 10]);
    assert.equal(f.timers.size, 0, 'complete responses release timer and remain consumable');
    for (const status of [204, 205, 304]) {
      const empty = fixture(async () => new Response(null, { status }));
      assert.equal((await empty.boundedFetch('https://local.test')).status, status);
      assert.equal(empty.timers.size, 0);
      const mobileResponse = new Response(null, { status, headers: { 'X-Proof': 'mobile-empty' } });
      Object.defineProperty(mobileResponse, 'body', { value: new Response('').body });
      const mobile = fixture(async () => mobileResponse);
      const accepted = await mobile.boundedFetch('https://local.test', { method: 'PATCH' });
      assert.equal(accepted, mobileResponse, 'mobile empty streams must preserve the original null-body response');
      assert.equal(await accepted.text(), '');
      assert.equal(accepted.headers.get('X-Proof'), 'mobile-empty');
      assert.equal(mobile.calls(), 1);
      assert.equal(mobile.timers.size, 0);
    }
    const error = fixture(async () => new Response('{"code":"23514","message":"business conflict"}', { status: 409 }));
    const conflict = await error.boundedFetch('https://local.test');
    assert.equal(conflict.status, 409);
    assert.equal((await conflict.json()).code, '23514', 'business errors retain their body');
  }
  {
    let writes = 0;
    const f = fixture(async (_url, init) => {
      assert.ok(['PATCH', 'POST'].includes(init.method));
      writes++;
      const response = new Response(null, { status: 204 });
      Object.defineProperty(response, 'body', { value: new Response('').body });
      return response;
    });
    const client = createClient('https://local.test', 'not-a-real-key', {
      global: { fetch: f.boundedFetch }, auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const saved = await client.from('routes').update({ default_seller_id: 'seller' }).eq('id', 'route');
    assert.equal(saved.error, null, 'a committed minimal PATCH cannot become a Response constructor error');
    const cleared = await client.rpc('clear_fixed_route_user', { p_route_id: 'route' });
    assert.equal(cleared.error, null, 'void RPC responses remain valid');
    assert.equal(writes, 2, 'one request per explicit action, without automatic replay');
    assert.equal(f.timers.size, 0);
  }
  {
    // Real processor/outbox semantics after the server commits an atomic sale
    // but only sends part of its acknowledgement back to the phone.
    const app = syncFixture({ atomicSales: true });
    const sale = randomUUID(), item = randomUUID(), visit = randomUUID(), product = randomUUID();
    const version = '2026-10-16T04:00:00Z';
    app.remote.set('visits:' + visit, { id: visit, seller_id: app.control.userId });
    await app.seed('sale', 'sales', 'sales', { id: sale, visit_id: visit, seller_id: app.control.userId,
      store_id: randomUUID(), status: 'cerrada', subtotal: 26, discount_total: 0, total: 26 });
    await app.seed('sale_item', 'saleItems', 'sale_items', { id: item, sale_id: sale, product_id: product,
      quantity: 2, unit_price: 13, subtotal: 26, discount_amount: 0 });
    let started, stream, commits = 0;
    const ready = new Promise(resolve => { started = resolve; });
    const transport = fixture(async (_url, init) => {
      const packet = JSON.parse(init.body);
      if (!app.remote.has('sales:' + sale)) {
        commits++;
        app.remote.set('sales:' + sale, { ...packet.p_sale, updated_at: version });
        app.remote.set('sale_items:' + item, { ...packet.p_items[0], updated_at: version });
      }
      const response = new Response(new ReadableStream({ start(controller) {
        stream = controller; controller.enqueue(new TextEncoder().encode('{"id":'));
      } }));
      started(); return response;
    });
    app.control.rpc = async (name, args) => {
      assert.equal(name, 'create_sale_with_items');
      const response = await transport.boundedFetch('https://local.test/rest/v1/rpc/' + name, { method: 'POST', body: JSON.stringify(args) });
      return { data: await response.json(), error: null };
    };
    const upload = app.processor.processSyncQueue();
    await ready; await tick();
    assert.equal(app.processor.getIsSyncRunning(), true);
    transport.expire(); await upload;
    const pending = await app.db.syncQueue.get(1);
    assert.equal(pending.status, 'pending'); assert.ok(pending.nextAttemptAt);
    assert.equal((await app.db.sales.get(sale)).total, 26);
    assert.equal((await app.db.sales.get(sale)).sync_status, 'pending');
    assert.equal(app.processor.getIsSyncRunning(), false, 'partial body releases processor busy state');
    stream.enqueue(new TextEncoder().encode('"' + sale + '"}')); stream.close(); await tick();
    assert.equal((await app.db.syncQueue.get(1)).status, 'pending', 'late body never falsely marks the outbox confirmed');
    await app.processor.processSyncQueue();
    assert.equal((await app.db.syncQueue.get(1)).status, 'pending', 'automatic retry respects backoff');
    await app.processor.processSyncQueue({ retryErrors: true });
    assert.ok((await app.db.syncQueue.toArray()).every(row => row.status === 'synced'));
    assert.equal(commits, 1); assert.equal(transport.calls(), 1, 'recovery acknowledges the existing atomic sale without reposting');
    assert.equal(app.remote.get('sale_items:' + item).quantity, 2);
    assert.equal(app.writes.length, 0, 'no partial REST fallback');
  }
  {
    // Exercise the installed Supabase client, including its JSON body parser.
    let committed = false, writes = 0, interrupted = true, stream;
    const f = fixture(async (_url, init) => {
      assert.equal(init.method, 'POST');
      const input = JSON.parse(init.body);
      assert.equal(input.operation_id, 'durable-operation');
      if (!committed) { committed = true; writes++; }
      if (interrupted) return new Response(new ReadableStream({ start(controller) {
        stream = controller; controller.enqueue(new TextEncoder().encode('{"id":'));
      } }), { headers: { 'Content-Type': 'application/json' } });
      return new Response('{"id":"durable-operation","accepted":true}', { headers: { 'Content-Type': 'application/json' } });
    });
    const supabase = createClient('https://local.test', 'not-a-real-key', {
      global: { fetch: f.boundedFetch }, auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const request = Promise.resolve(supabase.rpc('commit_test_operation', { operation_id: 'durable-operation' }));
    await tick(); await tick(); f.expire();
    const failed = await request;
    assert.ok(failed.error); assert.match(failed.error.message, /timeout/i);
    assert.equal(writes, 1); assert.equal(f.calls(), 1);
    stream.enqueue(new TextEncoder().encode('"durable-operation","accepted":true}')); stream.close();
    interrupted = false;
    const retry = await supabase.rpc('commit_test_operation', { operation_id: 'durable-operation' });
    assert.equal(retry.error, null); assert.equal(retry.data.id, 'durable-operation');
    assert.equal(writes, 1, 'idempotent replay acknowledges the committed operation once');
    assert.equal(f.timers.size, 0);
  }
  console.log('PASS: full-response deadlines, stalled JSON, caller cancellation, ignored late bodies, binary/status/header preservation and installed Supabase lost-ack replay. No network or production writes.');
}
run().catch(error => { console.error(error); process.exitCode = 1; });
