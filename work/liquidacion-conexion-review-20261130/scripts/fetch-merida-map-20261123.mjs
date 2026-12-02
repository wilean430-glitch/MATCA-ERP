import fs from 'node:fs/promises';
const out='outputs/route-organization-20261123/map';
const query='[out:json][timeout:35];(way["highway"~"^(motorway|trunk|primary|secondary|tertiary|motorway_link|trunk_link|primary_link|secondary_link)$"](20.885,-89.715,21.005,-89.585);way["aeroway"~"^(runway|aerodrome)$"](20.885,-89.715,21.005,-89.585););out geom;';
const results=await Promise.allSettled([
(async()=>{const r=await fetch('https://overpass.kumi.systems/api/interpreter',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded','User-Agent':'MATCA-route-review/1.0'},body:new URLSearchParams({data:query}),signal:AbortSignal.timeout(45000)});if(!r.ok)throw Error('OSM HTTP '+r.status);const d=await r.json();if(d.remark)throw Error(d.remark);await fs.writeFile(out+'/osm-geometry.json',JSON.stringify(d));return{source:'OSM',ways:d.elements.length};})(),
(async()=>{const r=await fetch('https://cdn.jsdelivr.net/npm/d3@7.9.0/dist/d3.min.js',{signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error('D3 HTTP '+r.status);const s=await r.text();await fs.writeFile(out+'/d3-7.9.0.min.js',s);return{source:'D3 7.9.0',bytes:s.length};})()
]);for(const r of results)console.log(r.status==='fulfilled'?r.value:{error:r.reason.message});if(results.some(r=>r.status==='rejected'))process.exitCode=1;
