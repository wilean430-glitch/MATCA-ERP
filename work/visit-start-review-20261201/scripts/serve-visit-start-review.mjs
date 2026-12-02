import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
// Serve only the isolated browser-test build, never dist or real credentials.
const directory=path.resolve('outputs/visit-start/browser-cache/compiled');
const types={'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.png':'image/png'};
const toolbar=`<aside style="padding:14px;background:#ecfdf5;color:#115e59;font:14px system-ui;position:relative;z-index:1"><strong>Prueba local · datos de ejemplo</strong><p>No guarda datos en Supabase. Inicia la visita y recarga para comprobar que continúa.</p><button onclick="resetTest('normal')">Ruta normal</button> <button onclick="resetTest('combined')">Ruta combinada</button> <button onclick="resetTest('active-offline')">Continuar sin señal</button></aside><script>async function resetTest(mode){if(window.qaDb)await window.qaDb.delete();localStorage.removeItem('seeded');location.href='/?case='+mode;}</script>`;
const server=http.createServer(async(req,res)=>{try{const name=new URL(req.url,'http://localhost').pathname;let file=path.resolve(directory,'.'+(name==='/'?'/index.html':decodeURIComponent(name)));const rel=path.relative(directory,file);if(rel.startsWith('..')||path.isAbsolute(rel)){res.writeHead(403);return res.end();}let data=await fs.readFile(file);if(name==='/')data=Buffer.from(data.toString().replace('<body>','<body>'+toolbar));res.setHeader('Content-Type',types[path.extname(file)]??'application/octet-stream');res.setHeader('Cache-Control','no-store');res.end(data);}catch{res.writeHead(404);res.end();}});
server.listen(4474,'127.0.0.1',()=>console.log('Local review: http://127.0.0.1:4474/'));
