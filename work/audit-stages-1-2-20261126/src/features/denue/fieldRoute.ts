import {businessDateKey} from '@/domain/seller-operation/journeyPeriod';
import {outcomeLabels,type ExtraPlan} from './model';

export function fieldRouteRows(plan:ExtraPlan,day=businessDateKey()){
 return plan.businesses.map((source,index)=>{
  const lead=plan.onboardings?.[source.id],contact=plan.contacts.filter(c=>c.id===source.id).at(-1);
  const business=lead?{...source,name:lead.fields.commercial_name,address:lead.fields.address,phone:lead.fields.phone,lat:lead.fields.latitude,lon:lead.fields.longitude}:source;
  const pendingSale=lead?.status==='sale_pending'&&(!contact||contact.at<lead.updatedAt);
  const returned=Boolean(contact?.followUp&&contact.followUp<=day&&businessDateKey(contact.at)<day);
  const pending=plan.date<=day&&!lead?.pendingSync&&lead?.status!=='trial'&&contact?.outcome!=='not_found'&&(!contact||pendingSale||returned);
  const label=lead?.pendingSync?'Venta finalizada · sincronizando':lead?.status==='trial'?'En prueba · próxima visita '+lead.nextVisit
   :pendingSale?'Venta en curso':contact?.outcome==='not_found'?'Ya no existe'
   :contact?.followUp&&!pending?'Volver el '+contact.followUp
   :pending?(returned?'Seguimiento de hoy':'Pendiente')
   :contact?'Visitada · '+outcomeLabels[contact.outcome]:'Programada para '+plan.date;
  return{source,business,index,lead,contact,pending,label,hidden:contact?.outcome==='not_found'};
 });
}
export function focusedFieldStop(plan:ExtraPlan,preferredId:string|null,day=businessDateKey()){
 const rows=fieldRouteRows(plan,day);
 return rows.find(r=>r.pending&&r.business.id===preferredId)??rows.find(r=>r.pending)??null;
}
