const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const{createHash}=require('node:crypto'),{execFileSync}=require('node:child_process');
async function run(){
 const root=path.resolve(__dirname,'..'),release=path.join(root,'work/production-areas-release-20261023'),dist=path.join(release,'dist'),candidate=process.argv[2];
 const files=['/index.html','/sw.js',...fs.readdirSync(path.join(dist,'assets')).map(n=>'/assets/'+n)],results=[];
 const hash=b=>createHash('sha256').update(b).digest('hex');
 for(const file of files){let bytes;
  if(candidate){const output=path.join(root,'outputs/production-areas-candidate',file);fs.mkdirSync(path.dirname(output),{recursive:true});
   execFileSync(process.execPath,[path.join(root,'.npm-cache/_npx/67eb4586ca667318/node_modules/vercel/dist/index.js'),'curl',file,'--deployment',candidate,'--','--silent','--show-error','--fail','--ssl-no-revoke','--max-time','30','--output',output],{cwd:release,timeout:45000,stdio:['ignore','pipe','pipe']});bytes=fs.readFileSync(output);
  }else{const response=await fetch('https://matca-erp.vercel.app'+file,{signal:AbortSignal.timeout(15000),cache:'no-store'});assert.equal(response.status,200,file);bytes=Buffer.from(await response.arrayBuffer());}
  assert.equal(hash(bytes),hash(fs.readFileSync(path.join(dist,file))),'artifact mismatch: '+file);
  if(file==='/sw.js')assert.ok(bytes.toString().includes('matca-erp-v2026-10-23-production-areas-1'));
  results.push({file,sha256:hash(bytes),matchesLocal:true});
 }
 const report={target:candidate??'https://matca-erp.vercel.app',results};
 fs.writeFileSync(path.join(root,'outputs',candidate?'production-areas-candidate-verification.json':'production-areas-public-verification.json'),JSON.stringify(report,null,2));
 console.log(JSON.stringify(report));
}
run().catch(e=>{console.error(e.message);if(e.stderr)console.error(e.stderr.toString());process.exitCode=1;});
