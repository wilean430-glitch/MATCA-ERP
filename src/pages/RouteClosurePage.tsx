import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, PackageCheck, Route, ShoppingCart, Store, Text } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { finalizeSellerRoute, getSellerRouteClosureDraft, ProductQuantitySummary, SellerRouteClosureDraft } from '@/domain/routes/routeClosure';

const cardStyle = {
  background: '#fff',
  border: '1px solid #e5e7eb',
  borderRadius: '8px',
  padding: '16px',
} satisfies React.CSSProperties;

const metricStyle = {
  background: '#f8fafc',
  border: '1px solid #e2e8f0',
  borderRadius: '8px',
  padding: '12px',
} satisfies React.CSSProperties;

export function RouteClosurePage() {
  const { user } = useAuth();
  const [draft, setDraft] = useState<SellerRouteClosureDraft | null>(null);
  const [observations, setObservations] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(new Date());

  const loadDraft = useCallback(async () => {
    if (!user?.id) {
      setDraft(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      setDraft(await getSellerRouteClosureDraft(user.id));
    } finally {
      setLoading(false);
    }
  }, [user?.id]);

  useEffect(() => {
    void loadDraft();
  }, [loadDraft]);

  useEffect(() => {
    const intervalId = window.setInterval(() => setCurrentTime(new Date()), 30000);
    return () => window.clearInterval(intervalId);
  }, []);

  const routeLabel = useMemo(() => {
    const route = draft?.assignment?.routes;
    if (route?.code || route?.name) return [route.code, route.name].filter(Boolean).join(' - ');
    return draft?.execution.route_id ?? 'Sin ruta activa';
  }, [draft]);

  async function closeRoute() {
    if (!draft) {
      setMessage('No existe una ruta activa para cerrar.');
      return;
    }

    if (draft.execution.status !== 'active') {
      setMessage('Esta ruta ya fue finalizada.');
      return;
    }

    setSaving(true);
    setMessage(null);
    try {
      await finalizeSellerRoute(draft, observations);
      setMessage('Ruta finalizada. El cierre quedo guardado y se sincronizara automaticamente.');
      await loadDraft();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No fue posible finalizar la ruta.');
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="page">
        <p className="section-kicker">CIERRE</p>
        <h2>Cargando cierre de ruta...</h2>
      </div>
    );
  }

  if (!draft) {
    return (
      <div className="page">
        <p className="section-kicker">CIERRE</p>
        <h2>Cierre de ruta</h2>
        <section style={cardStyle}>
          <h3 style={{ marginTop: 0 }}>No hay una ruta activa</h3>
          <p style={{ color: '#64748b', marginBottom: 0 }}>No se puede cerrar una ruta inexistente o ya finalizada.</p>
        </section>
      </div>
    );
  }

  return (
    <div className="page">
      <p className="section-kicker">CIERRE</p>
      <h2>Fin de jornada</h2>
      <p className="page-description">Confirma que terminaste tu trabajo en campo. La entrega de dinero e inventario se realizara despues con Supervisor.</p>

      {message && (
        <section style={{ ...cardStyle, borderColor: '#bfdbfe', background: '#eff6ff', color: '#1e3a8a' }}>
          {message}
        </section>
      )}

      <section style={{ ...cardStyle, display: 'grid', gap: '14px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <Route size={22} />
          <div>
            <h3 style={{ margin: 0 }}>{routeLabel}</h3>
            <p style={{ margin: '4px 0 0', color: '#64748b' }}>{formatDate(draft.now)}</p>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: '10px' }}>
          <Metric label="Inicio" value={formatTime(draft.startedAt)} />
          <Metric label="Hora actual" value={formatTime(currentTime.toISOString())} />
          <Metric label="Tiempo trabajado" value={formatMinutes(draft.workedMinutes + getExtraMinutes(draft.now, currentTime))} />
        </div>
      </section>

      {draft.progress.pendingStores > 0 && (
        <section style={{ ...cardStyle, borderColor: '#facc15', background: '#fefce8', display: 'flex', gap: '10px', alignItems: 'flex-start' }}>
          <AlertTriangle color="#a16207" />
          <div>
            <strong>Aun existen tiendas sin visitar.</strong>
            <p style={{ margin: '4px 0 0', color: '#854d0e' }}>Puedes finalizar la ruta si el negocio asi lo requiere.</p>
          </div>
        </section>
      )}

      <section style={cardStyle}>
        <SectionTitle icon={<Store size={20} />} title="Resumen de visitas" />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(130px,1fr))', gap: '10px' }}>
          <Metric label="Asignadas" value={draft.progress.totalStores} />
          <Metric label="Visitadas" value={draft.progress.completedStores} />
          <Metric label="Pendientes" value={draft.progress.pendingStores} />
        </div>
      </section>

      <section style={cardStyle}>
        <SectionTitle icon={<ShoppingCart size={20} />} title="Resumen de ventas" />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(130px,1fr))', gap: '10px' }}>
          <Metric label="Ventas" value={draft.sales.count} />
          <Metric label="Total vendido" value={formatMoney(draft.sales.totalSold)} />
          <Metric label="Total cobrado" value={formatMoney(draft.sales.totalCollected)} />
          <Metric label="Piezas vendidas" value={draft.sales.piecesSold} />
        </div>
      </section>

      <section style={cardStyle}>
        <SectionTitle icon={<PackageCheck size={20} />} title="Cambios" />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: '14px' }}>
          <QuantityList title="Productos entregados" rows={draft.changes.delivered} emptyText="Sin productos entregados" />
          <QuantityList title="Productos recibidos" rows={draft.changes.received} emptyText="Sin productos recibidos" />
        </div>
      </section>

      <section style={cardStyle}>
        <SectionTitle icon={<PackageCheck size={20} />} title="Inventario restante" />
        <QuantityList rows={draft.inventory} emptyText="Sin inventario local registrado" />
      </section>

      <section style={cardStyle}>
        <SectionTitle icon={<Text size={20} />} title="Observaciones" />
        <textarea
          value={observations}
          onChange={(event) => setObservations(event.target.value)}
          placeholder="Cliente cerrado, no encontre encargado, calle bloqueada..."
          rows={4}
          style={{
            width: '100%',
            boxSizing: 'border-box',
            border: '1px solid #cbd5e1',
            borderRadius: '8px',
            padding: '12px',
            resize: 'vertical',
            font: 'inherit',
          }}
        />
      </section>

      <button
        type="button"
        onClick={() => void closeRoute()}
        disabled={saving || draft.execution.status !== 'active'}
        style={{
          width: '100%',
          border: 'none',
          borderRadius: '8px',
          padding: '16px',
          fontWeight: 800,
          background: saving ? '#94a3b8' : '#166534',
          color: '#fff',
          cursor: saving ? 'not-allowed' : 'pointer',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '8px',
        }}
      >
        <CheckCircle2 size={20} />
        {saving ? 'Finalizando ruta...' : 'Finalizar ruta'}
      </button>
    </div>
  );
}

