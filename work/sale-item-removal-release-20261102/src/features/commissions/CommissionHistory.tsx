import { useState } from 'react';
import { ChevronDown, HandCoins } from 'lucide-react';
import { businessDateKey } from '@/domain/seller-operation/journeyPeriod';
import { commissionDateLabel, type CompensationAccount } from './compensationApi';
import './commissions.css';
export const commissionMoney = (amount: number) => amount.toLocaleString('es-MX',{style:'currency',currency:'MXN'});

export function CommissionHistory({account,at}: {account: CompensationAccount;at: string}) {
  const [limit,setLimit]=useState(30);
  return <section className="commission-history" aria-label="Historial de comisiones">
    <header><h2><HandCoins size={19}/> Comisiones generadas</h2><span>{new Date(at).toLocaleString('es-MX',{timeZone:'America/Mexico_City'})}</span></header>
    {account.incompleteSales>0 && <p role="alert">{account.incompleteSales} venta(s) con detalle por revisar. El saldo es provisional.</p>}
    <dl className="commission-balances"><div><dt>Pendiente de pago</dt><dd>{commissionMoney(account.pending)}</dd></div>
      <div><dt>Pagado desde el {commissionDateLabel(account.startDate)}</dt><dd>{commissionMoney(account.paid)}</dd></div>
      {account.credit>0 && <div><dt>Anticipo ya cubierto</dt><dd>{commissionMoney(account.credit)}</dd></div>}</dl>
    {account.reconciliation && <p className="commission-reconciliation">Anterior al {commissionDateLabel(account.startDate)}: liquidado y conservado en el historial.</p>}
    <div className="commission-table-wrap"><table><thead><tr><th>Dia</th><th>Piezas</th><th>Comision</th></tr></thead><tbody>
      {account.days.slice(0,limit).reverse().map(d=><tr key={d.date}><td>{commissionDateLabel(d.date)}</td><td>{d.pieces}</td><td>{commissionMoney(d.commission)}</td></tr>)}
    </tbody></table></div>
    {!account.days.length && <p>Sin comisiones generadas en este periodo.</p>}
    {account.days.length>limit && <button className="route-button" type="button" onClick={()=>setLimit(n=>n+30)}><ChevronDown size={16}/>Ver dias anteriores</button>}
    <details><summary>Apoyos economicos</summary><ul>{account.supports.map(s=><li key={s.date}><span>{commissionDateLabel(s.date)}</span><strong>{commissionMoney(s.amount)}</strong></li>)}</ul></details>
    <details><summary>Historial de pagos y solicitudes</summary><ul>{account.payments.map(p=><li key={p.id}><span>{commissionDateLabel(businessDateKey(p.date))}
      <small>{p.paid>0?'Pago registrado':'Solicitud, no es un pago'}{!p.applies?' · Anterior al periodo conciliado':''}{p.note?` · ${p.note}`:''}</small></span>
      <strong>{commissionMoney(p.paid>0?p.paid:p.requested)}</strong></li>)}</ul>{!account.payments.length&&<p>Sin pagos registrados.</p>}</details>
  </section>;
}
