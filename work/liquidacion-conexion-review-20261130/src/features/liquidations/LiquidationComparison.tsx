import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Columns2, X } from 'lucide-react';
import type { LiquidationComparisonSource, RelatedLiquidation } from '@/domain/routes/liquidationRelated';
import './liquidation-comparison.css';

const date = (value: string | null) => value && Number.isFinite(Date.parse(value))
  ? new Intl.DateTimeFormat('es-MX', {timeZone:'America/Mexico_City', day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(value)) : 'Fecha no disponible';
const money = (value: number | null) => value === null ? 'Sin dato' : value.toLocaleString('es-MX',{style:'currency',currency:'MXN'});
const pieces = (value: number | null) => value === null ? 'Sin dato' : value.toLocaleString('es-MX') + ' pzas';

export function LiquidationComparison({current,related}: {current:LiquidationComparisonSource;related:RelatedLiquidation[]}) {
  const [selected,setSelected]=useState<RelatedLiquidation|null>(null),dialog=useRef<HTMLDialogElement>(null),trigger=useRef<HTMLButtonElement|null>(null);
  useEffect(()=>{if(selected&&!dialog.current?.open)dialog.current?.showModal();},[selected]);
  useEffect(()=>{if(selected){const latest=related.find(row=>row.closureId===selected.closureId);if(latest!==selected)setSelected(latest??null);}},[related,selected]);
  const close=()=>{setSelected(null);requestAnimationFrame(()=>trigger.current?.focus());};
  if(!related.length)return null;
  const products=selected?[...new Set([...current.products.map(p=>p.productId),...selected.products.map(p=>p.productId)])].map(productId=>{
    const here=current.products.find(p=>p.productId===productId),there=selected.products.find(p=>p.productId===productId);
    return {productId,name:here?.productName??there?.productName??'Producto sin nombre',here:here?.expectedQuantity??null,
      expected:there?.expectedQuantity??null,received:there?.receivedQuantity??null};
  }):[];
  return <div className="liquidation-related">
    <strong>Liquidaciones que debes revisar</strong>
    <p>Estas son las referencias que la oficina encontró para este bloqueo.</p>
    {related.map(row=><article className="liquidation-related-card" key={row.closureId}>
      <div><strong>{row.routeName}</strong><span>{current.sellerName} · Jornada terminada: {date(row.finishedAt)}</span>
        <span>{row.confirmed?'Con devolución registrada':'Sin recepción confirmada'}{row.archived?' · Registro archivado':''}</span></div>
      <button type="button" onClick={event=>{trigger.current=event.currentTarget;setSelected(row);}}><Columns2 size={17}/>Abrir y comparar</button>
    </article>)}
    {selected&&<dialog ref={dialog} className="liquidation-compare-dialog" aria-labelledby="liquidation-compare-title" onCancel={event=>{event.preventDefault();close();}} onClick={event=>{if(event.target===event.currentTarget)close();}}>
      <header><div><p>REVISIÓN DE LIQUIDACIONES</p><h2 id="liquidation-compare-title">Comparar liquidaciones</h2><span>{current.sellerName}</span></div><button type="button" className="liquidation-compare-close" onClick={close} aria-label="Cerrar comparación"><X size={20}/></button></header>
      <div className="liquidation-compare-periods">
        <section><small>ESTA JORNADA · COPIA ACTUAL</small><h3>{current.routeName}</h3><p>Inicio: {date(current.startedAt)}</p><p>Terminó: {date(current.finishedAt)}</p></section>
        <section><small>LIQUIDACIÓN RELACIONADA</small><h3>{selected.routeName}</h3><p>Inicio: {date(selected.startedAt)}</p><p>Terminó: {date(selected.finishedAt)}</p><p>Recepción: {selected.receivedAt?date(selected.receivedAt):'Sin recepción registrada'}</p></section>
      </div>
      <div className="liquidation-compare-reason" role="note"><strong>¿Por qué aparece?</strong><p>{selected.reason==='RETURN_RANGE_REVIEW'
        ?'Su devolución alcanza el periodo de esta jornada, o se confirmó después de su corte. Hay que comprobar qué entrega cubre antes de recibir mercancía otra vez.'
        :'Hay una liquidación anterior pendiente dentro del saldo acumulado del vehículo. Primero hay que revisar si esa entrega ya se recibió o todavía falta.'}</p></div>
      <table className="liquidation-compare-table"><caption>Dinero y productos · Solo consulta</caption><thead><tr><th>Concepto</th><th>Esta jornada<br/>Declarado</th><th>Relacionada<br/>Esperado</th><th>Relacionada<br/>Recibido</th></tr></thead>
        <tbody><tr><th>Efectivo</th><td>{money(current.cashExpected)}</td><td>{money(selected.cashExpected)}</td><td>{money(selected.cashReceived)}</td></tr>
          {products.map(row=><tr key={row.productId}><th>{row.name}</th><td>{pieces(row.here)}</td><td>{pieces(row.expected)}</td><td>{pieces(row.received)}</td></tr>)}</tbody></table>
      {!products.length&&<p>No hay un desglose de productos disponible para comparar.</p>}
      <section className="liquidation-compare-guidance"><h3>Qué debes hacer</h3><ol>
        <li>Revisa las fechas y el comprobante de la liquidación relacionada.</li>
        <li>{selected.confirmed?'Comprueba qué dinero y productos recibiste en esa entrega. No registres de nuevo una entrega que ya está confirmada.':'Comprueba si esa entrega está pendiente o si ya la recibiste físicamente. Confírmala únicamente con sus datos y conteo reales.'}</li>
        <li>Si los registros no corresponden a la misma entrega, conserva este cierre pendiente para conciliar la relación con sus comprobantes. Después actualiza la liquidación.</li>
      </ol><p>Que coincidan un producto o un importe no demuestra que sea la misma entrega. Esta comparación no resta cantidades, no modifica comprobantes y no quita el bloqueo.</p></section>
      <footer>{selected.archived?<span>Este registro está archivado. Su recepción se conserva aquí como referencia.</span>:<Link to={'/liquidaciones/'+selected.closureId} target="_blank" rel="noopener noreferrer">Abrir esa liquidación <ArrowUpRight size={16}/><small>En otra pestaña; tu captura permanece abierta.</small></Link>}<button type="button" onClick={close}>Volver a mi captura</button></footer>
    </dialog>}
  </div>;
}
