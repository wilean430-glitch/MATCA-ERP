const fs=require('node:fs'),file='scripts/preview-workspace-simplification-20261103.mjs';let s=fs.readFileSync(file,'utf8');
const old='<div className="app-frame admin-frame"><AdminNavigation/><main';
if(!s.includes(old))throw Error('Missing preview shell');
s=s.replace(old,'<div className={window.reviewRole===\'Prospector\'?\'app-frame\':\'app-frame admin-frame\'}>{window.reviewRole===\'Prospector\'?<nav style={{padding:16,color:\'#087f70\'}}>Vista prospectista · ejemplo</nav>:<AdminNavigation/>}<main');
s=s.replace('Simulación local: puedes proponer y autorizar para probar.','Simulación local: propone un regreso y cambia a administración para autorizarlo.');fs.writeFileSync(file,s);
