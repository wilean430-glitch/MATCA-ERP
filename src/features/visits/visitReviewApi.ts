import { cacheRemoteRows } from '@/lib/offline/remoteCache';
import { supabase } from '@/lib/supabase/client';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';

export type HistoricalReview = {code:string;missing_payment?:number;recorded_payment?:number;recorded_items_total?:number;missing_sale_items_amount?:number;missing_sale_movements?:boolean;message?:string};
export type ReviewEvidence = {visit: Record<string, unknown>; sales: Record<string, unknown>[]; sale_items: Record<string, unknown>[];
  payments: Record<string, unknown>[]; movements: Record<string, unknown>[]; changes: Record<string, unknown>[]; change_items: Record<string, unknown>[];stock_review?: {code:string;message?:string};historical_review?:HistoricalReview};
export type VisitReviewRow = {visit: Record<string, unknown> & {id: string; seller_id: string; operator_id: string|null; store_id: string};
  store_name: string; review_token: string; evidence: ReviewEvidence; stock_review?: {code: string;message?: string};historical_review?:HistoricalReview};
export type VisitClosure = {id: string; visit_id: string; seller_id: string; operator_id: string; store_id: string; closed_by: string;
  closed_at: string; reason: string; before_visit: Record<string, unknown>; after_visit: Record<string, unknown>; evidence: ReviewEvidence;
  closed_by_name?: string; store_name?: string};
export type VisitReviewSnapshot = {protocol: 1; actor_id: string; rows: VisitReviewRow[]; history: VisitClosure[]};

function validEvidence(e: ReviewEvidence | undefined) {
  return Boolean(e?.visit && ['sales','sale_items','payments','movements','changes','change_items'].every(key=>
    Array.isArray(e[key as keyof ReviewEvidence]) && (e[key as keyof ReviewEvidence] as Record<string,unknown>[])
      .every(row=>row && typeof row==='object' && !Array.isArray(row)))
    && e.sales.every(row=>Number.isFinite(Number(row.total??0))) && e.payments.every(row=>Number.isFinite(Number(row.amount??0))));
}

async function command(action: string, body: Record<string, unknown>, rpc = 'visit_review_command') {
  const identity=getSyncIdentity();
  if (!identity.userId || !navigator.onLine) throw new Error('Conecta el equipo para revisar o confirmar un cierre antiguo.');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
  try {
    const {data,error}=await supabase.rpc(rpc,{p_command:action,p_body:body}).abortSignal(controller.signal);
    assertSyncIdentity(identity);
    if (error) {
      if (['PGRST202','42883'].includes(String(error.code))) throw new Error('La revisión de visitas requiere el parche de base de datos. Todavía no está habilitado en este servidor.');
      throw new Error(error.message || 'No se confirmó la revisión. Actualiza antes de reintentar.');
    }
    if (data?.protocol!==1 || data.actor_id!==identity.userId) throw new Error('La respuesta de revisión no corresponde a esta cuenta. Actualiza la sesión.');
    return data;
  } catch (error) {
    if (controller.signal.aborted) throw new Error('No llegó la confirmación a tiempo. Actualiza el historial antes de reintentar; no se supondrá que el cierre falló.');
    throw error;
  } finally {clearTimeout(timer);}
}

export async function readVisitReviews(sellerId?: string,visitId?: string): Promise<VisitReviewSnapshot> {
  const data=await command('snapshot',{...(sellerId?{seller_id:sellerId}:{}),...(visitId?{visit_id:visitId}:{})});
  if (!Array.isArray(data.rows) || !Array.isArray(data.history)
    || data.rows.some((r: VisitReviewRow)=>!r?.visit?.id || (r.visit.operator_id!==null && (typeof r.visit.operator_id!=='string'||!r.visit.operator_id)) || typeof r.review_token!=='string' || !validEvidence(r.evidence)
      || sellerId && r.visit.seller_id!==sellerId || visitId && r.visit.id!==visitId)
    || data.history.some((r: VisitClosure)=>!r?.id || !r.visit_id || !validEvidence(r.evidence) || typeof r.reason!=='string' || !Number.isFinite(Date.parse(r.closed_at))
      || sellerId && r.seller_id!==sellerId)) throw new Error('El resumen no corresponde a las visitas solicitadas.');
  for(const a of data.history as VisitClosure[]){if(a.seller_id!==getSyncIdentity().userId)continue;
    if(a.after_visit?.id!==a.visit_id||a.after_visit.seller_id!==a.seller_id||a.after_visit.operator_id!==a.operator_id||a.after_visit.store_id!==a.store_id
      ||a.after_visit.administrative_closed_at!==a.closed_at||a.after_visit.administrative_closed_by!==a.closed_by||a.after_visit.administrative_close_reason!==a.reason)throw new Error('El historial de cierre no corresponde a la visita.');
    await cacheRemoteRows('visits',[a.after_visit]);
  }
  return data;
}

