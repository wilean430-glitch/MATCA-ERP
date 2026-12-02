import { getDistanceMeters } from '@/lib/gps/distance';
import type { RouteMapStop } from './routeMapModel';

export type DailyRouteOrder = {
  route_id: string; work_date: string; operator_id: string; seller_id: string;
  stop_ids: string[]; enabled: boolean; revision: number; expected_revision: number;
  created_by: string; updated_by: string; updated_at: string;
};

export function proposeNearbyOrder(stops: RouteMapStop[], origin: [number, number]) {
  if (!origin.every(Number.isFinite) || Math.abs(origin[0])>90 || Math.abs(origin[1])>180) throw new Error('La ubicacion GPS no es valida.');
  const remaining=stops.filter(stop=>stop.position && stop.dueToday!==false);
  const ordered: RouteMapStop[]=[];
  let current=origin;
  // Reuse the same geographic distance as fixed-route suggestions. This is a
  // nearest-next-stop proposal, not a claim about fastest street routing.
  while(remaining.length) {
    let nearest=0, distance=Infinity;
    remaining.forEach((stop,index)=>{
      const candidate=getDistanceMeters({latitude:current[0],longitude:current[1]}, {latitude:stop.position![0],longitude:stop.position![1]});
      if(candidate<distance){nearest=index;distance=candidate;}
    });
    const [next]=remaining.splice(nearest,1); ordered.push(next); current=next.position!;
  }
  return [...ordered,...stops.filter(stop=>!stop.position && stop.dueToday!==false),...stops.filter(stop=>stop.dueToday===false)]
    .map((stop,index)=>({...stop,number:index+1}));
}

export function applyDailyOrder<T extends {id?: unknown; sequence?: number|null}>(stops:T[], order:DailyRouteOrder|null, date:string) {
  if(!order?.enabled || order.work_date!==date || !Array.isArray(order.stop_ids)) return stops;
  const rank=new Map(order.stop_ids.map((id,index)=>[id,index]));
  if(rank.size!==order.stop_ids.length || stops.some(stop=>!rank.has(String(stop.id)))) return stops;
  return [...stops].sort((a,b)=>rank.get(String(a.id))!-rank.get(String(b.id))!)
    .map(stop=>({...stop,sequence:rank.get(String(stop.id))!+1,daily_order_date:date}));
}
