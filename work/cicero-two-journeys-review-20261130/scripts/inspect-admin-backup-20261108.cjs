const fs=require('node:fs'),crypto=require('node:crypto');
const backup=JSON.parse(fs.readFileSync('C:/Users/Leonardo/.codex/attachments/021fd7d4-0406-47c0-a619-46799add3311/Texto pegado.txt','utf8').replace(/^\uFEFF/,'').trim());
const oldVisit='dfffcea8-6667-4687-b8d8-ad69029098ab',oldSale='0c860471-0626-472b-baf1-9fd410af0244';
const out='outputs/admin-sync-repair-20261108';fs.mkdirSync(out,{recursive:true});
const records=backup.records.filter(r=>r.status!=='synced');
fs.writeFileSync(out+'/pending-packet.json',JSON.stringify({actor:backup.userId,checksum:backup.checksum,records,tables:backup.tables},null,2));
console.log(JSON.stringify(backup.records.filter(r=>r.localId===oldVisit||r.payload.visit_id===oldVisit||r.payload.sale_id===oldSale).map(r=>({queue:r.id,entity:r.entityName,status:r.status,local:r.localId,id:r.payload.id,created:r.createdAt,revision:r.revision,quantity:r.payload.quantity,arrival:r.payload.arrival_at,departure:r.payload.departure_at})),null,2));
console.log({unresolved:records.length,backupSha256:crypto.createHash('sha256').update(fs.readFileSync('C:/Users/Leonardo/.codex/attachments/021fd7d4-0406-47c0-a619-46799add3311/Texto pegado.txt')).digest('hex')});
