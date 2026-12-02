import { Link } from 'react-router-dom';
import { HandCoins } from 'lucide-react';
import { useCompensation } from './useCompensation';
import { compensationReminderRows } from './compensationApi';
import { commissionMoney } from './CommissionHistory';
export function CommissionSettlementNotice() {
  const {data,error}=useCompensation(null);
  const rows=data&&!error?compensationReminderRows(data):[];
  if(!rows.length)return null;
  return <section className="commission-settlement-notice" role="status" aria-label="Pendientes por liquidar">
    <h2><HandCoins size={19}/>Pendientes por liquidar</h2>
    <ul>{rows.map(p=><li key={p.userId}><Link to={`/monitoreo/${p.userId}`}>{p.name}</Link><strong>{commissionMoney(p.overdue)}</strong>
      {p.incompleteSales>0&&<small>Importe por revisar</small>}</li>)}</ul>
  </section>;
}
