const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
if(!fs.existsSync(path.join(root,'.git'))){console.log('Git hooks: archivo sin repositorio Git; no se instala hook local.');process.exit(0);}
let current='';try{current=execFileSync('git',['config','--get','core.hooksPath'],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();}catch(error){if(error.status!==1)throw error;}
if(current&&current!=='.githooks')throw Error('Ya hay otro hooksPath configurado; se conserva sin sobrescribirlo.');
if(!fs.existsSync(path.join(root,'.githooks/pre-push')))throw Error('Falta el hook pre-push de MATCA.');
execFileSync('git',['config','--local','core.hooksPath','.githooks'],{cwd:root,stdio:'inherit'});
console.log('MATCA pre-push instalado: build y test:sync obligatorios.');
