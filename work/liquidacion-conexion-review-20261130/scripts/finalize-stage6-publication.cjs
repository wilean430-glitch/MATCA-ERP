const fs=require('node:fs');
const auditPath='backups/audit-warehouse-release-20261128.json',audit=JSON.parse(fs.readFileSync(auditPath));
const proof=JSON.parse(fs.readFileSync('outputs/audit-warehouse-release-20261128/public.json'));
if(!proof.passed||!proof.allOfflineAssetsAccessible||!proof.stage6Included||proof.stage7FieldTestComplete)throw Error('Publication proof incomplete');
Object.assign(audit,{deploymentId:'dpl_GiDBxBxJvBmho6T45nF4ks5T2h7Y',deployment:'https://matca-au2krrdre-matca-erp.vercel.app',production:proof.origin,publishedAt:proof.checkedAt,verified:proof,stage6Published:true,stage7FieldTestComplete:false,newSupabaseMigration:false});
fs.writeFileSync(auditPath,JSON.stringify(audit,null,2));
const p=audit.reviewSource+'/review/status.json',status=JSON.parse(fs.readFileSync(p));
Object.assign(status,{implementation:'stage6-published-stage7-field-pending',stage6Reviewed:true,stage6Published:true,stage7Published:false,productionPublished:true,publishedRelease:audit.release,production:audit.production,publishedAt:audit.publishedAt,publishedSourceHashes:audit.sourceHashes,fieldGuide:'android-dia-completo.html'});
status.stage7.complete=false;status.stage7.fullDayFieldTest=false;fs.writeFileSync(p,JSON.stringify(status,null,2));
const h=audit.reviewSource+'/review/index.html';let html=fs.readFileSync(h,'utf8');
html=html.replace('<main>','<main><p class="notice"><strong>Etapa 6 publicada y verificada.</strong> La etapa 7 sigue pendiente de su prueba real. <a href="android-dia-completo.html">Guía para la jornada en Android</a>.</p>')
 .replace('Esta revisión de las etapas 6 y 7 sigue solo en la computadora.','La etapa 6 ya está publicada. La etapa 7 conserva su prueba de campo pendiente.')
 .replace('Estas etapas no se publicaron, no se hizo push a GitHub y no se aplicaron ajustes de base de datos para ellas.','La etapa 6 se publicó después de tu revisión. La etapa 7 no se dio por terminada. No se hizo push a GitHub ni se aplicaron ajustes nuevos de base de datos para este bloque.');
fs.writeFileSync(h,html);
const checklistPath=audit.reviewSource+'/review/field-checklist.json',checklist=JSON.parse(fs.readFileSync(checklistPath));
checklist.candidate=audit.release;checklist.releasePublishedAt=audit.publishedAt;
checklist.checks[0].text='Confirmar la versión publicada en Sync y comprobar bloqueo/desbloqueo durante la jornada normal.';
fs.writeFileSync(checklistPath,JSON.stringify(checklist,null,2));
console.log(JSON.stringify({stage6Published:true,release:audit.release,offlineAssets:proof.offlineAssets,stage7FieldTestComplete:false,newSupabaseMigration:false}));