function SectionTitle({ icon, title }: { icon: React.ReactNode; title: string }) {
  return (
    <h3 style={{ marginTop: 0, display: 'flex', gap: '8px', alignItems: 'center' }}>
      {icon}
      {title}
    </h3>
  );
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return (
    <div style={metricStyle}>
      <p style={{ margin: 0, color: '#64748b', fontSize: '13px' }}>{label}</p>
      <strong style={{ fontSize: '18px' }}>{value}</strong>
    </div>
  );
}

function QuantityList({ title, rows, emptyText }: { title?: string; rows: ProductQuantitySummary[]; emptyText: string }) {
  return (
    <div>
      {title && <strong>{title}</strong>}
      {rows.length === 0 ? (
        <p style={{ color: '#64748b' }}>{emptyText}</p>
      ) : (
        <div style={{ display: 'grid', gap: '8px', marginTop: title ? '10px' : 0 }}>
          {rows.map((row) => (
            <div key={row.productId} style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', borderBottom: '1px solid #e5e7eb', paddingBottom: '6px' }}>
              <span>{row.productName}</span>
              <strong>{row.quantity}</strong>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function formatDate(value: string | null) {
  return value ? new Date(value).toLocaleDateString() : '-';
}

function formatTime(value: string | null) {
  return value ? new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '-';
}

function formatMinutes(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  if (hours <= 0) return `${remainingMinutes} min`;
  return `${hours} h ${remainingMinutes} min`;
}

function getExtraMinutes(baseNow: string, currentTime: Date) {
  const baseTime = new Date(baseNow).getTime();
  const current = currentTime.getTime();
  if (!Number.isFinite(baseTime) || current <= baseTime) return 0;
  return Math.round((current - baseTime) / 60000);
}

function formatMoney(value: number) {
  return value.toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });
}
