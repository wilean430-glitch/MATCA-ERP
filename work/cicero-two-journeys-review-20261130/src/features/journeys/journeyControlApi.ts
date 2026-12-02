import { supabase } from '@/lib/supabase/client';
import { offlineDb } from '@/lib/offline/db';
import { cacheRemoteRows } from '@/lib/offline/remoteCache';
import { getSyncIdentity, assertSyncIdentity } from '@/lib/offline/syncIdentity';
import type { JourneyPeriod } from '@/domain/seller-operation/journeyPeriod';

export type AdditionalRequest = { id: string; seller_id: string; operator_id: string; work_date: string; reason: string;
  status: 'pending' | 'approved' | 'rejected' | 'consumed'; route_id: string | null; review_note: string; created_at: string };
export type JourneyControl = { protocol: 1; actor_id: string; seller_id: string; today: string; manager: boolean;
  requests: AdditionalRequest[]; routes: {id:string;name:string;operator_id:string}[];
  journeys: (JourneyPeriod & {deleted_at?: string;void_reason?:string})[] };

export async function journeyCommand(command: string, body: Record<string, unknown>) {
  const identity = getSyncIdentity();
  if (!identity.userId || !navigator.onLine) throw new Error('Conecta el equipo para consultar o autorizar una jornada adicional.');
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 12000);
  try {
    const {data,error} = await supabase.rpc('journey_control_command',{p_command:command,p_body:body}).abortSignal(controller.signal);
    assertSyncIdentity(identity);
    if (error) throw new Error(error.message || 'No se pudo confirmar la operación. Actualiza antes de reintentar.');
    return data;
  } finally { clearTimeout(timer); }
}

export async function readJourneyControl(sellerId: string): Promise<JourneyControl & {cacheChanged:boolean}> {
  const identity = getSyncIdentity();
  const snapshot = await journeyCommand('snapshot',{seller_id:sellerId}) as JourneyControl;
  assertSyncIdentity(identity);
  if (snapshot?.protocol!==1 || snapshot.actor_id!==identity.userId || snapshot.seller_id!==sellerId
    || !Array.isArray(snapshot.journeys) || !Array.isArray(snapshot.requests) || !Array.isArray(snapshot.routes)
    || snapshot.journeys.some(j=>j.seller_id!==sellerId) || snapshot.requests.some(r=>r.seller_id!==sellerId)) throw new Error('La respuesta de jornadas no corresponde a este perfil.');
  let cacheChanged=false;
  if (identity.userId===sellerId) {
    const before = await offlineDb.sellerJourneys.where('seller_id').equals(sellerId).toArray();
    await cacheRemoteRows('sellerJourneys',snapshot.journeys as unknown as Record<string,unknown>[]);
    const after = await offlineDb.sellerJourneys.where('seller_id').equals(sellerId).toArray();
    const signature = (rows: Record<string,unknown>[]) => JSON.stringify(rows.map(j=>[j.id,j.status,j.route_id,j.finished_at,j.deleted_at]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))));
    cacheChanged=signature(before)!==signature(after); assertSyncIdentity(identity);
  }
  return {...snapshot,cacheChanged};
}

export async function startAuthorizedJourney(requestId:string) {
  const identity=getSyncIdentity();
  const row=await journeyCommand('start',{request_id:requestId}) as JourneyPeriod;
  if (!row?.id || row.seller_id!==identity.userId || !row.route_id) throw new Error('No se confirmó el inicio de la jornada adicional.');
  await cacheRemoteRows('sellerJourneys',[row as unknown as Record<string,unknown>]);
  assertSyncIdentity(identity); return row;
}
