import{useEffect,useRef,useState}from'react';
import{Link,useParams,useSearchParams}from'react-router-dom';
import{useAuth}from'@/app/providers/AuthProvider';
import{VisitPage}from'@/pages/VisitPage';
import{denueRequest,loadDenueWorkspace,type WorkspaceData}from'@/features/denue/api';
import{assertReviewDatabase,prepareReviewSale,reconcileReviewSales}from'@/features/denue/denueSaleReviewBridge';
import{getSyncIdentity,setSyncIdentity}from'@/lib/offline/syncIdentity';
import'@/features/denue/denue.css';
export function DenueSaleReviewPage({review}:{review:boolean}){
 const auth=useAuth(),{storeId}=useParams(),[query]=useSearchParams(),[ready,setReady]=useState(false),[data,setData]=useState<WorkspaceData|null>(null),[error,setError]=useState(''),running=useRef(false);
 const actor={id:auth.user?.id??'',name:auth.profile?.display_name??'',roles:auth.roles};
 const plan=data?.plans.find(p=>p.id===query.get('planId')),lead=plan?.onboardings?.[query.get('businessId')??''];
 useEffect(()=>{let alive=true;let timer:ReturnType<typeof setInterval>|undefined;setReady(false);setError('');
  async function refresh(){if(running.current)return;running.current=true;try{const next=await reconcileReviewSales(await loadDenueWorkspace(true),actor);if(alive)setData(next);const pending=next.plans.find(p=>p.id===query.get('planId'))?.onboardings?.[query.get('businessId')??'']?.status==='sale_pending';if(!pending&&timer)clearInterval(timer);return pending;}catch(e){if(alive)setError((e as Error).message);}finally{running.current=false;}}
  async function load(){try{if(!review)throw Error('Solo disponible en revisión local.');assertReviewDatabase();if(getSyncIdentity().userId!==actor.id)setSyncIdentity(actor.id);const next=await loadDenueWorkspace(true),p=next.plans.find(p=>p.id===query.get('planId')),lead=p?.onboardings?.[query.get('businessId')??''];if(!lead||lead.storeId!==storeId||lead.ownerId!==actor.id)throw Error('Esta ficha no está asignada a tu perfil.');const products=await denueRequest<{products:Record<string,unknown>[]}>('products',undefined,true);if(!alive)return;if(lead.status!=='trial')await prepareReviewSale(lead,products.products);if(!alive)return;setData(next);setReady(true);const pending=await refresh();if(alive&&pending)timer=setInterval(()=>void refresh(),1200);}catch(e){if(alive)setError((e as Error).message);}}
  void load();return()=>{alive=false;if(timer)clearInterval(timer);};
 },[actor.id,storeId,review]);
 return <section className="denue-page"><div className="denue-review-banner"><strong>Primera venta · revisión local</strong><span>Esta es la pantalla habitual de venta. Los productos y precios son de MATCA; el inventario de esta prueba es simulado: 20 piezas iniciales por producto. Las impresiones también se simulan, sin enviar tickets a ninguna impresora.</span><Link to="/recorridos-extra">Volver a mis recorridos extra</Link></div>{error&&<div role="alert" className="denue-error">{error}<button type="button" className="denue-button" onClick={()=>location.reload()}>Revisar de nuevo</button></div>}
 {!ready&&!error&&<p>Cargando ficha y venta de prueba…</p>}
 {lead?.status==='trial'?<div className="denue-proposal"><h1>Primera venta finalizada</h1><p>{lead.fields.commercial_name} ya está en prueba.</p><p>Primera visita de seguimiento: <strong>{lead.nextVisit}</strong> · día {lead.fields.visit_day}.</p><p>Segundo seguimiento / evaluación: <strong>{lead.trialEnd}</strong>. Conserva la evaluación antes de incorporarla a una ruta fija.</p><Link className="denue-button primary" to="/recorridos-extra">Volver al recorrido</Link></div>:ready&&!error?<VisitPage/>:null}
 </section>;
}
