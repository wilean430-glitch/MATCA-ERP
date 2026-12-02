import { useCallback, useEffect, useState } from 'react';
import { Check, Clock3, Edit, X } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { getManagedUsers } from '@/domain/users/usersApi';
import { supabase } from '@/lib/supabase/client';

type StoreEditRequest = {
  id: string;
  store_id: string;
  operator_id: string;
  requested_by: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  reason: string | null;
  review_notes: string | null;
  created_at: string;
  reviewed_at: string | null;
  expires_at: string | null;
  consumed_at: string | null;
  stores: { name: string; commercial_name: string | null; address: string | null } | null;
};

export function StoreEditPermissionRequestsPage() {
  const { currentOperator, currentMembership } = useAuth();
  const [requests, setRequests] = useState<StoreEditRequest[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState('');
  const [message, setMessage] = useState('');
  const [managedUsers, setManagedUsers] = useState<Record<string, unknown>[]>([]);
  const operatorId = currentOperator?.id ?? currentMembership?.operator_id ?? '';

  const loadRequests = useCallback(async () => {
    if (!operatorId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const [{ data, error }, users] = await Promise.all([
      supabase.from('store_edit_permission_requests')
      .select('id, store_id, operator_id, requested_by, status, reason, review_notes, created_at, reviewed_at, expires_at, consumed_at, stores(name, commercial_name, address)')
      .eq('operator_id', operatorId)
      .order('created_at', { ascending: false }),
      getManagedUsers().catch(() => []),
    ]);
    setManagedUsers(users as unknown as Record<string, unknown>[]);
    if (error) setMessage(error.message);
    else setRequests((data ?? []) as unknown as StoreEditRequest[]);
    setLoading(false);
  }, [operatorId]);

  useEffect(() => { void loadRequests(); }, [loadRequests]);

  async function resolveRequest(requestId: string, approve: boolean) {
    setSavingId(requestId);
    setMessage('');
    const { error } = await supabase.rpc('review_store_edit_permission_request', {
      target_request_id: requestId,
      allow_edit: approve,
      review_note: notes[requestId]?.trim() || null,
    });
    if (error) setMessage(error.message);
    else {
      setMessage(approve ? 'Permiso autorizado. El prospectista podrá hacer una edición durante las próximas 24 horas.' : 'Solicitud rechazada.');
      await loadRequests();
    }
    setSavingId('');
  }

  const pending = requests.filter((request) => request.status === 'PENDING');
  const resolved = requests.filter((request) => request.status !== 'PENDING');

  return (
    <main className="page" style={{ display: 'grid', gap: '16px' }}>
      <header className="products-page-hero">
        <div>
          <p className="section-kicker">Control de cambios</p>
          <h2>Permisos para editar tiendas</h2>
          <p className="page-description">Autoriza solicitudes puntuales de prospectistas. Cada aprobación permite una edición y vence en 24 horas.</p>
        </div>
      </header>
      {message ? <div role="status" className="prospectist-message">{message}</div> : null}
      <section style={panelStyle}>
        <h3 style={{ marginTop: 0 }}>Pendientes · {pending.length}</h3>
        {loading ? <p>Cargando solicitudes...</p> : pending.length === 0 ? <p style={{ color: '#64748b' }}>No hay solicitudes pendientes.</p> : (
          <div style={{ display: 'grid', gap: '12px' }}>
            {pending.map((request) => {
              const profile = managedUsers.find((row) => String(row.user_id ?? row.id ?? '') === request.requested_by);
              const requesterName = String(profile?.display_name ?? profile?.full_name ?? profile?.name ?? profile?.email ?? request.requested_by.slice(0, 8));
              return <RequestCard key={request.id} request={request} requesterName={requesterName} note={notes[request.id] ?? ''} saving={savingId === request.id} onNote={(value) => setNotes((current) => ({ ...current, [request.id]: value }))} onResolve={(approve) => void resolveRequest(request.id, approve)} />;
            })}
          </div>
        )}
      </section>
      <section style={panelStyle}>
        <h3 style={{ marginTop: 0 }}>Historial · {resolved.length}</h3>
        {resolved.length === 0 ? <p style={{ color: '#64748b' }}>Aún no hay permisos resueltos.</p> : (
          <div style={{ display: 'grid', gap: '9px' }}>
            {resolved.map((request) => (
              <article key={request.id} style={historyRowStyle}>
                <div><strong>{request.stores?.commercial_name || request.stores?.name || 'Tienda'}</strong><span style={{ display: 'block', color: '#64748b', fontSize: '13px' }}>{statusLabel(request)} · Solicitó {request.requested_by.slice(0, 8)} · {formatDate(request.created_at)}</span></div>
              </article>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}

function RequestCard({ request, requesterName, note, saving, onNote, onResolve }: {
  request: StoreEditRequest;
  requesterName: string;
  note: string;
  saving: boolean;
  onNote: (value: string) => void;
  onResolve: (approve: boolean) => void;
}) {
  return (
    <article style={requestCardStyle}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
        <div>
          <p style={{ margin: 0, color: '#2563eb', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '6px' }}><Edit size={16} /> Solicitud de edición</p>
          <h4 style={{ margin: '7px 0 3px', fontSize: '18px' }}>{request.stores?.commercial_name || request.stores?.name || 'Tienda'}</h4>
          <span style={{ color: '#64748b', fontSize: '13px' }}>{request.stores?.address || 'Dirección no registrada'}</span>
        </div>
        <span style={pendingBadgeStyle}><Clock3 size={15} /> Pendiente</span>
      </div>
      <p style={{ margin: '12px 0 5px', color: '#475569' }}>Prospectista: <strong>{requesterName}</strong></p>
      <p style={{ margin: '0 0 12px', color: '#64748b', fontSize: '13px' }}>Solicitó: {formatDate(request.created_at)} · {request.reason ?? 'Sin motivo adicional'}</p>
      <textarea value={note} onChange={(event) => onNote(event.target.value)} placeholder="Nota opcional para el prospectista" style={textareaStyle} />
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '10px' }}>
        <button type="button" disabled={saving} onClick={() => onResolve(true)} style={{ ...actionStyle, background: '#15803d' }}><Check size={16} /> Autorizar una edición</button>
        <button type="button" disabled={saving} onClick={() => onResolve(false)} style={{ ...actionStyle, background: '#b91c1c' }}><X size={16} /> Rechazar</button>
      </div>
    </article>
  );
}

function statusLabel(request: StoreEditRequest) {
  if (request.status === 'APPROVED') return request.consumed_at ? 'Autorización utilizada' : `Autorizado hasta ${request.expires_at ? formatDate(request.expires_at) : '24 horas'}`;
  if (request.status === 'REJECTED') return 'Rechazada';
  return 'Cancelada';
}

function formatDate(value: string) {
  return new Date(value).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' });
}

const panelStyle: React.CSSProperties = { background: '#fff', border: '1px solid #dbe3ee', borderRadius: '12px', padding: '18px' };
const requestCardStyle: React.CSSProperties = { border: '1px solid #dbe3ee', borderRadius: '10px', padding: '15px', background: '#fbfdff' };
const historyRowStyle: React.CSSProperties = { display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid #e2e8f0', padding: '10px 2px' };
const pendingBadgeStyle: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: '5px', height: 'fit-content', borderRadius: '99px', padding: '6px 10px', background: '#fff7ed', color: '#c2410c', fontWeight: 800, fontSize: '12px' };
const textareaStyle: React.CSSProperties = { width: '100%', minHeight: '66px', resize: 'vertical', border: '1px solid #cbd5e1', borderRadius: '8px', padding: '10px', font: 'inherit' };
const actionStyle: React.CSSProperties = { border: 0, borderRadius: '8px', padding: '9px 12px', color: '#fff', display: 'inline-flex', alignItems: 'center', gap: '7px', fontWeight: 800, cursor: 'pointer' };
