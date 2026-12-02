import { rebuildReceivedInventory } from '@/domain/seller-operation/rebuildInventory';
import { isInJourneyPeriod, type JourneyPeriod } from '@/domain/seller-operation/journeyPeriod';
type Row = Record<string, unknown>;
const time = (value: unknown) => Date.parse(String(value ?? ''));
const live = (row: Row) => !row.deleted_at && !row.sync_unavailable_at;
export type LiquidationDelivery = { id: string; receivedAt: string; kind: 'initial' | 'reload'; pieces: number; items: Array<{productId: string; quantity: number}> };
export function liquidationJourneyPeriod(closure:Row,execution:Row|null,journey:JourneyPeriod|null):JourneyPeriod|null {
  const started=closure.started_at??journey?.started_at??execution?.started_at;
  const finished=closure.closed_at??journey?.finished_at??execution?.completed_at;
  if(!started)return null;
  if(!Number.isFinite(time(started))||finished&&!Number.isFinite(time(finished))||finished&&time(started)>time(finished))throw new Error('El periodo de esta liquidación no es válido. Revisa el cierre de origen.');
  return {seller_id:String(closure.seller_id??''),started_at:String(started),finished_at:finished?String(finished):null,status:'completed'};
}
export function liquidationPeriodVisits(rows:Row[],closure:Row,period:JourneyPeriod|null,operator:string) {
  return rows.filter(r=>live(r)&&r.seller_id===closure.seller_id
    &&(!operator||r.operator_id===operator||!r.operator_id&&r.route_id===closure.route_id)
    &&(!period||isInJourneyPeriod(String(r.arrival_at??r.created_at??''),period)));
}
function quantity(value: unknown) {
  if (!['number','string'].includes(typeof value) || String(value).trim()==='' || !Number.isSafeInteger(Number(value))) {
    throw new Error('El historial de inventario contiene una cantidad no válida.');
  }
  return Number(value);
}
// A vehicle balance adjustment is not another warehouse receipt. Reconstruct
// the historical stock independently, using only evidence preceding this close.
export function adjustedLiquidationLedger(closure: Row, visitIds: Set<string>, tables: Record<string, Row[]>) {
  const seller=String(closure.seller_id??''),operator=String(closure.operator_id??''),end=time(closure.closed_at);
  if(!seller||!operator||!Number.isFinite(end))return null;
  const products=new Set((tables.products??[]).filter(p=>p.owner_operator_id===operator).map(p=>String(p.id)));
  const movements=(tables.movements??[]).filter(m=>m.seller_id===seller&&products.has(String(m.product_id))&&time(m.created_at)<=end);
  const vehicleContract=(tables.seller_loads??[]).some(l=>live(l)&&l.seller_id===seller&&l.operator_id===operator
    &&time(l.received_at)<=end&&(l.delivery_review as Row|undefined)?.contract==='vehicle-delivery-v1');
  if(!vehicleContract&&!movements.some(m=>m.reason==='AJUSTE_SALDO_VENDEDOR'))return null;
  const safeMovements:Row[]=movements.map(m=>({...m,quantity:quantity(m.quantity)}));
  const items=(tables.seller_load_items??[]).filter(live);
  const loads=(tables.seller_loads??[]).filter(l=>live(l)&&l.seller_id===seller&&l.operator_id===operator&&time(l.received_at)<=end).map(l=>({
    ...l,id:String(l.id),seller_id:String(l.seller_id),received_at:String(l.received_at),
    seller_load_items:items.filter(i=>i.seller_load_id===l.id&&products.has(String(i.product_id))).map(i=>({product_id:String(i.product_id),received_quantity:quantity(i.received_quantity)})),
  }));
  const closures=new Set((tables.route_closures??[]).filter(c=>live(c)&&c.seller_id===seller&&c.operator_id===operator).map(c=>String(c.id)));
  const returns=(tables.route_receptions??[]).filter(r=>live(r)&&closures.has(String(r.route_closure_id))
    &&Number.isFinite(time(r.inventory_returned_at))&&time(r.inventory_returned_at)<=end&&time(r.inventory_closed_through_at)<=end).map(r=>({
      seller_id:seller,closed_through_at:String(r.inventory_closed_through_at),product_ids:(tables.route_reception_items??[]).filter(i=>live(i)&&i.route_reception_id===r.id&&products.has(String(i.product_id))).map(i=>String(i.product_id)),
    }));
  const summarize=(rows:ReturnType<typeof rebuildReceivedInventory>)=>rows.map(r=>({productId:r.product_id,quantity:r.quantity}));
  const expected=summarize(rebuildReceivedInventory(safeMovements,loads,returns));
  const available=summarize(rebuildReceivedInventory(safeMovements.filter(m=>!visitIds.has(String(m.visit_id??''))),loads,returns));
  if([...expected,...available].some(r=>!Number.isSafeInteger(r.quantity)||r.quantity<0))throw new Error('El historial de inventario no cuadra. Revisa cargas, ajustes y movimientos antes de liquidar.');
  const previousReturns=(tables.route_receptions??[]).filter(r=>live(r)&&r.route_closure_id!==closure.id&&closures.has(String(r.route_closure_id))
    &&Number.isFinite(time(r.inventory_returned_at))&&time(r.inventory_returned_at)<=end&&time(r.inventory_closed_through_at)<end);
  const cutoff=Math.max(-Infinity,...previousReturns.map(r=>time(r.inventory_closed_through_at)));
  const deliveries:LiquidationDelivery[]=loads.filter(l=>time(l.received_at)>cutoff).sort((a,b)=>time(a.received_at)-time(b.received_at)||String(a.id).localeCompare(String(b.id)))
    .map((l,index)=>({id:String(l.id),receivedAt:String(l.received_at),kind:index===0?'initial':'reload',
      pieces:l.seller_load_items.reduce((sum,i)=>sum+Number(i.received_quantity),0),
      items:l.seller_load_items.map(i=>({productId:i.product_id,quantity:i.received_quantity}))}));
  return {basis:vehicleContract?'vehicle-deliveries-v1' as const:'audited-seller-ledger-v1' as const,available,expected,deliveries};
}