export async function closeOldVisit(row: VisitReviewRow,reason: string,confirmed: boolean,stockGapConfirmed = false,historicalGapConfirmed = false): Promise<VisitClosure> {
  if (!row.visit.operator_id) throw new Error('Este registro antiguo no tiene operador identificado. Solo puede consultarse; no se asignó uno ni se intentó cerrarlo.');
  if (!confirmed || reason.trim().length<10 || reason.trim().length>500) throw new Error('Confirma la sincronización del equipo de origen y escribe un motivo de 10 a 500 caracteres.');
  const data=await command('close',{visit_id:row.visit.id,review_token:row.review_token,reason:reason.trim(),origin_device_confirmed:confirmed,stock_gap_confirmed:stockGapConfirmed,historical_gap_confirmed:historicalGapConfirmed});
  const closure=data.closure as VisitClosure;
  if (!closure?.id || closure.visit_id!==row.visit.id || closure.operator_id!==row.visit.operator_id || closure.seller_id!==row.visit.seller_id
    || closure.store_id!==row.visit.store_id || !Number.isFinite(Date.parse(closure.closed_at)) || closure.reason!==reason.trim()
    || closure.closed_by!==getSyncIdentity().userId || !validEvidence(closure.evidence)
    || closure.after_visit?.seller_id!==row.visit.seller_id || closure.after_visit.operator_id!==row.visit.operator_id || closure.after_visit.store_id!==row.visit.store_id
    || closure.after_visit?.id!==row.visit.id || closure.after_visit.administrative_closed_by!==closure.closed_by
    || closure.after_visit.administrative_closed_at!==closure.closed_at || closure.after_visit.administrative_close_reason!==closure.reason) throw new Error('No se pudo verificar el cierre. Actualiza el historial antes de reintentar.');
  if (closure.seller_id===getSyncIdentity().userId) await cacheRemoteRows('visits',[closure.after_visit]);
  return closure;
}

export function visitReviewTotals(e: ReviewEvidence) {
  const live=(rows: Record<string,unknown>[])=>rows.filter(r=>!r.deleted_at && !r.superseded_by
    && !['cancelada','cancelado','anulada','anulado'].includes(String(r.status).toLowerCase()));
  const sales=live(e.sales),payments=live(e.payments);
  return {sales:sales.length,total:sales.reduce((n,r)=>n+Number(r.total??0),0),payments:payments.reduce((n,r)=>n+Number(r.amount??0),0),
    changes:live(e.changes).length,movements:e.movements.length};
}

export type HistoricalJourneyRow = {journey: Record<string,unknown> & {id:string;seller_id:string;operator_id:string;started_at:string};review_token:string;evidence:Record<string,unknown>};
export async function readHistoricalJourneys(sellerId?:string):Promise<HistoricalJourneyRow[]> {
 const data=await command('snapshot',sellerId?{seller_id:sellerId}:{},'historical_journey_review');
 if (!Array.isArray(data.rows)||data.rows.some((r:HistoricalJourneyRow)=>!r?.journey?.id||typeof r.review_token!=='string'||!r.evidence||sellerId&&r.journey.seller_id!==sellerId)) throw new Error('La revisión de jornada no corresponde a esta cuenta.');
 if(!Array.isArray(data.history))throw new Error('No se pudo verificar el historial de jornadas.');
 for(const a of data.history){if(a.seller_id!==getSyncIdentity().userId)continue;
  if(a.after_journey?.id!==a.journey_id||a.after_journey.seller_id!==a.seller_id||a.after_journey.operator_id!==a.operator_id||a.after_journey.status!=='completed'||a.after_journey.finished_at!==a.recorded_at||!a.pending_reconciliation_confirmed)throw new Error('El historial no corresponde a la jornada.');
  await cacheRemoteRows('sellerJourneys',[a.after_journey]);
 }
 return data.rows;
}
export async function endHistoricalJourney(row:HistoricalJourneyRow,reason:string,confirmed:boolean) {
 if(!confirmed||reason.trim().length<10||reason.trim().length>500)throw new Error('Confirma la conciliación pendiente y escribe el motivo.');
 const data=await command('close',{journey_id:row.journey.id,review_token:row.review_token,reason:reason.trim(),origin_device_confirmed:true,pending_reconciliation_confirmed:true},'historical_journey_review');
 const a=data.ending;
 if(!a||a.journey_id!==row.journey.id||a.seller_id!==row.journey.seller_id||a.operator_id!==row.journey.operator_id||a.recorded_by!==getSyncIdentity().userId||a.reason!==reason.trim()||a.review_token!==row.review_token
  ||!Number.isFinite(Date.parse(a.recorded_at))||a.after_journey?.seller_id!==row.journey.seller_id||a.after_journey.operator_id!==row.journey.operator_id||a.after_journey?.id!==row.journey.id||a.after_journey.status!=='completed'||a.after_journey.finished_at!==a.recorded_at||!a.pending_reconciliation_confirmed)
  throw new Error('No se verificó el cierre de jornada. Actualiza antes de reintentar.');
 if(a.seller_id===getSyncIdentity().userId)await cacheRemoteRows('sellerJourneys',[a.after_journey]);
 return a;
}
