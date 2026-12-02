const fs=require('node:fs');const dir='outputs/weekly-route-audit-20261113';
const headers={'User-Agent':'MATCA-RoutePreview/1.0 (one-off user-authorized route review)'};
async function get(url,file){if(fs.existsSync(`${dir}/${file}`))return JSON.parse(fs.readFileSync(`${dir}/${file}`));const r=await fetch(url,{headers,signal:AbortSignal.timeout(45000)});if(!r.ok)throw Error(`${r.status}: ${url.split('?')[0]}`);const d=await r.json();fs.writeFileSync(`${dir}/${file}`,JSON.stringify(d));return d;}
(async()=>{
 const command=process.argv[2];
 if(command==='origin-map'){
 const r=await fetch('https://api.openstreetmap.org/api/0.6/map?bbox=-89.657,20.923,-89.650,20.931',{headers,signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error(String(r.status));const xml=await r.text();fs.writeFileSync(`${dir}/origin-map-north.osm`,xml);
 const nodes=new Map([...xml.matchAll(/<node\s+([^>]+)>/g)].map(m=>{const attrs=Object.fromEntries([...m[1].matchAll(/(\w+)="([^"]*)"/g)].map(a=>[a[1],a[2]]));return[attrs.id,{lat:Number(attrs.lat),lon:Number(attrs.lon)}];}));
 const ways=[...xml.matchAll(/<way\s+[^>]*?\bid="(\d+)"[^>]*>([\s\S]*?)<\/way>/g)].map(m=>({id:m[1],nodes:[...m[2].matchAll(/<nd ref="(\d+)"/g)].map(a=>a[1]),tags:Object.fromEntries([...m[2].matchAll(/<tag k="([^"]*)" v="([^"]*)"/g)].map(a=>[a[1],a[2]]))}));
 const named=ways.filter(w=>/96.?[Bb]|^Calle 14[13]$/.test(w.tags.name??''));
 const b=named.filter(w=>/96.?[Bb]/.test(w.tags.name)),cross=named.filter(w=>/^Calle 14[13]$/.test(w.tags.name));
 console.log(JSON.stringify({ways:named.map(w=>({...w,coordinates:w.nodes.map(n=>nodes.get(n))})),intersections:cross.flatMap(c=>b.flatMap(s=>c.nodes.filter(n=>s.nodes.includes(n)).map(n=>({street:c.tags.name,node:n,...nodes.get(n)}))))},null,2));return;
 }
 if(command==='origin-bounded'){
 const d=await get('https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=10&bounded=1&viewbox=-89.68,20.94,-89.62,20.89&q='+encodeURIComponent('Calle 96 B'),'origin-bounded.json');console.log(JSON.stringify(d,null,2));return;
 }
 if(command==='streets'){
 const q='[out:json][timeout:25];(way[highway](20.895,-89.705,20.995,-89.600);way[aeroway](20.895,-89.705,20.995,-89.600););out geom;';
 const d=await get('https://overpass.kumi.systems/api/interpreter?data='+encodeURIComponent(q),'osm-streets.json');
 console.log(JSON.stringify({ways:d.elements.length,addressWays:d.elements.filter(w=>/^Calle (96.?[Bb]|141|143)$/.test(w.tags?.name??'')).map(w=>({id:w.id,name:w.tags.name,geometry:w.geometry}))}));return;
 }
 if(command==='origin-street'){
 const q='Calle 96-B, Merida, Yucatan, Mexico';
 const d=await get('https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=5&q='+encodeURIComponent(q),'origin-street-geocode.json');console.log(JSON.stringify(d,null,2));return;
 }
 if(command==='origin'){
 const q='Calle 96B 294A, Emiliano Zapata Sur I, Merida, Yucatan, Mexico';
 const d=await get('https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=5&q='+encodeURIComponent(q),'origin-geocode.json');console.log(JSON.stringify(d,null,2));return;
 }
 const preview=JSON.parse(fs.readFileSync(`${dir}/preview-data.json`));const origin=JSON.parse(fs.readFileSync(`${dir}/origin.json`));
 const points=[{id:'origin',name:'Salida',location:origin},...preview.rows.filter(s=>s.location)];
 const coords=points.map(p=>`${p.location.lon.toFixed(7)},${p.location.lat.toFixed(7)}`).join(';');
 const matrix=await get(`https://routing.openstreetmap.de/routed-car/table/v1/driving/${coords}?annotations=distance,duration`,'road-matrix.json');
 if(matrix.code!=='Ok')throw Error(JSON.stringify(matrix));const m=matrix.distances,n=m.length;
 if(m.some(r=>r.some(v=>v==null)))throw Error('Unreachable coordinates in road matrix');
 function cost(a){let d=m[0][a[0]];for(let i=1;i<a.length;i++)d+=m[a[i-1]][a[i]];return d+m[a.at(-1)][0];}
 function improve(a){let best=cost(a),changed=true,passes=0;while(changed&&passes++<100){changed=false;for(let i=0;i<a.length-1;i++)for(let j=i+1;j<a.length;j++){const b=[...a.slice(0,i),...a.slice(i,j+1).reverse(),...a.slice(j+1)],c=cost(b);if(c<best-.1){a=b;best=c;changed=true;}}for(let i=0;i<a.length;i++)for(let j=0;j<a.length;j++){if(i===j)continue;const b=a.slice(),[x]=b.splice(i,1);b.splice(j,0,x);const c=cost(b);if(c<best-.1){a=b;best=c;changed=true;}}}return{order:a,meters:best};}
 let best=null;for(let first=1;first<n;first++){const order=[first],remaining=new Set(Array.from({length:n-1},(_,i)=>i+1).filter(i=>i!==first));while(remaining.size){const last=order.at(-1);const next=[...remaining].sort((a,b)=>m[last][a]-m[last][b])[0];order.push(next);remaining.delete(next);}const candidate=improve(order);if(!best||candidate.meters<best.meters)best=candidate;}
 const routePoints=[points[0],...best.order.map(i=>points[i]),points[0]];
 const routeCoords=routePoints.map(p=>`${p.location.lon.toFixed(7)},${p.location.lat.toFixed(7)}`).join(';');
 const road=await get(`https://routing.openstreetmap.de/routed-car/route/v1/driving/${routeCoords}?overview=full&geometries=geojson&steps=false`,'road-geometry.json');
 if(road.code!=='Ok')throw Error(JSON.stringify(road));
 const route=road.routes[0];const stops=best.order.map((i,j)=>({...points[i],order:j+1,legMeters:route.legs[j].distance,legSeconds:route.legs[j].duration,snapMeters:matrix.destinations[i].distance}));
 const original=Array.from({length:n-1},(_,i)=>i+1);
 const output={origin,provider:'OSRM / OpenStreetMap',objective:'Menor distancia por calles; busqueda heuristica multiorigen, inversion y reubicacion. No garantiza el optimo global. Sin trafico en vivo.',roundTrip:true,meters:route.distance,seconds:route.duration,baselineMeters:cost(original),stops,missing:preview.rows.filter(s=>!s.location),geometry:route.geometry,returnLeg:route.legs.at(-1),waypoints:road.waypoints};
 fs.writeFileSync(`${dir}/road-preview.json`,JSON.stringify(output));
 console.log(JSON.stringify({meters:output.meters,seconds:output.seconds,baseline:output.baselineMeters,stops:stops.map(s=>({n:s.order,name:s.name,meters:s.legMeters,snap:s.snapMeters})),missing:output.missing.map(s=>s.name)},null,2));
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
