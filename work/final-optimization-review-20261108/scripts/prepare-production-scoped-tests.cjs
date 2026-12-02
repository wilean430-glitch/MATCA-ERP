const fs=require('node:fs'),base='work/production-reads-review-20261107/';let s=fs.readFileSync('scripts/test-production-staff-postgres.cjs','utf8');
const anchor="await db.exec(fs.readFileSync('supabase/migrations/20261023190821_production_staff_workspace.sql','utf8'));";
if(!s.includes(anchor))throw Error('Fixture anchor missing');
s=s.replace(anchor,anchor+"\nawait db.exec(fs.readFileSync('supabase/migrations/20261107192950_production_staff_scoped_reads.sql','utf8'));\nawait db.exec(fs.readFileSync('supabase/migrations/20261107192950_production_staff_scoped_reads.sql','utf8'));");
s=s.replace("console.log('PASS: fixed areas", "await require('./production-scoped-postgres-checks.cjs')({db,actor,snap,admin,supervisor,worker,fryer,other,op,op2,raw,finished,id});\nconsole.log('PASS: fixed areas");
fs.writeFileSync(base+'scripts/test-production-scoped-postgres.cjs',s);fs.copyFileSync('scripts/production-scoped-postgres-checks.cjs',base+'scripts/production-scoped-postgres-checks.cjs');
