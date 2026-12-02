export async function installRoadApi(page, positions, order) {
 await page.route('**/api/road-route',async r=>{
  const input=r.request().postDataJSON();
  const failure=await page.evaluate(()=>{window.qaRoadCalls=(window.qaRoadCalls??0)+1;return window.qaRoadError;});
  if(failure)return r.fulfill({status:503,json:{error:'Servicio de calles no disponible'}});
  const ids=order.filter(id=>input.storeIds.includes(id)), segments=[];
  let previous=null,point=input.origin;
  for(const id of ids){const target=positions[id];if(!target){previous=id;point=null;continue;}
   if(point)segments.push({fromStoreId:previous,toStoreId:id,kind:id.startsWith('Prospecto')?'prospect':'route',meters:1300,seconds:240,
    positions:[point,[target[0],point[1]],target]});
   previous=id;point=target;
  }
  await r.fulfill({json:{...input,protocol:1,provider:'openrouteservice',computedAt:new Date().toISOString(),storeIds:ids,positions,
   missingStoreIds:ids.filter(id=>!positions[id]),skippedStoreIds:[],segments,meters:segments.length*1300,seconds:segments.length*240}});
 });
}
