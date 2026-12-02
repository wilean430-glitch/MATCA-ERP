const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),auditPath=path.join(root,'backups/final-optimization-review-20261108.json'),audit=JSON.parse(fs.readFileSync(auditPath)),stage=audit.reviewSource,base=path.join(root,'work/projection-queue-review-20261107');
for(const[file,hash]of Object.entries(audit.sourceHashes)){assert(!path.relative(root,path.resolve(root,file)).startsWith('..'));assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(stage,file))).digest('hex'),hash);assert.equal(fs.readFileSync(path.join(root,file),'utf8').replaceAll('\r\n','\n'),fs.readFileSync(path.join(base,file),'utf8').replaceAll('\r\n','\n'),'Root source changed independently: '+file);}
for(const file of audit.removedFiles){assert(!fs.existsSync(path.join(stage,file)));assert.equal(fs.readFileSync(path.join(root,file),'utf8'),fs.readFileSync(path.join(base,file),'utf8'));}
for(const file of Object.keys(audit.sourceHashes))fs.copyFileSync(path.join(stage,file),path.join(root,file));
for(const file of audit.removedFiles)fs.unlinkSync(path.join(root,file));
audit.rootMirrored=true;fs.writeFileSync(auditPath,JSON.stringify(audit,null,2));console.log('Mirrored only nine reviewed files and removed the obsolete resolver declaration; unrelated root changes preserved.');
