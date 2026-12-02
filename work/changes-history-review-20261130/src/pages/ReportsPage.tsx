import { useSearchParams } from 'react-router-dom';
import { RoleGate } from '@/features/auth/RoleGate';
import { useAuth } from '@/app/providers/AuthProvider';
import { OperationalReports } from '@/features/reports/OperationalReports';
import { SalesReports } from '@/features/reports/SalesReports';
import { ChangesReports } from '@/features/reports/ChangesReports';

export function ReportsPage() {
  const [params, setParams] = useSearchParams();
  const { user } = useAuth();
  const requested = params.get('view');
  const view = requested === 'operacion' || requested === 'cambios' ? requested : 'ventas';
  return <RoleGate allow={['Administrador', 'Supervisor']}><div className="reports-workspace">
    <nav className="reports-tabs" aria-label="Tipo de reporte">
      {[['ventas', 'Ventas e historial'], ['cambios', 'Cambios'], ['operacion', 'Resumen operativo']].map(([id, label]) => <button key={id} aria-pressed={view === id} onClick={() => {
        const next = new URLSearchParams(params); next.set('view', id); setParams(next);
      }}>{label}</button>)}
    </nav>
    {view === 'cambios' ? <ChangesReports key={user?.id ?? 'signed-out'}/> : view === 'operacion' ? <OperationalReports/> : <SalesReports key={user?.id ?? 'signed-out'}/>}
  </div></RoleGate>;
}
