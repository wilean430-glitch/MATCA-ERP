import { useEffect, useMemo, useState } from 'react';
import { Building2, Plus, RefreshCw } from 'lucide-react';
import { createPartnerOperator, getOperators } from '@/domain/operators/operatorsApi';
import type { Operator } from '@/domain/operators/types';

export function PartnersPage() {
  const [operators, setOperators] = useState<Operator[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ code: '', name: '', responsible: '', phone: '' });

  async function load() {
    setLoading(true);
    setError('');
    try {
      setOperators(await getOperators());
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'No fue posible cargar socios.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  const partners = useMemo(() => operators.filter((operator) => operator.type === 'PARTNER'), [operators]);
  const matca = useMemo(() => operators.find((operator) => operator.code === 'MATCA'), [operators]);

  async function submit() {
    if (!form.code.trim() || !form.name.trim()) {
      setError('Codigo y nombre son obligatorios.');
      return;
    }

    setSaving(true);
    setError('');
    try {
      await createPartnerOperator(form);
      setForm({ code: '', name: '', responsible: '', phone: '' });
      await load();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'No fue posible crear el socio.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="page">
      <p className="section-kicker">Configuracion</p>
      <h2>Socios comerciales</h2>
      <p className="page-description">
        Administra operadores externos sin convertirlos en sucursales MATCA ni mezclar su propiedad comercial.
      </p>

      <section style={panelStyle}>
        <h3>Operador principal</h3>
        <p>{matca ? `${matca.name} (${matca.code})` : 'MATCA se creara al aplicar la migracion multioperador.'}</p>
      </section>

      <section style={panelStyle}>
        <h3>Nuevo socio</h3>
        <div style={gridStyle}>
          <label style={fieldStyle}>
            Codigo
            <input value={form.code} onChange={(event) => setForm((current) => ({ ...current, code: event.target.value }))} />
          </label>
          <label style={fieldStyle}>
            Nombre comercial
            <input value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} />
          </label>
          <label style={fieldStyle}>
            Responsable
            <input value={form.responsible} onChange={(event) => setForm((current) => ({ ...current, responsible: event.target.value }))} />
          </label>
          <label style={fieldStyle}>
            Telefono
            <input value={form.phone} onChange={(event) => setForm((current) => ({ ...current, phone: event.target.value }))} />
          </label>
        </div>
        <button type="button" style={primaryButtonStyle} onClick={() => void submit()} disabled={saving}>
          <Plus size={16} /> {saving ? 'Guardando...' : 'Crear socio'}
        </button>
        {error ? <p style={errorStyle}>{error}</p> : null}
      </section>

      <section style={panelStyle}>
        <div style={sectionHeaderStyle}>
          <h3>Socios registrados</h3>
          <button type="button" className="icon-button" onClick={() => void load()} title="Actualizar">
            <RefreshCw size={16} />
          </button>
        </div>
        {loading ? <p>Cargando socios...</p> : null}
        {!loading && partners.length === 0 ? <p>Todavia no hay socios comerciales registrados.</p> : null}
        <div style={cardGridStyle}>
          {partners.map((partner) => (
            <article key={partner.id ?? partner.code} style={cardStyle}>
              <Building2 size={20} />
              <strong>{partner.name}</strong>
              <span>{partner.code}</span>
              <small>{partner.responsible || 'Sin responsable registrado'}</small>
              <span className={`badge ${partner.active ? 'badge-success' : 'badge-muted'}`}>{partner.active ? 'Activo' : 'Inactivo'}</span>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

const panelStyle = { background: '#fff', border: '1px solid #e2e8f0', borderRadius: 10, padding: 18, marginTop: 16 } satisfies React.CSSProperties;
const gridStyle = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: 12 } satisfies React.CSSProperties;
const fieldStyle = { display: 'grid', gap: 6, fontWeight: 800 } satisfies React.CSSProperties;
const primaryButtonStyle = {
  marginTop: 14,
  border: 'none',
  borderRadius: 8,
  padding: '12px 14px',
  background: '#17202a',
  color: '#fff',
  fontWeight: 900,
  cursor: 'pointer',
  display: 'inline-flex',
  gap: 8,
  alignItems: 'center',
} satisfies React.CSSProperties;
const errorStyle = { color: '#b91c1c', fontWeight: 800 } satisfies React.CSSProperties;
const sectionHeaderStyle = { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } satisfies React.CSSProperties;
const cardGridStyle = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 190px), 1fr))', gap: 12 } satisfies React.CSSProperties;
const cardStyle = { display: 'grid', gap: 6, border: '1px solid #e2e8f0', borderRadius: 10, padding: 14 } satisfies React.CSSProperties;
