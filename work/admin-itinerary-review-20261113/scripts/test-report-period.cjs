const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createClient}=require('@supabase/supabase-js');
const stage=path.resolve('C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/work/final-optimization-review-20261108'),out='outputs/report-period-review-20261107';
const {fixture}=require(stage+'/scripts/test-sync-recovery.cjs');
const prior=require(path.resolve('C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/work/large-lists-review-20261107/scripts/test-sync-recovery.cjs')).fixture().load('@/features/reports/salesReportModel');
const dates=fixture().load('@/features/reports/reportDateRange');
function data(old=5000,current=12){
 const t={sales:[],sale_items:[],payments:[],stores:[{id:'store',name:'Tienda QA'}],products:[{id:'product',name:'Papa QA'}],user_profiles:[{id:'profile',user_id:'seller',display_name:'Persona QA'}]};
 const add=(id,date,extra={})=>{t.sales.push({id,visit_id:'v'+id,seller_id:'seller',store_id:'store',sold_at:date,created_at:date,subtotal:39,discount_total:0,total:39,status:'cobrada',...extra});t.sale_items.push({id:'i'+id,sale_id:id,product_id:'product',quantity:3,unit_price:13,subtotal:39});t.payments.push({id:'p'+id,visit_id:extra.visit_id||'v'+id,seller_id:'seller',amount:39,status:'registrado',paid_at:'2027-01-01T18:00:00Z'});};
 for(let i=0;i<old;i++)add('old'+String(i).padStart(5,'0'),'2026-10-01T18:00:00Z');
 for(let i=0;i<current;i++)add('new'+String(i).padStart(5,'0'),'2026-11-07T18:00:00Z');
 return {t,add};
}
function setup(t){
 const calls=[],state={fail:'',before:null};
 const transport=async(input,options={})=>{
  const url=new URL(typeof input==='string'?input:input.url),table=url.pathname.split('/').at(-1);
  assert.equal(url.hostname,'report-fixture.invalid');assert.ok(!options.method||options.method==='GET','No mutation transport');
  if(options.signal?.aborted)throw new Error('Aborted test read');
  calls.push({table,filter:url.searchParams.get('or'),offset:Number(url.searchParams.get('offset')||0),fields:url.searchParams.get('select')});
  state.before?.();
  if(table===state.fail)return new Response(JSON.stringify({code:'42501',message:'Permission denied in fixture'}),{status:403});
  let rows=t[table].slice();
  for(const[key,value]of url.searchParams){if(value.startsWith('in.')){const ids=value.slice(4,-1).split(',').map(s=>s.replace(/^"|"$/g,''));rows=rows.filter(r=>ids.includes(String(r[key])));}}
  const filter=url.searchParams.get('or');
  if(filter){
   const lower=filter.match(/sold_at\.gte\.([^,)]+)/)?.[1],upper=filter.match(/sold_at\.lt\.([^,)]+)/)?.[1];
   assert.ok(filter.includes('sold_at.is.null'),'fallback must only apply when sold_at is null');
   rows=rows.filter(r=>{const time=Date.parse(r.sold_at??r.created_at);return (!lower||time>=Date.parse(lower))&&(!upper||time<Date.parse(upper));});
  }
  rows.sort((a,b)=>a.id.localeCompare(b.id));
  const offset=Number(url.searchParams.get('offset')||0),limit=Number(url.searchParams.get('limit')||1000);
  const fields=url.searchParams.get('select').split(',');
  return new Response(JSON.stringify(rows.slice(offset,offset+limit).map(row=>Object.fromEntries(fields.filter(k=>k in row).map(k=>[k,row[k]])))),{headers:{'content-type':'application/json'}});
 };
 const supabase=createClient('https://report-fixture.invalid','not-a-real-key',{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},global:{fetch:transport}});
 const f=fixture({moduleOverrides:{'./reportDateRange':dates,'@/lib/supabase/client':{supabase}},browserEnvironment:{AbortController}});
 return {f,calls,state,api:f.load('@/features/reports/salesReportApi'),model:f.load('@/features/reports/salesReportModel')};
}
function full(t){return{sales:t.sales,items:t.sale_items,payments:t.payments,stores:t.stores,products:t.products,profiles:t.user_profiles,fetchedAt:''};}
(async()=>{
 assert.equal(dates.reportDayStart('2026-11-01'),'2026-11-01T06:00:00.000Z');
 assert.equal(dates.reportDayStart('2022-04-03'),'2022-04-03T06:00:00.000Z');
 assert.equal(dates.reportDayStart('2022-04-04'),'2022-04-04T05:00:00.000Z');
 assert.equal(dates.reportDayStart('2022-10-30'),'2022-10-30T05:00:00.000Z');
 assert.equal(dates.reportDayStart('2022-10-31'),'2022-10-31T06:00:00.000Z');
 for(const range of [{from:'2026-02-30'},{to:'2026-11-01),id.gt.0'},{from:'2026-11-02',to:'2026-11-01'}])assert.throws(()=>dates.salesDateFilter(range));
 const {t,add}=data();
 add('start','2026-11-01T06:00:00Z');add('before','2026-11-01T05:59:59.999Z');add('last','2026-12-01T05:59:59.999Z');add('after','2026-12-01T06:00:00Z');
 add('fallback',null,{created_at:'2026-11-07T18:00:00Z'});add('future','2027-01-01T18:00:00Z',{created_at:'2026-11-07T18:00:00Z'});
 add('cancel','2026-11-07T18:00:00Z',{status:'cancelada'});add('deleted','2026-11-07T18:00:00Z',{deleted_at:'2026-11-08T00:00:00Z'});
 add('old-shared','2026-10-01T18:00:00Z',{visit_id:'shared'});add('new-shared','2026-11-07T18:00:00Z',{visit_id:'shared'});
 const small=setup(t),selected=await small.api.readSalesArchive({from:'2026-11-01',to:'2026-11-30'});
 const expected=prior.buildSalesReport(full(t)).filter(s=>s.day>='2026-11-01'&&s.day<='2026-11-30');
 assert.deepEqual(structuredClone(small.model.buildSalesReport(selected)),structuredClone(expected),'Every selected sale, amount, payment and ambiguity must match full archive');
 assert.equal(small.model.buildSalesReport(selected).find(s=>s.id==='new-shared').paid,0);
 assert.ok(selected.contextSales.some(s=>s.id==='old-shared'));assert.ok(!selected.items.some(i=>i.sale_id==='old-shared'));
 assert.ok(small.calls.filter(c=>c.table==='sales'&&!c.fields.includes('sold_at')).every(c=>!c.filter),'Context must not be restricted by selected dates');
 const monthRequests=small.calls.length;assert.ok(monthRequests<15);
 small.calls.length=0;const all=await small.api.readSalesArchive();assert.deepEqual(structuredClone(small.model.buildSalesReport(all)),structuredClone(prior.buildSalesReport(full(t))));const allRequests=small.calls.length;
 small.state.fail='products';await assert.rejects(small.api.readSalesArchive({from:'2026-11-01',to:'2026-11-30'}));small.state.fail='';
 small.state.before=()=>{small.state.before=null;small.f.load('@/lib/offline/syncIdentity').setSyncIdentity('different-account');};await assert.rejects(small.api.readSalesArchive({from:'2026-11-01',to:'2026-11-30'}),/cuenta cambio/);
 const largeData=data(100,1101),large=setup(largeData.t),largeResult=await large.api.readSalesArchive({from:'2026-11-01',to:'2026-11-30'});assert.equal(largeResult.sales.length,1101);assert.equal(large.model.salesTotal(large.model.buildSalesReport(largeResult)),1101*39);assert.ok(large.calls.some(c=>c.table==='sales'&&c.offset===1000));
 const captures=[],shared=fixture({browserEnvironment:{AbortController},moduleOverrides:{'./salesReportApi':{readSalesArchive:(range,signal)=>new Promise((resolve,reject)=>captures.push({range,signal,resolve,reject}))}}});
 const read=shared.load('@/features/reports/reportArchiveReader').createReportArchiveReader(),one=read({from:'2026-11-01'}),two=read({from:'2026-11-01'});assert.equal(captures.length,1);one.release();assert.equal(captures[0].signal.aborted,false);two.release();assert.equal(captures[0].signal.aborted,true);const retry=read({from:'2026-11-01'});assert.equal(captures.length,2);captures[0].reject(Error('cancelled'));captures[1].resolve(selected);await retry.promise;retry.release();
 fs.writeFileSync(out+'/model-api-results.json',JSON.stringify({passed:true,timezoneBoundaries:true,historicalDST:true,selectedMatchesFullArchive:true,oldVisitPaymentAmbiguityPreserved:true,historyStillComplete:true,moreThan1000SelectedSales:true,failedChildRejects:true,lateAccountSwitchRejects:true,sharedReadsAndCancellation:true,monthRequests,allRequests,fixtureSales:t.sales.length,realNetworkRequests:0},null,2));
 console.log('PASS: selected dates equal full-archive results; Mexico DST, boundaries, legacy dates, cancelled/deleted sales, cross-period payment ambiguity, 1101 selected rows, errors, account switch and shared abortable reads.');console.log({monthRequests,allRequests});
})().catch(error=>{console.error(error);process.exitCode=1});
