import { Building2, ShieldCheck, UserRound } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';

export function PartnerDashboardPage() {
  const { profile, roles, operatorContext, currentMembership, currentOperator } = useAuth();
  const isReady = operatorContext.status === 'ready';

  return (
    <div className="page">
      <p className="section-kicker">Socio comercial</p>
      <h2>{isReady ? currentOperator?.name : 'Configuracion del socio'}</h2>
      <p className="page-description">
        Identidad comercial del usuario autenticado y operador asignado.
      </p>

      {operatorContext.message ? (
        <section style={warningPanelStyle}>
          <strong>Configuracion incompleta</strong>
          <p>{operatorContext.message}</p>
        </section>
      ) : null}

      <section style={gridStyle}>
        <article style={panelStyle}>
          <UserRound size={20} />
          <p style={labelStyle}>Usuario</p>
          <strong>{profile?.display_name || profile?.full_name || profile?.email || 'Usuario'}</strong>
          <span>{profile?.email ?? 'Sin correo registrado'}</span>
        </article>

        <article style={panelStyle}>
          <ShieldCheck size={20} />
          <p style={labelStyle}>Rol</p>
          <strong>{roles.includes('Socio') ? 'Socio' : 'Sin rol Socio'}</strong>
          <span>{roles.join(', ') || 'Sin roles asignados'}</span>
        </article>

        <article style={panelStyle}>
          <Building2 size={20} />
          <p style={labelStyle}>Operador</p>
          <strong>{currentOperator?.name ?? 'Sin operador asignado'}</strong>
          <span>{currentOperator ? `${currentOperator.code} | ${currentOperator.type}` : 'Membership requerido'}</span>
        </article>
      </section>

      <section style={panelStyle}>
        <h3>Estado operativo</h3>
        <div style={statusGridStyle}>
          <Status label="Membership" value={currentMembership?.active ? 'Activo' : currentMembership ? 'Inactivo' : 'No asignado'} ok={currentMembership?.active === true} />
          <Status label="Primario" value={currentMembership?.is_primary ? 'Si' : currentMembership ? 'No' : 'No asignado'} ok={currentMembership?.is_primary === true} />
          <Status label="Operador" value={currentOperator?.active ? 'Activo' : currentOperator ? 'Inactivo' : 'No asignado'} ok={currentOperator?.active === true} />
        </div>
        {isReady ? (
          <p style={{ marginBottom: 0 }}>
            Tu cuenta esta lista para operar como socio comercial. Los modulos comerciales se habilitaran conforme avancen las siguientes etapas.
          </p>
        ) : null}
      </section>
    </div>
  );
}

function Status({ label, value, ok }: { label: string; value: string; ok: boolean }) {
  return (
    <div style={{ ...statusStyle, borderColor: ok ? '#bbf7d0' : '#fecaca', background: ok ? '#f0fdf4' : '#fef2f2' }}>
      <span style={labelStyle}>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

const gridStyle = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 210px), 1fr))', gap: 12 } satisfies React.CSSProperties;
const panelStyle = { background: '#fff', border: '1px solid #e2e8f0', borderRadius: 10, padding: 18, marginTop: 16, display: 'grid', gap: 6 } satisfies React.CSSProperties;
const warningPanelStyle = { ...panelStyle, borderColor: '#fbbf24', background: '#fffbeb' } satisfies React.CSSProperties;
const labelStyle = { margin: 0, color: '#64748b', fontSize: 13, fontWeight: 800 } satisfies React.CSSProperties;
const statusGridStyle = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 150px), 1fr))', gap: 10 } satisfies React.CSSProperties;
const statusStyle = { border: '1px solid', borderRadius: 10, padding: 12, display: 'grid', gap: 4 } satisfies React.CSSProperties;
