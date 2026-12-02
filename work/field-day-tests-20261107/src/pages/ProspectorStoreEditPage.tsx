import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, Save } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import { supabase } from '@/lib/supabase/client';

type StoreDraft = { name: string; commercial_name: string; responsible: string; phone: string; address: string; reference: string; latitude: string; longitude: string };
const emptyDraft: StoreDraft = { name: '', commercial_name: '', responsible: '', phone: '', address: '', reference: '', latitude: '', longitude: '' };

export function ProspectorStoreEditPage() {
  const { storeId = '' } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [draft, setDraft] = useState(emptyDraft);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!user?.id || !storeId) return;
      setLoading(true);
      const { data: permission, error: permissionError } = await supabase.from('store_edit_permission_requests')
        .select('id, expires_at, consumed_at')
        .eq('store_id', storeId)
        .eq('requested_by', user.id)
        .eq('status', 'APPROVED')
        .is('consumed_at', null)
        .gt('expires_at', new Date().toISOString())
        .order('reviewed_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (cancelled) return;
      if (permissionError || !permission) {
        setMessage('No hay una autorización vigente para editar esta tienda. Solicita permiso desde el mapa comercial.');
        setLoading(false);
        return;
      }

      const { data: store, error } = await supabase.from('stores')
        .select('id, name, commercial_name, responsible, phone, address, reference')
        .eq('id', storeId)
        .maybeSingle();
      if (cancelled) return;
      if (error || !store) {
        setMessage(error?.message ?? 'No se encontró la tienda.');
        setLoading(false);
        return;
      }
      const { data: location } = await supabase.from('store_locations')
        .select('latitude, longitude')
        .eq('store_id', storeId)
        .eq('is_primary', true)
        .limit(1)
        .maybeSingle();
      if (cancelled) return;
      setDraft({
        name: store.name ?? '', commercial_name: store.commercial_name ?? '', responsible: store.responsible ?? '',
        phone: store.phone ?? '', address: store.address ?? '', reference: store.reference ?? '',
        latitude: location?.latitude == null ? '' : String(location.latitude),
        longitude: location?.longitude == null ? '' : String(location.longitude),
      });
      setLoading(false);
    }
    void load();
    return () => { cancelled = true; };
  }, [storeId, user?.id]);

  async function save(event: FormEvent) {
    event.preventDefault();
    const latitude = draft.latitude.trim() ? Number(draft.latitude) : null;
    const longitude = draft.longitude.trim() ? Number(draft.longitude) : null;
    if (!draft.name.trim() || !draft.commercial_name.trim()) {
      setMessage('Completa el nombre de la tienda y su nombre comercial.');
      return;
    }
    if ((latitude === null) !== (longitude === null) || (latitude !== null && (!Number.isFinite(latitude) || !Number.isFinite(longitude)))) {
      setMessage('Captura ambas coordenadas GPS o deja las dos vacías.');
      return;
    }
    setSaving(true);
    setMessage('');
    const { error } = await supabase.rpc('update_store_with_permission', {
      target_store_id: storeId,
      store_changes: {
        name: draft.name.trim(), commercial_name: draft.commercial_name.trim(),
        responsible: draft.responsible, phone: draft.phone, address: draft.address, reference: draft.reference,
      },
      target_latitude: latitude,
      target_longitude: longitude,
    });
    setSaving(false);
    if (error) {
      setMessage(error.message);
      return;
    }
    navigate('/mapa-comercial', { replace: true, state: { notice: 'Cambios guardados. La autorización de edición ya fue utilizada.' } });
  }

  function update(field: keyof StoreDraft, value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
  }

  return (
    <main className="page" style={{ maxWidth: '800px', margin: '0 auto', display: 'grid', gap: '16px' }}>
      <header className="products-page-hero">
        <div><p className="section-kicker">Edición autorizada</p><h2>Actualizar tienda</h2><p className="page-description">Este permiso se usa al guardar y no puede reutilizarse.</p></div>
      </header>
      {message ? <div role="status" className="prospectist-message">{message}</div> : null}
      {loading ? <section style={panelStyle}>Validando autorización...</section> : !message ? (
        <form onSubmit={(event) => void save(event)} style={panelStyle}>
          <div style={formGridStyle}>
            <Field label="Nombre" value={draft.name} onChange={(value) => update('name', value)} />
            <Field label="Nombre comercial" value={draft.commercial_name} onChange={(value) => update('commercial_name', value)} />
            <Field label="Responsable" value={draft.responsible} onChange={(value) => update('responsible', value)} />
            <Field label="Teléfono" value={draft.phone} onChange={(value) => update('phone', value)} />
            <Field label="Dirección" value={draft.address} onChange={(value) => update('address', value)} full />
            <Field label="Referencia" value={draft.reference} onChange={(value) => update('reference', value)} full />
            <Field label="Latitud GPS" value={draft.latitude} onChange={(value) => update('latitude', value)} />
            <Field label="Longitud GPS" value={draft.longitude} onChange={(value) => update('longitude', value)} />
          </div>
          <div style={{ display: 'flex', gap: '9px', flexWrap: 'wrap', marginTop: '16px' }}>
            <button type="submit" disabled={saving} style={{ ...buttonStyle, background: '#2563eb' }}><Save size={17} /> {saving ? 'Guardando...' : 'Guardar cambios'}</button>
            <button type="button" onClick={() => navigate('/mapa-comercial')} style={{ ...buttonStyle, color: '#334155', background: '#fff', border: '1px solid #cbd5e1' }}><ArrowLeft size={17} /> Volver al mapa</button>
          </div>
        </form>
      ) : (
        <button type="button" onClick={() => navigate('/mapa-comercial')} style={{ ...buttonStyle, color: '#334155', background: '#fff', border: '1px solid #cbd5e1', justifySelf: 'start' }}><ArrowLeft size={17} /> Volver al mapa</button>
      )}
    </main>
  );
}

function Field({ label, value, onChange, full = false }: { label: string; value: string; onChange: (value: string) => void; full?: boolean }) {
  return <label style={{ display: 'grid', gap: '6px', gridColumn: full ? '1 / -1' : undefined }}><span>{label}</span><input value={value} onChange={(event) => onChange(event.target.value)} style={inputStyle} /></label>;
}

const panelStyle: React.CSSProperties = { background: '#fff', border: '1px solid #dbe3ee', borderRadius: '12px', padding: '18px' };
const formGridStyle: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 230px), 1fr))', gap: '13px' };
const inputStyle: React.CSSProperties = { width: '100%', minHeight: '44px', border: '1px solid #cbd5e1', borderRadius: '8px', padding: '10px 12px', font: 'inherit' };
const buttonStyle: React.CSSProperties = { minHeight: '42px', display: 'inline-flex', alignItems: 'center', gap: '7px', border: '0', borderRadius: '8px', padding: '10px 14px', color: '#fff', font: 'inherit', fontWeight: 800, cursor: 'pointer' };
