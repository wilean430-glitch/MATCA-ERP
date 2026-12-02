const fs=require('node:fs'),assert=require('node:assert/strict');
const dir='outputs/weekly-route-audit-20261113',read=n=>JSON.parse(fs.readFileSync(`${dir}/${n}.json`,'utf8'));
const audit=read('result'),h=read('history'),prospects=read('prospect-locations');
const products=['PAP-NAT-50','PAP-PIC-50','PAP-JAL-50','PAP-QUE-50','PLA-NAT-65','PLA-CHL-65'].map(sku=>h.products.find(p=>p.sku===sku));
const rows=audit.unvisited.map(s=>{
 const locations=h.locations.filter(l=>l.store_id===s.id&&l.latitude!=null&&l.longitude!=null).sort((a,b)=>Number(b.is_primary)-Number(a.is_primary)||String(b.updated_at).localeCompare(String(a.updated_at)));
 const loc=locations[0]??prospects.find(p=>p.store_id===s.id&&p.latitude!=null&&p.longitude!=null);
 const history=h.sales.filter(t=>t.store_id===s.id&&t.items.some(i=>i.quantity>0)).sort((a,b)=>b.sold_at.localeCompare(a.sold_at));
 // Recent purchases only: September contains tiny early/test-era transactions.
 const sample=history.filter(t=>t.sold_at>='2026-10-01T00:00:00-06:00').slice(0,3);
 const amounts=products.map(p=>sample.length?sample.reduce((sum,t)=>sum+t.items.filter(i=>i.product_id===p.id).reduce((n,i)=>n+i.quantity,0),0)/sample.length:0);
 return{...s,name:s.name.replace(/\s+/g,' ').replace('La temaxe�a','La Temaxeña'),location:loc?{lat:Number(loc.latitude),lon:Number(loc.longitude),source:locations.length?'store':'prospect'}:null,historyCount:history.length,sampleCount:sample.length,lastSale:history[0]?.sold_at??null,sample:sample.map(t=>({id:t.id,date:t.sold_at,pieces:t.items.reduce((n,i)=>n+i.quantity,0),products:products.map(p=>t.items.filter(i=>i.product_id===p.id).reduce((n,i)=>n+i.quantity,0))})),amounts,estimated:!sample.length};
});
const median=a=>{const v=a.slice().sort((a,b)=>a-b);return v.length%2?v[(v.length-1)/2]:(v[v.length/2-1]+v[v.length/2])/2;};
for(const s of rows.filter(s=>s.estimated)){
 const peers=rows.filter(t=>t.routeId===s.routeId&&!t.estimated);const pool=peers.length?peers:rows.filter(t=>!t.estimated);
 const target=median(pool.map(t=>t.amounts.reduce((a,b)=>a+b,0)));
 const mix=products.map((_,j)=>pool.reduce((sum,t)=>sum+t.amounts[j],0));const total=mix.reduce((a,b)=>a+b,0);
 s.amounts=mix.map(n=>n/total*target);s.estimateBasis={peerStores:pool.length,medianPieces:target,route:s.route};
}
for(const s of rows)s.pieces=Math.ceil(s.amounts.reduce((a,b)=>a+b,0));
const quantities=products.map((p,j)=>{const historical=rows.filter(s=>!s.estimated).reduce((n,s)=>n+s.amounts[j],0),provisional=rows.filter(s=>s.estimated).reduce((n,s)=>n+s.amounts[j],0);return{...p,historical,provisional,base:Math.ceil(historical+provisional),recommended:Math.ceil((historical+provisional)*1.2/5)*5};});
const output={weekStart:audit.weekStart,weekEnd:audit.weekEnd,captured_at:h.captured_at,method:'Promedio por producto de las ultimas tres compras desde el 1 de octubre; sin compras recientes: mediana de piezas y mezcla de productos de las tiendas con historial de la misma ruta. Compra potencial, no probabilidad de venta. Recomendacion: 20% extra, redondeado hacia arriba a multiplos de 5 por producto.',rows,products:quantities,totalBase:quantities.reduce((n,p)=>n+p.base,0),totalRecommended:quantities.reduce((n,p)=>n+p.recommended,0),historyStores:rows.filter(s=>!s.estimated).length,estimatedStores:rows.filter(s=>s.estimated).map(s=>s.name),missingLocations:rows.filter(s=>!s.location).map(s=>s.name),recentSales:rows.reduce((n,s)=>n+s.sampleCount,0)};
assert.equal(rows.length,37);assert.equal(new Set(rows.map(s=>s.id)).size,37);
fs.writeFileSync(`${dir}/preview-data.json`,JSON.stringify(output,null,2));
console.log(JSON.stringify({...output,rows:rows.map(s=>({name:s.name,location:s.location,pieces:s.pieces,sales:s.sampleCount}))},null,2));
