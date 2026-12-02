import { useEffect, useState } from 'react';
import { useAuth } from '@/app/providers/AuthProvider';
import { getOperatorContext, getSettlementsForOperator } from '@/domain/operators/operatorsApi';
import type { OperatorContext, Settlement } from '@/domain/operators/types';
import { PartnerDashboardPage } from '@/pages/PartnerDashboardPage';

export function PartnerSettlementsPage() {
  const { user, operatorContext: authOperatorContext } = useAuth();
  const [context, setContext] = useState<OperatorContext | null>(null);
  const [settlements, setSettlements] = useState<Settlement[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!user?.id) return;
      setLoading(true);
      const operatorContext = await getOperatorContext(user.id);
      const rows = operatorContext.primaryOperator?.id ? await getSettlementsForOperator(operatorContext.primaryOperator.id) : [];
      if (!cancelled) {
        setContext(operatorContext);
        setSettlements(rows);
        setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  if (authOperatorContext.status !== 'ready') {
    return <PartnerDashboardPage />;
  }

  return (
    <div className="page">
      <p className="section-kicker">Socio comercial</p>
      <h2>Liquidaciones</h2>
      <p className="page-description">Seguimiento de ventas liquidadas y pendientes por operador.</p>
      {loading ? <p>Cargando liquidaciones...</p> : null}
      {!loading && !context?.primaryOperator ? <p>Tu usuario no tiene operador asociado.</p> : null}
      {!loading && settlements.length === 0 ? <p>No tienes liquidaciones pendientes.</p> : null}
      {settlements.map((settlement) => (
        <article key={settlement.id} style={cardStyle}>
          <strong>{formatSettlementStatus(settlement.status)}</strong>
          <span>Total ventas: ${Number(settlement.total_sales_amount ?? 0).toFixed(2)}</span>
          <span>Comision operador vendedor: ${Number(settlement.seller_commission_amount ?? 0).toFixed(2)}</span>
          <span>Importe propietario: ${Number(settlement.owner_amount ?? 0).toFixed(2)}</span>
        </article>
      ))}
    </div>
  );
}

function formatSettlementStatus(status: Settlement['status']) {
  if (status === 'PENDING') return 'Liquidacion pendiente';
  if (status === 'PARTIAL') return 'Liquidacion parcial';
  if (status === 'SETTLED') return 'Liquidada';
  return 'Cancelada';
}

const cardStyle = { background: '#fff', border: '1px solid #e2e8f0', borderRadius: 10, padding: 16, marginTop: 12, display: 'grid', gap: 6 } satisfies React.CSSProperties;
