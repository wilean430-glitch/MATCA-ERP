export type RecoveredJourney = {
 contract:'journey-historical-recovery-v1';journeyId:string;sellerId:string;operatorId:string;
 routeName:string;sellerName:string;startedAt:string;originalFinishedAt:string|null;lastActivityAt:string|null;
 administrativeFinish:boolean;administrativeFinishedAt:string|null;recordedAt:string;recordedBy:string;
 batchId:string;attestation:string;executionIds:string[];totalSold:number;totalCollected:number;piecesSold:number;
 completedVisits:number;inventoryFinal:null;physicalDeliveredAt:null;archivedEmptyVisitId:string|null;retainedVisitId:string|null;
};
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const date=(v:unknown)=>typeof v==='string'&&Number.isFinite(Date.parse(v));
export function parseRecoveredJourneys(value:unknown,operatorId?:string,requestedId?:string):RecoveredJourney[]{
 if(!Array.isArray(value))throw Error('No pudimos comprobar las jornadas recuperadas.');
 const seen=new Set<string>();
 return value.map(raw=>{
  const r=raw as RecoveredJourney;
  if(!r||r.contract!=='journey-historical-recovery-v1'||!uuid.test(r.journeyId)||!uuid.test(r.sellerId)||!uuid.test(r.operatorId)
   ||!uuid.test(r.recordedBy)||seen.has(r.journeyId)||(operatorId&&operatorId!==r.operatorId)
   ||!Array.isArray(r.executionIds)||r.executionIds.some(id=>!uuid.test(id))
   ||(requestedId&&r.journeyId!==requestedId&&!r.executionIds.includes(requestedId))
   ||!date(r.startedAt)||!date(r.recordedAt)||!(r.originalFinishedAt===null||date(r.originalFinishedAt))
   ||!(r.lastActivityAt===null||date(r.lastActivityAt))||typeof r.administrativeFinish!=='boolean'
   ||(r.administrativeFinish?!date(r.administrativeFinishedAt):r.administrativeFinishedAt!==null)
   ||!r.administrativeFinish&&!date(r.originalFinishedAt)
   ||typeof r.attestation!=='string'||r.attestation.trim().length<40||typeof r.batchId!=='string'
   ||typeof r.routeName!=='string'||!r.routeName.trim()||typeof r.sellerName!=='string'||!r.sellerName.trim()
   ||[r.totalSold,r.totalCollected].some(n=>!Number.isFinite(n)||n<0)
   ||[r.piecesSold,r.completedVisits].some(n=>!Number.isSafeInteger(n)||n<0)
   ||r.inventoryFinal!==null||r.physicalDeliveredAt!==null
   ||(r.archivedEmptyVisitId===null)!==(r.retainedVisitId===null)
   ||r.archivedEmptyVisitId!==null&&(!uuid.test(r.archivedEmptyVisitId)||!uuid.test(r.retainedVisitId??'')))
   throw Error('La recuperación recibida no corresponde a esta jornada u operador.');
  seen.add(r.journeyId);return r;
 });
}
export function recoveryMatches(row:RecoveredJourney,id:string){return row.journeyId===id||row.executionIds.includes(id);}
