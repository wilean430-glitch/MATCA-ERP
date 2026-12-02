const fs=require('node:fs'),path=require('node:path');
const source=path.resolve('work/audit-stages-4-5-20261128'),target=path.resolve('work/audit-stages-6-7-20261128');
if(fs.existsSync(target))throw Error('Review copy already exists');fs.mkdirSync(target,{recursive:true});
for(const d of ['src','api','server','public','scripts','supabase'])fs.cpSync(source+'/'+d,target+'/'+d,{recursive:true});
for(const f of ['package.json','package-lock.json','index.html','vite.config.ts','vercel.json','.vercelignore','tsconfig.json','tsconfig.app.json','tsconfig.node.json','tsconfig.server.json'])if(fs.existsSync(source+'/'+f))fs.copyFileSync(source+'/'+f,target+'/'+f);
fs.mkdirSync(target+'/review');for(const f of ['route-permissions.sql','rollback-route-permissions.sql'])fs.copyFileSync(source+'/review/'+f,target+'/review/'+f);
const release=JSON.parse(fs.readFileSync('backups/audit-closures-routes-release-20261128.json'));
fs.writeFileSync(target+'/audit-baseline.json',JSON.stringify({release:release.release,source,sourceHashes:release.sourceHashes,scope:['production-purchases','final-cross-profile-validation'],productionChanges:false},null,2));
console.log(JSON.stringify({review:target,linkedToVercel:false,productionChanges:false}));
