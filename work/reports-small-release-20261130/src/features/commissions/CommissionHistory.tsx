import { HandCoins } from 'lucide-react';
import { ListPagination, useListPage } from '@/components/navigation/ListPagination';
import { businessDateKey } from '@/domain/seller-operation/journeyPeriod';
import { commissionDateLabel, type CompensationAccount } from './compensationApi';
import './commissions.css';
export const commissionMoney = (amount: number) => amount.toLocaleString('es-MX',{style:'currency',currency:'MXN'});

export function CommissionHistory({account,at}: {account: CompensationAccount;at: string}) {
  const scope=JSON.stringify([account.userId,account.operatorId,account.startDate]);
  const days=useListPage(account.days,scope,30);
  const supports=useListPage(account.supports,scope);
  const payments=useListPage(account.payments,scope);
  return <section className="commission-history" aria-label="Historial de comisiones">
    <header><h2><HandCoins size={19}/> Comisiones generadas</h2><span>{new Date(at).toLocaleString('es-MX',{timeZone:'America/Mexico_City'})}</span></header>
    {account.incompleteSales>0 && <p role="alert">{account.incompleteSales} venta(s) con detalle por revisar. El saldo es provisional.</p>}
    <dl className="commission-balances"><div><dt>Pendiente de pago</dt><dd>{commissionMoney(account.pending)}</dd></div>
      <div><dt>Pagado desde el {commissionDateLabel(account.startDate)}</dt><dd>{commissionMoney(account.paid)}</dd></div>
      {account.credit>0 && <div><dt>Anticipo ya cubierto</dt><dd>{commissionMoney(account.credit)}</dd></div>}</dl>
    {account.reconciliation && <p className="commission-reconciliation">Anterior al {commissionDateLabel(account.startDate)}: liquidado y conservado en el historial.</p>}
    <div className="commission-table-wrap"><table><thead><tr><th>Dia</th><th>Piezas</th><th>Comision</th></tr></thead><tbody>
      {[...days.visible].reverse().map(d=><tr key={d.date}><td>{commissionDateLabel(d.date)}</td><td>{d.pieces}</td><td>{commissionMoney(d.commission)}</td></tr>)}
    </tbody></table></div>
    {!account.days.length && <p>Sin comisiones generadas en este periodo.</p>}
    <ListPagination pagination={days} label="Paginación de comisiones por día" />
    <details><summary>Apoyos economicos</summary><ul>{supports.visible.map(s=><li key={s.date}><span>{commissionDateLabel(s.date)}</span><strong>{commissionMoney(s.amount)}</strong></li>)}</ul><ListPagination pagination={supports} label="Paginación de apoyos" /></details>
    <details><summary>Historial de pagos y solicitudes</summary><ul>{payments.visible.map(p=><li key={p.id}><span>{commissionDateLabel(businessDateKey(p.date))}
      <small>{p.paid>0?'Pago registrado':'Solicitud, no es un pago'}{!p.applies?' · Anterior al periodo conciliado':''}{p.note?` · ${p.note}`:''}</small></span>
      <strong>{commissionMoney(p.paid>0?p.paid:p.requested)}</strong></li>)}</ul><ListPagination pagination={payments} label="Paginación de pagos y solicitudes" />{!account.payments.length&&<p>Sin pagos registrados.</p>}</details>
  </section>;
}
