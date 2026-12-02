const fs=require('node:fs');
function replace(file,before,after){const source=fs.readFileSync(file,'utf8');if(!source.includes(before))throw Error('Missing edit marker in '+file);fs.writeFileSync(file,source.replace(before,after));}
replace('src/features/reports/sales-reports.css','grid-template-columns:1.4fr 1fr 1fr 1fr','grid-template-columns:minmax(0,1fr) minmax(160px,.35fr)');
replace('src/features/reports/salesReportModel.ts',"storeName: text(store?.name || store?.commercial_name) || 'Tienda ' + text(sale.store_id).slice(0, 8)","storeName: text(store?.name).trim() || text(store?.commercial_name).trim() || 'Nombre de tienda no disponible'");
replace('src/features/reports/salesReportModel.ts',"sellerName: text(profile?.display_name || profile?.full_name) || 'Usuario ' + text(sale.seller_id).slice(0, 8)","sellerName: text(profile?.display_name).trim() || text(profile?.full_name).trim() || 'Nombre de vendedor no disponible'");
console.log('Adjusted only the existing history filter row and readable name fallbacks.');
