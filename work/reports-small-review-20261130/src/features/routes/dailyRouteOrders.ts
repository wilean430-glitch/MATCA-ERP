import { supabase } from '@/lib/supabase/client';
import { offlineDb } from '@/lib/offline/db';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { businessDateKey } from '@/domain/seller-operation/journeyPeriod';
import { applyDailyOrder, type DailyRouteOrder } from '@/features/routes/dailyRouteOrderModel';

const fields='route_id,work_date,operator_id,seller_id,stop_ids,enabled,revision,expected_revision,created_by,updated_by,updated_at';
const key=(user:string,route:string,seller:string,date:string)=>`daily-route-order:v1:${user}:${date}:${route}:${seller}`;
function valid(row:DailyRouteOrder|null,route:string,seller:string,date:string) {
  return row && row.route_id===route && row.seller_id===seller && row.work_date===date
    && typeof row.enabled==='boolean' && Number.isInteger(row.revision) && row.revision>0
    && Array.isArray(row.stop_ids) && row.stop_ids.length<=1000 && row.stop_ids.every(id=>typeof id==='string')
    && new Set(row.stop_ids).size===row.stop_ids.length;
}

export async function readDailyRouteOrder(routeId:string,sellerId:string,date=businessDateKey(),remote=true) {
  const identity=getSyncIdentity();
  if(!identity.userId || !sellerId || !routeId) return null;
  const cacheKey=key(identity.userId,routeId,sellerId,date);
  if(remote && navigator.onLine) {
    const started=Date.now();
    try {
      const {data,error}=await supabase.from('route_daily_orders').select(fields)
        .eq('route_id',routeId).eq('seller_id',sellerId).eq('work_date',date).maybeSingle();
      assertSyncIdentity(identity);
      if(error) {
        if(['42501','PGRST301','PGRST302'].includes(String(error.code))) await offlineDb.syncMetadata.delete(cacheKey);
        throw error;
      }
      let row=data as DailyRouteOrder|null;
      if(row && !valid(row,routeId,sellerId,date)) throw new Error('El orden diario recibido no es valido.');
      await offlineDb.transaction('rw',offlineDb.syncMetadata,async()=>{
        assertSyncIdentity(identity);
        const existing=await offlineDb.syncMetadata.get(cacheKey);
        const previous=existing?.value as DailyRouteOrder|undefined;
        if((existing?.sequence??0)>started || row && previous && previous.revision>row.revision) {row=previous??null;return;}
        if(row) await offlineDb.syncMetadata.put({key:cacheKey,owner:identity.userId!,expiresAt:Date.now()+86400000,sequence:started,value:row});
        else await offlineDb.syncMetadata.delete(cacheKey);
      });
      return row;
    } catch(error) {
      assertSyncIdentity(identity);
      if((error as {code?:string})?.code && ['42501','PGRST301','PGRST302'].includes(String((error as {code:string}).code))) throw error;
      // Network/schema failure keeps only the current account's last confirmed
      // day order. A proposal is never cached as a server acknowledgement.
    }
  }
  const cached=await offlineDb.syncMetadata.get(cacheKey);
  assertSyncIdentity(identity);
  const row=cached?.value as DailyRouteOrder|undefined;
  return valid(row??null,routeId,sellerId,date)?row!:null;
}

export async function saveDailyRouteOrder(input:{routeId:string;sellerId:string;operatorId:string;date:string;ids:string[];enabled:boolean;revision:number}) {
  const identity=getSyncIdentity();
  if(!identity.userId || !navigator.onLine) throw new Error('Necesitas conexion para confirmar el orden compartido.');
  if(input.date!==businessDateKey()) throw new Error('Cambio el dia. Calcula una propuesta nueva.');
  const payload={route_id:input.routeId,seller_id:input.sellerId,operator_id:input.operatorId,work_date:input.date,
    stop_ids:input.ids,enabled:input.enabled,expected_revision:input.revision};
  const query=input.revision===0 ? supabase.from('route_daily_orders').insert(payload)
    : supabase.from('route_daily_orders').update(payload).eq('route_id',input.routeId).eq('work_date',input.date);
  const {data,error}=await query.select(fields).single();
  assertSyncIdentity(identity);
  if(error && ['42501','PGRST301','PGRST302'].includes(String(error.code))) throw new Error(error.message);
  const matches=(row:DailyRouteOrder|null)=>valid(row,input.routeId,input.sellerId,input.date)
    && row!.operator_id===input.operatorId && row!.enabled===input.enabled
    && JSON.stringify(row!.stop_ids)===JSON.stringify(input.ids)
    && (row!.revision===input.revision+1 || input.revision>0 && row!.revision===input.revision);
  const acknowledged=data as DailyRouteOrder|null;
  if(!error && matches(acknowledged)) {
    await offlineDb.syncMetadata.put({key:key(identity.userId,input.routeId,input.sellerId,input.date),owner:identity.userId,
      expiresAt:Date.now()+86400000,sequence:Date.now(),value:acknowledged!});
    assertSyncIdentity(identity);
    return acknowledged!;
  }
  // Check for a committed response lost in transit; never automatically POST twice.
  const actual=await readDailyRouteOrder(input.routeId,input.sellerId,input.date,true);
  assertSyncIdentity(identity);
  if(matches(actual)) return actual!;
  throw new Error(error?.message ?? 'El servidor no confirmo el orden. Actualiza antes de reintentar.');
}

export async function effectiveDailyRouteStops<T extends {id?:unknown;sequence?:number|null}>(routeId:string,stops:T[],date=businessDateKey(),remote=true,sellerId=getSyncIdentity().userId) {
  if(!sellerId) return stops;
  try {
    const identity=getSyncIdentity();
    if(date===businessDateKey()) {
      const active=(await offlineDb.sellerJourneys.where('seller_id').equals(sellerId).toArray())
        .filter(row=>row.status==='active' && row.route_id===routeId && !row.deleted_at && !row.sync_unavailable_at)
        .sort((a,b)=>Date.parse(String(b.started_at))-Date.parse(String(a.started_at)))[0];
      if(active?.started_at) date=businessDateKey(String(active.started_at));
    }
    assertSyncIdentity(identity);
    return applyDailyOrder(stops,await readDailyRouteOrder(routeId,sellerId,date,remote),date);
  }
  catch(error) {if((error as {code?:string})?.code==='SYNC_SESSION_CHANGED') throw error;return stops;}
}

export async function effectiveDailyRouteGroups<T extends {id?:unknown;sequence?:number|null;route_id:string}>(stops:T[],sellerId:string,remote:boolean) {
  const groups=await Promise.all([...new Set(stops.map(stop=>stop.route_id))].map(routeId=>
    effectiveDailyRouteStops(routeId,stops.filter(stop=>stop.route_id===routeId),businessDateKey(),remote,sellerId)));
  return groups.flat();
}
