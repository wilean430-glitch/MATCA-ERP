const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),baseline=path.join(root,'work/audit-stages-6-7-20261128');
const reviewed=path.join(root,'work/cargas-recepcion-review-20261130');
const target=path.join(root,'work/cargas-only-release-20261130');
if(fs.existsSync(target))throw Error('Release directory already exists; inspect before changing it.');
fs.mkdirSync(target,{recursive:true});
for(const dir of ['src','api','server','public','scripts','supabase'])fs.cpSync(path.join(baseline,dir),path.join(target,dir),{recursive:true});
for(const file of ['package.json','package-lock.json','tsconfig.app.json','tsconfig.json','tsconfig.node.json','tsconfig.server.json','vite.config.ts','vercel.json','.vercelignore','index.html','eslint.config.js'])fs.copyFileSync(path.join(baseline,file),path.join(target,file));
const allowed=[
 'src/features/loads/DeliveryPlanningPage.tsx','src/features/loads/WorkerDeliveries.tsx','src/features/loads/DeliveryCard.tsx',
 'src/features/loads/deliveryApi.ts','src/features/loads/deliveryCache.ts','src/features/loads/deliveries.css',
 'src/pages/InventoryPage.tsx','src/pages/RouteLoadPlanningPage.tsx','src/pages/RouteExecutionPage.tsx','src/pages/OperationPage.tsx',
 'src/lib/offline/localRouteLoadRepository.ts','src/app/router.tsx','src/config/navigation.ts',
 'src/features/seller/operation/sellerOperationState.ts',
 'supabase/patches/load_delivery_review.sql',
 'scripts/test-delivery-review.cjs','scripts/test-delivery-review-cases.cjs','scripts/test-delivery-local-guard.cjs'
];
for(const file of allowed){const dest=path.join(target,file);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(path.join(reviewed,file),dest);}
const edit=(file,fn)=>{const dest=path.join(target,file);fs.writeFileSync(dest,fn(fs.readFileSync(dest,'utf8')));};
edit('src/features/loads/DeliveryPlanningPage.tsx',s=>s.replace('La carga inicial y las recargas se reúnen en Liquidaciones. No cambian su ruta asignada.','Las entregas se suman a su vehículo al confirmar. Puedes preparar una recarga durante la jornada.').replace(':${row.vehicle_settlement_id??\'\'}',''));
edit('src/features/loads/deliveryApi.ts',s=>s.replace('  vehicle_settlement_id?: string | null;\n',''));
edit('src/features/loads/DeliveryCard.tsx',s=>s.split(/\r?\n/).filter(line=>!line.includes('Esta entrega ya está incluida en una liquidación')).join('\n').replace("{d.vehicle_settlement_id ? ' Entrega ya liquidada.' : ' Las piezas ya están en el vehículo.'}",' Las piezas ya están en el vehículo.'));
const release='2026.11.30-loads.confirmation.1';
edit('src/lib/pwa/registerPwa.ts',s=>s.replaceAll('2026.11.28-audit.warehouse.1',release));
edit('public/sw.js',s=>s.replaceAll('matca-erp-v2026-11-28-audit-warehouse-1','matca-erp-v2026-11-30-loads-confirmation-1'));
const excluded=['src/domain/routes/liquidationLedger.ts','src/domain/routes/routeClosure.ts',
 'src/lib/offline/localLiquidationLedger.ts','src/lib/offline/localLiquidationInventory.ts',
 'src/pages/routeReceptionData.ts','src/pages/RouteReceptionDetailPage.tsx'];
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
for(const file of excluded)if(hash(path.join(target,file))!==hash(path.join(baseline,file)))throw Error('Liquidation changed: '+file);
if(fs.existsSync(path.join(target,'src/features/loads/VehicleDeliverySummary.tsx'))||fs.existsSync(path.join(target,'supabase/patches/vehicle_delivery_liquidation.sql')))throw Error('Unapproved liquidation code included');
fs.writeFileSync(path.join(target,'audit-baseline.json'),JSON.stringify({release:'2026.11.28-audit.warehouse.1',source:baseline,scope:['loads-only'],productionChanges:false},null,2));
fs.writeFileSync(path.join(target,'cargas-only-scope.json'),JSON.stringify({release,baseline,reviewed,target,copied:allowed,unchangedLiquidationFiles:excluded,liquidationChangesIncluded:false},null,2));
console.log(JSON.stringify({release,target,liquidationChangesIncluded:false}));
