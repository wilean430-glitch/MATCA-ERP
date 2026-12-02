// Deploy only the reviewed directory, never infer a source from the caller's cwd.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),auditFile=process.argv[2];
if(!auditFile)throw Error('Provide the release review audit JSON.');
const audit=JSON.parse(fs.readFileSync(path.resolve(root,auditFile),'utf8'));
const stage=fs.realpathSync(audit.reviewSource),work=fs.realpathSync(path.join(root,'work'));
const relative=path.relative(work,stage);
if(!relative||relative.startsWith('..')||path.isAbsolute(relative))throw Error('The reviewed source must be an isolated directory inside work.');
// A review or a successful build is not a complete quality gate. Fail before
// linking or deploying when the exact candidate has no current critical evidence.
const qualityGuard=path.join(stage,'scripts/assert-quality-ready.cjs');
if(!fs.existsSync(qualityGuard))throw Error('Quality gate missing: prepare and verify this exact candidate before deployment.');
require(qualityGuard).assertReady(stage);
if(!audit.sourceHashes||!Object.keys(audit.sourceHashes).length)throw Error('Missing reviewed hashes.');
for(const[file,expected]of Object.entries(audit.sourceHashes)){
 const target=path.resolve(stage,file),rel=path.relative(stage,target);
 if(rel.startsWith('..')||path.isAbsolute(rel))throw Error('Invalid reviewed path.');
 const actual=crypto.createHash('sha256').update(fs.readFileSync(target)).digest('hex');
 if(actual!==expected)throw Error('Reviewed source changed: '+file);
}
const project={projectId:'prj_D6SVrnnMJ2uCU0G0Z0CpFftm1rwB',orgId:'team_hCmKDH8kzQNxdXOqJw2wL0Vj',projectName:'matca-erp'};
const link=path.join(stage,'.vercel','project.json');
if(fs.existsSync(link)){const old=JSON.parse(fs.readFileSync(link));if(old.projectId!==project.projectId||old.orgId!==project.orgId)throw Error('Different deployment project.');}
if(process.argv.includes('--check-only')){console.log(JSON.stringify({checked:true,stage,release:audit.release,reviewedFiles:Object.keys(audit.sourceHashes).length}));process.exit(0);}
fs.mkdirSync(path.dirname(link),{recursive:true});fs.writeFileSync(link,JSON.stringify(project,null,2));
const cli=path.join(root,'.npm-cache/_npx/67eb4586ca667318/node_modules/vercel/dist/index.js');
const args=[cli,'--cwd',stage,'deploy',stage,'--prod','--skip-domain','--yes'];
if(process.argv.includes('--force'))args.push('--force');
const result=spawnSync(process.execPath,args,{cwd:root,stdio:'inherit',shell:false});
if(result.error)throw result.error;
process.exitCode=result.status??1;
