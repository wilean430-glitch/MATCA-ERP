import './denue.css';
import { useEffect, useState } from 'react';
import { useAuth } from '@/app/providers/AuthProvider';
import { getSyncIdentity, assertSyncIdentity } from '@/lib/offline/syncIdentity';
import { emptySupplementalSync, getSupplementalSyncState, registerSupplementalSync, flushSupplementalSync } from '@/lib/offline/supplementalSync';
import { setDenueScope, loadDenueWorkspace } from './api';

export function DenueSyncBridge() {
  const {user,currentOperator,roles}=useAuth();
  useEffect(()=>{
    if(!user?.id||!currentOperator?.id)return;
    const userId=user.id,operatorId=currentOperator.id;
    const identity=getSyncIdentity();let alive=true,running:Promise<void>|null=null;
    function flush():Promise<void>{
      if(running)return running;
      running=(async()=>{
        if(!alive||!navigator.onLine)return;
        assertSyncIdentity(identity);
        const state=await getSupplementalSyncState(userId,operatorId);
        if(!state.pending&&!state.errors)return;
        if(!alive)return;
        assertSyncIdentity(identity);setDenueScope(userId,operatorId,roles);
        await loadDenueWorkspace(false);assertSyncIdentity(identity);
      })().finally(()=>{running=null;if(alive)window.dispatchEvent(new CustomEvent('denue-sync-status'));});
      return running;
    }
    const unregister=registerSupplementalSync(operatorId,flush);
    const background=()=>{void flush().catch(()=>{/* Durable data remains counted and available for review. */});};
    background();window.addEventListener('online',background);window.addEventListener('offline-sync-finished',background);
    return()=>{alive=false;unregister();window.removeEventListener('online',background);window.removeEventListener('offline-sync-finished',background);};
  },[user?.id,currentOperator?.id,roles]);
  return null;
}

export function DenuePendingStatus() {
  const {user}=useAuth();
  const [state,setState]=useState(emptySupplementalSync),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  useEffect(()=>{
    let alive=true;const identity=getSyncIdentity();
    async function update(){try{const next=user?.id?await getSupplementalSyncState(user.id):emptySupplementalSync();assertSyncIdentity(identity);if(alive){setState(next);if(!next.pending&&!next.errors)setMessage('');}}catch{if(alive)setMessage('No se pudo confirmar el estado de los recorridos extra. Los datos se conservaron.');}}
    const refresh=()=>{void update();};refresh();
    for(const event of ['denue-sync-status','offline-sync-finished','offline-data-refreshed'])window.addEventListener(event,refresh);
    return()=>{alive=false;for(const event of ['denue-sync-status','offline-sync-finished','offline-data-refreshed'])window.removeEventListener(event,refresh);};
  },[user?.id]);
  if(!state.pending&&!state.errors&&!message)return null;
  return <section className="denue-error" style={{marginBottom:16}}>
    <strong>Recorridos extra: {state.pending} {state.pending===1?'pendiente':'pendientes'}{state.errors?` · ${state.errors} por revisar`:''}</strong>
    <p>{state.contacts} {state.contacts===1?'resultado':'resultados'} · {state.firstSales} {state.firstSales===1?'primera venta':'primeras ventas'} por confirmar. También están incluidos en el estado de Sync.</p>
    <p>Se conservan en este dispositivo hasta recibir confirmación del servidor. Si pertenecen a otro operador, cambia al operador correspondiente para enviarlos.</p>
    {message&&<p role="status">{message}</p>}
    <button type="button" className="denue-button primary" disabled={busy||!user?.id} onClick={async()=>{
      if(!user?.id)return;const identity=getSyncIdentity();setBusy(true);
      try{await flushSupplementalSync(user.id);const next=await getSupplementalSyncState(user.id);assertSyncIdentity(identity);setState(next);setMessage(next.pending||next.errors?'Aún hay datos por confirmar. Se conservaron para reintentar.':'Recorridos extra confirmados.');}
      catch(e){setMessage((e as Error).message);}finally{setBusy(false);window.dispatchEvent(new CustomEvent('denue-sync-status'));}
    }}>{busy?'Sincronizando…':'Reintentar recorridos extra'}</button>
  </section>;
}
