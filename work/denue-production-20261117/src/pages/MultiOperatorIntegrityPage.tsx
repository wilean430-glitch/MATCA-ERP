import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle, MapPin, Route, ShieldCheck, Store } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '@/lib/supabase/client';

type IntegritySeverity = 'CRITICAL' | 'WARNING' | 'INFO';

type IntegrityFinding = {
  finding_type: string;
  severity: IntegritySeverity;
  entity_type: string;
  entity_id: string | null;
  operator_id: string | null;
  related_operator_id: string | null;
  title: string;
  detail: string;
  action_path: string | null;
};

type UiMessage = {
  title: string;
  detail: string;
  technical?: string;
};

const cardStyle = {
  background: '#fff',
  border: '1px solid #e2e8f0',
  borderRadius: '12px',
  padding: '16px',
} satisfies React.CSSProperties;

const buttonStyle = {
  border: '1px solid #cbd5e1',
  borderRadius: '10px',
  background: '#fff',
  padding: '8px 10px',
  display: 'inline-flex',
  alignItems: 'center',
  gap: '6px',
  cursor: 'pointer',
  fontWeight: 800,
} satisfies React.CSSProperties;

export function MultiOperatorIntegrityPage() {
  const navigate = useNavigate();
  const [findings, setFindings] = useState<IntegrityFinding[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<UiMessage | null>(null);

  async function loadIntegrityReport() {
    setLoading(true);
    setMessage(null);

    const { data, error } = await supabase.rpc('get_multi_operator_integrity_report');

    if (error) {
      setMessage(formatIntegrityError(error.message));
      setFindings([]);
      setLoading(false);
      return;
    }

    setFindings((data ?? []) as IntegrityFinding[]);
    setLoading(false);
  }

  useEffect(() => {
    void loadIntegrityReport();
  }, []);

  const totals = useMemo(() => {
    return {
      critical: findings.filter((finding) => finding.severity === 'CRITICAL').length,
      warning: findings.filter((finding) => finding.severity === 'WARNING').length,
      info: findings.filter((finding) => finding.severity === 'INFO').length,
    };
  }, [findings]);

  return (
    <div className="page">
      <p className="section-kicker">MULTIOPERADOR</p>
      <h2>Integridad multioperador</h2>
      <p className="page-description">Diagnostico read-only para validar tiendas, rutas y solicitudes de cesion sin reparar datos automaticamente.</p>

      {message && (
        <section style={{ ...cardStyle, borderColor: '#f59e0b', marginBottom: '16px' }}>
          <strong style={{ display: 'block', fontSize: '18px' }}>{message.title}</strong>
          <p style={{ margin: '6px 0 0', color: '#334155' }}>{message.detail}</p>
          {message.technical ? <p style={{ margin: '8px 0 0', color: '#64748b', fontSize: '13px' }}>Detalle tecnico: {message.technical}</p> : null}
        </section>
      )}

      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 170px), 1fr))', gap: '12px', marginBottom: '16px' }}>
        <Metric label="Criticos" value={totals.critical} color="#dc2626" />
        <Metric label="Advertencias" value={totals.warning} color="#d97706" />
        <Metric label="Informativos" value={totals.info} color="#2563eb" />
        <Metric label="Total" value={findings.length} color="#334155" />
      </section>

      <section style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
          <h3 style={{ margin: 0 }}>Hallazgos</h3>
          <button type="button" onClick={() => void loadIntegrityReport()} style={buttonStyle}>
            <ShieldCheck size={16} />
            Actualizar
          </button>
        </div>

        {loading && <p>Cargando reporte...</p>}
        {!loading && findings.length === 0 && (
          <div style={{ display: 'grid', placeItems: 'center', textAlign: 'center', padding: '32px', color: '#166534' }}>
            <CheckCircle size={34} />
            <p>No se detectaron inconsistencias visibles para tu operador.</p>
          </div>
        )}
        {!loading && findings.length > 0 && (
          <div style={{ display: 'grid', gap: '10px', marginTop: '14px' }}>
            {findings.map((finding, index) => (
              <FindingCard key={`${finding.finding_type}-${finding.entity_id ?? index}`} finding={finding} onNavigate={navigate} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function Metric({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div style={cardStyle}>
      <p style={{ margin: 0, color: '#64748b' }}>{label}</p>
      <strong style={{ color, fontSize: '26px' }}>{value}</strong>
    </div>
  );
}

function FindingCard({ finding, onNavigate }: { finding: IntegrityFinding; onNavigate: (path: string) => void }) {
  const Icon = finding.entity_type === 'STORE' ? Store : finding.entity_type === 'ROUTE' || finding.entity_type === 'ROUTE_STORE' ? Route : AlertTriangle;

  return (
    <article style={{ border: `1px solid ${severityColor(finding.severity)}`, borderRadius: '10px', padding: '12px', background: '#f8fafc' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
        <strong style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}>
          <Icon size={17} />
          {finding.title}
        </strong>
        <span style={{ color: severityColor(finding.severity), fontWeight: 900 }}>{severityLabel(finding.severity)}</span>
      </div>
      <p style={{ margin: '8px 0 0', color: '#475569' }}>{finding.detail}</p>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '10px' }}>
        {finding.action_path && (
          <button type="button" onClick={() => onNavigate(finding.action_path as string)} style={buttonStyle}>
            <MapPin size={16} />
            Abrir relacionado
          </button>
        )}
      </div>
    </article>
  );
}

function severityColor(severity: IntegritySeverity) {
  if (severity === 'CRITICAL') return '#dc2626';
  if (severity === 'WARNING') return '#d97706';
  return '#2563eb';
}

function severityLabel(severity: IntegritySeverity) {
  if (severity === 'CRITICAL') return 'Critico';
  if (severity === 'WARNING') return 'Advertencia';
  return 'Informativo';
}

function formatIntegrityError(rawMessage: string): UiMessage {
  if (rawMessage.includes('get_multi_operator_integrity_report')) {
    return {
      title: 'Diagnostico pendiente de activar',
      detail: 'La pantalla ya esta lista, pero la base de datos todavia no tiene activa la funcion que genera el reporte de integridad. Cuando esa actualizacion se aplique, aqui apareceran los hallazgos reales.',
      technical: rawMessage,
    };
  }

  if (rawMessage.includes('schema cache')) {
    return {
      title: 'La base de datos todavia no reconoce este diagnostico',
      detail: 'Esto suele pasar cuando falta aplicar una actualizacion de base de datos o cuando Supabase aun no refresca sus cambios.',
      technical: rawMessage,
    };
  }

  return {
    title: 'No se pudo cargar el diagnostico',
    detail: 'Intenta actualizar la pagina. Si vuelve a pasar, conviene revisar la conexion o la configuracion de base de datos.',
    technical: rawMessage,
  };
}
