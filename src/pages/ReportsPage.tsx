import { ReviewNotice } from '@/features/review/ReviewChanges';
import { useSearchParams } from 'react-router-dom';
import { RoleGate } from '@/features/auth/RoleGate';
import { useAuth } from '@/app/providers/AuthProvider';
import { OperationalReports } from '@/features/reports/OperationalReports';
import { SalesReports } from '@/features/reports/SalesReports';
export function ReportsPage() {
 const [params,setParams]=useSearchParams();const {user}=useAuth();const operational=params.get('view')==='operacion';
 return <RoleGate allow={['Administrador','Supervisor']}><div className="reports-workspace"><ReviewNotice section="sales"/><nav className="reports-tabs" aria-label="Tipo de reporte">{[['ventas','Ventas e historial'],['operacion','Resumen operativo']].map(([id,label])=><button key={id} aria-pressed={operational===(id==='operacion')} onClick={()=>{const next=new URLSearchParams(params);next.set('view',id);setParams(next);}}>{label}</button>)}</nav>{operational?<OperationalReports/>:<SalesReports key={user?.id??'signed-out'}/>}</div></RoleGate>;
}
