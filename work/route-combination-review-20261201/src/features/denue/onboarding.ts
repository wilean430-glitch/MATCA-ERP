import { ProspectCreateSchema } from '@/domain/prospects/types';
import { trialDay, trialSchedule } from '@/features/prospector/prospectTrial';
import { businessMatches, FIELD_ROLES, type DenueBusiness, type DenueContext, type ExtraPlan, type Worker } from './model';

export type CustomerFields = {commercial_name:string;responsible:string;phone:string;address:string;reference:string;notes:string;visit_day:string;latitude:number;longitude:number};
export type DenueOnboarding = {
 businessId:string;storeId:string;prospectId:string;ownerId:string;operatorId:string;
 source:DenueBusiness;fields:CustomerFields;version:number;updatedAt:string;
 status:'contact'|'sale_pending'|'trial';firstSaleId:string|null;firstSaleAt:string|null;nextVisit:string|null;trialEnd:string|null;
 suggestedRouteId:string;pendingInterestDate:string|null;pendingSync?:boolean;
 corrections:{actor:string;at:string;before:CustomerFields;after:CustomerFields}[];
};
export function assertOnboardingOwner(plan:ExtraPlan,businessId:string,c:DenueContext,actor:Worker){
 if(plan.operatorId!==c.operator_id||plan.assignee!==actor.id||!c.workers.some(w=>w.id===actor.id&&w.roles.some(r=>FIELD_ROLES.includes(r)))||!plan.businesses.some(b=>b.id===businessId))throw Error('Solo el responsable asignado puede preparar la primera venta.');
 const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Mexico_City'}).format(new Date());
 if(plan.date>today)throw Error('Este recorrido está programado para una fecha posterior.');
}
export function prefillCustomer(b:DenueBusiness,day:string):CustomerFields{return{commercial_name:b.name,responsible:'',phone:b.phone,address:b.address,reference:'',notes:'',visit_day:trialDay(day),latitude:b.lat,longitude:b.lon};}
export function validateCustomerFields(raw:CustomerFields,b:DenueBusiness,c:DenueContext,actor:Worker,plan:ExtraPlan,reviewedIds:string[]){
 assertOnboardingOwner(plan,b.id,c,actor);
 const parsed=ProspectCreateSchema.parse({...raw,prospectist_user_id:actor.id});
 for(const field of ['commercial_name','responsible','phone','address','reference','notes'] as const)if(String(raw[field]??'').length>(field==='notes'?1000:field==='address'?600:200))throw Error('Hay datos demasiado largos en la ficha.');
 if(typeof raw.latitude!=='number'||typeof raw.longitude!=='number'||!Number.isFinite(raw.latitude)||!Number.isFinite(raw.longitude)||Math.abs(raw.latitude)>90||Math.abs(raw.longitude)>180)throw Error('Confirma una ubicación GPS válida.');
 const digits=String(parsed.phone??'').replace(/\D/g,'');if(digits&&!/^\d{10}$|^52\d{10}$/.test(digits))throw Error('Revisa el teléfono: debe tener 10 dígitos, con prefijo 52 opcional.');
 const route=c.routes.find(r=>r.sellerId===actor.id&&trialDay(r.day)===parsed.visit_day);
 if(!route)throw Error('No tienes una ruta asignada para ese día. Pide a administración que confirme el día de visita.');
 const corrected={...b,name:parsed.commercial_name,phone:parsed.phone??'',address:parsed.address??'',lat:raw.latitude,lon:raw.longitude};
 const matches=businessMatches(corrected,c);
 if(matches.some(m=>m.kind!=='possible'))throw Error('Los datos corregidos coinciden con un cliente o prospecto existente. Abre su ficha; no crearemos otra tienda.');
 if(matches.some(m=>m.kind==='possible'&&!reviewedIds.includes(m.id)))throw Object.assign(new Error('Revisa las coincidencias de los datos corregidos antes de continuar.'),{matches});
 return{fields:{commercial_name:parsed.commercial_name,responsible:parsed.responsible??'',phone:parsed.phone??'',address:parsed.address??'',reference:parsed.reference??'',notes:parsed.notes??'',visit_day:parsed.visit_day!,latitude:raw.latitude,longitude:raw.longitude},routeId:route.id};
}
type Row=Record<string,unknown>;
export type SaleEvidence={sale:Row;visit:Row;payments:Row[];items:Row[]};
export function confirmedFirstSale(lead:DenueOnboarding,e:SaleEvidence,actor:Worker){
 const {sale,visit}=e,visitId=String(visit.local_id??visit.id??''),aliases=new Set([sale.id,sale.local_id,sale.remote_id].filter(Boolean).map(String));
 const live=(r:Row)=>!r.deleted_at&&!r.superseded_by&&!['cancelada','cancelado','anulada'].includes(String(r.status));
 if(lead.ownerId!==actor.id||!live(sale)||!live(visit)||sale.seller_id!==actor.id||sale.store_id!==lead.storeId||sale.seller_operator_id!==lead.operatorId||sale.visit_id!==visitId||visit.store_id!==lead.storeId||visit.seller_id!==actor.id||visit.operator_id!==lead.operatorId)throw Error('La venta no corresponde a esta ficha, responsable u operador.');
 const total=Math.round(Number(sale.total)*100),paid=e.payments.filter(p=>live(p)&&p.visit_id===visitId&&p.seller_id===actor.id&&p.store_id===lead.storeId&&(!p.sale_id||aliases.has(String(p.sale_id)))&&(!p.operator_id||p.operator_id===lead.operatorId)&&['registrado','capturado'].includes(String(p.status))).reduce((n,p)=>n+Math.round(Number(p.amount)*100),0);
 const sold=e.items.filter(i=>live(i)&&aliases.has(String(i.sale_id))&&Number(i.quantity)>0);
 if(!Number.isSafeInteger(total)||total<=0||paid!==total||!sold.length||sold.some(i=>!Number.isFinite(Number(i.quantity))||!Number.isFinite(Number(i.subtotal)))||Math.round(sold.reduce((n,i)=>n+Number(i.subtotal),0)*100)!==total||sale.status!=='cobrada'||visit.status!=='cerrada'||visit.domain_state!=='FINALIZADA'||visit.final_outcome!=='VENTA_REALIZADA'||!visit.departure_at||!sale.inventory_applied_at||!sale.seller_flow_receipt_printed_at)throw Error('La prueba empieza al cerrar la primera venta con productos, cobro, recibo y salida de inventario confirmados.');
 const firstSaleAt=String(sale.sold_at??visit.departure_at);if(!Number.isFinite(Date.parse(firstSaleAt)))throw Error('La fecha de la venta no es válida.');
 const schedule=trialSchedule({first_sale_at:firstSaleAt,visit_day:lead.fields.visit_day});
 if(!schedule.firstDue||!schedule.end)throw Error('Confirma el día de visita antes de iniciar la prueba.');
 if(lead.firstSaleId){if(!aliases.has(lead.firstSaleId))throw Error('La primera venta ya está vinculada. No se reemplaza ni se duplica.');return lead;}
 return{...lead,status:'trial' as const,version:lead.version+1,firstSaleId:String(sale.id??sale.local_id),firstSaleAt,nextVisit:schedule.firstDue,trialEnd:schedule.end,pendingInterestDate:null,updatedAt:new Date().toISOString()};
}
