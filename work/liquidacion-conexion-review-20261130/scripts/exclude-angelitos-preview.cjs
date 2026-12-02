const fs=require('node:fs'),assert=require('node:assert/strict');
const dir='outputs/weekly-route-audit-20261113';
const original=JSON.parse(fs.readFileSync(`${dir}/preview-data.json`,'utf8'));
const excluded=original.rows.filter(s=>s.code==='MAT00001');assert.equal(excluded.length,1);
const rows=original.rows.filter(s=>s.code!=='MAT00001');assert.equal(rows.length,36);
const products=original.products.map((p,j)=>{
 const historical=rows.filter(s=>!s.estimated).reduce((n,s)=>n+s.amounts[j],0);
 const provisional=rows.filter(s=>s.estimated).reduce((n,s)=>n+s.amounts[j],0);
 return{...p,historical,provisional,base:Math.ceil(historical+provisional-1e-9),recommended:Math.ceil((historical+provisional)*1.2/5-1e-9)*5};
});
const stock={...original,rows,products,totalBase:products.reduce((n,p)=>n+p.base,0),totalRecommended:products.reduce((n,p)=>n+p.recommended,0),estimatedStores:rows.filter(s=>s.estimated).map(s=>s.name),missingLocations:[],excludedStores:[{id:excluded[0].id,name:excluded[0].name,code:excluded[0].code,reason:'Excluida por indicacion del usuario'}]};
fs.writeFileSync(`${dir}/preview-data-36.json`,JSON.stringify(stock,null,2));
const file='C:/Users/Leonardo/.codex/visualizations/2026/08/31/01a0590d-e0af-77e0-ac9e-aadbcec84b87/recorrido-pendientes-semana.html';
let html=fs.readFileSync(file,'utf8');const match=html.match(/ const D=(.+);\r?\n/);assert(match);
const data=JSON.parse(match[1]);assert.equal(data.road.stops.length,36);assert(!data.road.stops.some(s=>s.code==='MAT00001'));
data.stock={...data.stock,products,totalBase:stock.totalBase,totalRecommended:stock.totalRecommended,rows:data.stock.rows.filter(s=>s.code!=='MAT00001')};
html=html.replace(match[0],' const D='+JSON.stringify(data).replace(/</g,'\\u003c')+';\n');
html=html.replace('Mercancía para las 37 tiendas','Mercancía para las 36 tiendas')
 .replace('7 tiendas con estimación por tiendas de su misma ruta','6 tiendas con estimación por tiendas de su misma ruta')
 .replace('Los Angelitos: sin ubicación registrada; pendiente de colocar en el recorrido. Su mercancía sí está incluida. Salida aproximada: ','Los Angelitos excluida del recorrido y de la carga. Salida aproximada: ');
assert(!html.includes('37 tiendas'));assert(Buffer.byteLength(html)<1e6);fs.writeFileSync(file,html);
const quote=x=>'"'+String(x).replace(/"/g,'""')+'"';
const road=JSON.parse(fs.readFileSync(`${dir}/road-preview.json`,'utf8'));
const csv=[['Orden','Tienda','Codigo',...products.map(p=>p.name),'Total estimado'],...road.stops.map(s=>[s.order,s.name,s.code,...s.amounts.map(n=>n.toFixed(2)),s.amounts.reduce((n,a)=>n+a,0).toFixed(2)])];
fs.writeFileSync(`${dir}/recorrido-y-carga-36.csv`,'\ufeff'+csv.map(r=>r.map(quote).join(',')).join('\r\n'));
fs.writeFileSync(`${dir}/recorrido-y-carga-36.txt`,'\ufeff'+['MATCA · Carga para 36 tiendas · Los Angelitos excluida',...products.map(p=>`${p.name}: base ${p.base}; llevar con margen ${p.recommended}`),`TOTAL: base ${stock.totalBase}; llevar ${stock.totalRecommended}`,'Margen del 20%, redondeado hacia arriba a multiplos de 5 por producto.','30 tiendas con historial reciente; 6 con cantidades provisionales. No incluye piezas para cambios.',...road.stops.map(s=>`${s.order}. ${s.name} | ${s.code}`)].join('\r\n'));
console.log(JSON.stringify({products:products.map(p=>({name:p.name,base:p.base,recommended:p.recommended})),base:stock.totalBase,recommended:stock.totalRecommended,removedRaw:excluded[0].amounts.reduce((n,a)=>n+a,0),stores:rows.length},null,2));
