import { supabase } from '@/lib/supabase/client';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';

export type ReviewEvidence = {visit: Record<string, unknown>; sales: Record<string, unknown>[]; sale_items: Record<string, unknown>[];
  payments: Record<string, unknown>[]; movements: Record<string, unknown>[]; changes: Record<string, unknown>[]; change_items: Record<string, unknown>[]};
export type VisitReviewRow = {visit: Record<string, unknown> & {id: string; seller_id: string; operator_id: string; store_id: string};
  store_name: string; review_token: string; evidence: ReviewEvidence};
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

async function command(action: string, body: Record<string, unknown>) {
  const identity=getSyncIdentity();
  if (!identity.userId || !navigator.onLine) throw new Error('Conecta el equipo para revisar o confirmar un cierre antiguo.');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
  try {
    const {data,error}=await supabase.rpc('visit_review_command',{p_command:action,p_body:body}).abortSignal(controller.signal);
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
    || data.rows.some((r: VisitReviewRow)=>!r?.visit?.id || !r.visit.operator_id || typeof r.review_token!=='string' || !validEvidence(r.evidence)
      || sellerId && r.visit.seller_id!==sellerId || visitId && r.visit.id!==visitId)
    || data.history.some((r: VisitClosure)=>!r?.id || !r.visit_id || typeof r.reason!=='string' || !Number.isFinite(Date.parse(r.closed_at))
      || sellerId && r.seller_id!==sellerId)) throw new Error('El resumen no corresponde a las visitas solicitadas.');
  return data;
}

export async function closeOldVisit(row: VisitReviewRow,reason: string,confirmed: boolean): Promise<VisitClosure> {
  if (!confirmed || reason.trim().length<10 || reason.trim().length>500) throw new Error('Confirma la sincronización del equipo de origen y escribe un motivo de 10 a 500 caracteres.');
  const data=await command('close',{visit_id:row.visit.id,review_token:row.review_token,reason:reason.trim(),origin_device_confirmed:confirmed});
  const closure=data.closure as VisitClosure;
  if (!closure?.id || closure.visit_id!==row.visit.id || closure.operator_id!==row.visit.operator_id || closure.seller_id!==row.visit.seller_id
    || closure.store_id!==row.visit.store_id || !Number.isFinite(Date.parse(closure.closed_at)) || closure.reason!==reason.trim()
    || closure.closed_by!==getSyncIdentity().userId || !validEvidence(closure.evidence)
    || closure.after_visit?.id!==row.visit.id || closure.after_visit.administrative_closed_by!==closure.closed_by
    || closure.after_visit.administrative_closed_at!==closure.closed_at || closure.after_visit.administrative_close_reason!==closure.reason) throw new Error('No se pudo verificar el cierre. Actualiza el historial antes de reintentar.');
  return closure;
}

export function visitReviewTotals(e: ReviewEvidence) {
  const live=(rows: Record<string,unknown>[])=>rows.filter(r=>!r.deleted_at && !r.superseded_by
    && !['cancelada','cancelado','anulada','anulado'].includes(String(r.status).toLowerCase()));
  const sales=live(e.sales),payments=live(e.payments);
  return {sales:sales.length,total:sales.reduce((n,r)=>n+Number(r.total??0),0),payments:payments.reduce((n,r)=>n+Number(r.amount??0),0),
    changes:live(e.changes).length,movements:e.movements.length};
}
