import { useEffect, useMemo, useState } from 'react';
import { CheckCircle, Clock, Eye, MapPin, Repeat2, Store, XCircle } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import { syncInitialOfflineData } from '@/lib/offline/initialDataSync';
import { supabase } from '@/lib/supabase/client';

type TransferStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'TRANSFERRED';

type RelatedStore = {
  id: string;
  name: string;
  commercial_name: string | null;
  address: string | null;
  reference: string | null;
  owner_operator_id: string;
};

type RelatedOperator = {
  id: string;
  name: string;
  code: string;
  type: string;
};

type StoreTransferRequest = {
  id: string;
  store_id: string;
  requesting_operator_id: string;
  owner_operator_id: string;
  requested_by: string;
  status: TransferStatus;
  reason: string | null;
  created_at: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_notes: string | null;
  stores: RelatedStore | RelatedStore[] | null;
  requesting_operator: RelatedOperator | RelatedOperator[] | null;
  owner_operator: RelatedOperator | RelatedOperator[] | null;
};

type StoreTransferAuditLog = {
  id: string;
  request_id: string | null;
  store_id: string | null;
  previous_owner_operator_id: string | null;
  new_owner_operator_id: string | null;
  actor_user_id: string | null;
  action: string;
  result: string;
  message: string | null;
  route_stores_deactivated: number;
  previous_route_id: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
  stores: RelatedStore | RelatedStore[] | null;
  previous_owner: RelatedOperator | RelatedOperator[] | null;
  new_owner: RelatedOperator | RelatedOperator[] | null;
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
  border: 'none',
  borderRadius: '10px',
  padding: '9px 12px',
  color: '#fff',
  fontWeight: 800,
  cursor: 'pointer',
} satisfies React.CSSProperties;

export function StoreTransferRequestsPage() {
  const navigate = useNavigate();
  const { currentOperator, currentMembership, user } = useAuth();
  const [requests, setRequests] = useState<StoreTransferRequest[]>([]);
  const [auditLogs, setAuditLogs] = useState<StoreTransferAuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [auditLoading, setAuditLoading] = useState(true);
  const [message, setMessage] = useState<UiMessage | null>(null);
  const [reviewNotesById, setReviewNotesById] = useState<Record<string, string>>({});

  const currentOperatorId = currentOperator?.id ?? currentMembership?.operator_id ?? '';
  const sentRequests = useMemo(
    () => requests.filter((request) => request.requesting_operator_id === currentOperatorId),
    [currentOperatorId, requests],
  );
  const receivedRequests = useMemo(
    () => requests.filter((request) => request.owner_operator_id === currentOperatorId),
    [currentOperatorId, requests],
  );

  async function loadRequests() {
    setLoading(true);
    setMessage(null);

    const { data, error } = await supabase
      .from('store_transfer_requests')
      .select(
        `
        id,
        store_id,
        requesting_operator_id,
        owner_operator_id,
        requested_by,
        status,
        reason,
        created_at,
        reviewed_by,
        reviewed_at,
        review_notes,
        stores (
          id,
          name,
          commercial_name,
          address,
          reference,
          owner_operator_id
        ),
        requesting_operator:operators!store_transfer_requests_requesting_operator_id_fkey (
          id,
          name,
          code,
          type
        ),
        owner_operator:operators!store_transfer_requests_owner_operator_id_fkey (
          id,
          name,
          code,
          type
        )
      `,
      )
      .order('created_at', { ascending: false });

    if (error) {
      setMessage(formatTransferError(error.message));
      setLoading(false);
      return;
    }

    setRequests((data ?? []) as StoreTransferRequest[]);
    setLoading(false);
  }

  async function loadAuditLogs() {
    setAuditLoading(true);

    const { data, error } = await supabase
      .from('store_transfer_audit_logs')
      .select(
        `
        id,
        request_id,
        store_id,
        previous_owner_operator_id,
        new_owner_operator_id,
        actor_user_id,
        action,
        result,
        message,
        route_stores_deactivated,
        previous_route_id,
        metadata,
        created_at,
        stores (
          id,
          name,
          commercial_name,
          address,
          reference,
          owner_operator_id
        ),
        previous_owner:operators!store_transfer_audit_logs_previous_owner_operator_id_fkey (
          id,
          name,
          code,
          type
        ),
        new_owner:operators!store_transfer_audit_logs_new_owner_operator_id_fkey (
          id,
          name,
          code,
          type
        )
      `,
      )
      .order('created_at', { ascending: false })
      .limit(50);

    if (error) {
      setAuditLogs([]);
      setAuditLoading(false);
      return;
    }

    setAuditLogs((data ?? []) as StoreTransferAuditLog[]);
    setAuditLoading(false);
  }

  useEffect(() => {
    void loadRequests();
    void loadAuditLogs();
  }, [currentOperatorId]);

  async function reviewRequest(id: string, action: 'transfer' | 'reject' | 'cancel') {
    if (action === 'transfer' && !navigator.onLine) {
      setMessage({
        title: 'Necesitas conexion',
        detail: 'Para transferir una tienda se requiere internet, porque el cambio debe quedar guardado en la base central.',
      });
      return;
    }

    const rpcName =
      action === 'transfer'
        ? 'approve_and_transfer_store_request'
        : action === 'reject'
          ? 'reject_store_transfer_request'
          : 'cancel_store_transfer_request';

    const { error } = await supabase.rpc(rpcName, {
      request_id: id,
      review_notes: reviewNotesById[id] || null,
    });

    if (error) {
      setMessage(formatTransferError(error.message));
      return;
    }

    if (action === 'transfer' && user?.id) {
      await syncInitialOfflineData(user.id);
    }

    setMessage({
      title: action === 'transfer' ? 'Solicitud aprobada' : action === 'reject' ? 'Solicitud rechazada' : 'Solicitud cancelada',
      detail: action === 'transfer' ? 'La tienda fue transferida correctamente.' : 'El cambio quedo registrado.',
    });
    await loadRequests();
    await loadAuditLogs();
  }

  return (
    <div className="page">
      <p className="section-kicker">MULTIOPERADOR</p>
      <h2>Solicitudes de cesion</h2>
      <p className="page-description">Revisa solicitudes de tiendas detectadas como posibles duplicados y audita transferencias reales entre operadores.</p>

      {message && (
        <section style={{ ...cardStyle, borderColor: '#bfdbfe', marginBottom: '16px', color: '#1d4ed8' }}>
          <strong style={{ display: 'block', fontSize: '18px' }}>{message.title}</strong>
          <p style={{ margin: '6px 0 0', color: '#334155' }}>{message.detail}</p>
          {message.technical ? <p style={{ margin: '8px 0 0', color: '#64748b', fontSize: '13px' }}>Detalle tecnico: {message.technical}</p> : null}
        </section>
      )}

      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '12px', marginBottom: '16px' }}>
        <Metric label="Enviadas" value={sentRequests.length} />
        <Metric label="Recibidas" value={receivedRequests.length} />
        <Metric label="Pendientes" value={requests.filter((request) => request.status === 'PENDING').length} />
        <Metric label="Transferidas" value={requests.filter((request) => request.status === 'TRANSFERRED').length} />
      </section>

      {loading ? (
        <p>Cargando solicitudes...</p>
      ) : (
        <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))', gap: '16px' }}>
          <RequestColumn
            title="Recibidas"
            emptyText="No tienes solicitudes recibidas."
            requests={receivedRequests}
            currentOperatorId={currentOperatorId}
            reviewNotesById={reviewNotesById}
            setReviewNotesById={setReviewNotesById}
            onReview={reviewRequest}
          />
          <RequestColumn
            title="Enviadas"
            emptyText="No tienes solicitudes enviadas."
            requests={sentRequests}
            currentOperatorId={currentOperatorId}
            reviewNotesById={reviewNotesById}
            setReviewNotesById={setReviewNotesById}
            onReview={reviewRequest}
          />
        </section>
      )}

      <section style={{ ...cardStyle, marginTop: '16px' }}>
        <h3 style={{ marginTop: 0 }}>Auditoria de cesiones</h3>
        <p style={{ color: '#64748b', marginTop: 0 }}>Historial visible solo para operadores relacionados con cada transferencia.</p>
        {auditLoading && <p>Cargando auditoria...</p>}
        {!auditLoading && auditLogs.length === 0 && <p style={{ color: '#64748b' }}>No hay eventos de transferencia visibles.</p>}
        {!auditLoading && auditLogs.length > 0 && (
          <div style={{ display: 'grid', gap: '10px' }}>
            {auditLogs.map((log) => (
              <AuditLogCard key={log.id} log={log} onNavigate={navigate} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function formatTransferError(rawMessage: string): UiMessage {
  if (rawMessage.includes('store_transfer_requests') || rawMessage.includes('store_transfer_audit_logs')) {
    return {
      title: 'Modulo de cesiones pendiente de activar',
      detail: 'La pantalla ya existe, pero la base de datos todavia no tiene lista la tabla que guarda las solicitudes de cesion. Por eso no puede mostrar informacion real aun.',
      technical: rawMessage,
    };
  }

  if (rawMessage.includes('schema cache')) {
    return {
      title: 'La base de datos todavia no reconoce este modulo',
      detail: 'Esto suele pasar cuando falta aplicar una actualizacion de base de datos o cuando Supabase aun no refresca sus cambios.',
      technical: rawMessage,
    };
  }

  return {
    title: 'No se pudo cargar la informacion',
    detail: 'Intenta actualizar la pagina. Si vuelve a pasar, conviene revisar la conexion o la configuracion de base de datos.',
    technical: rawMessage,
  };
}

function RequestColumn({
  title,
  emptyText,
  requests,
  currentOperatorId,
  reviewNotesById,
  setReviewNotesById,
  onReview,
}: {
  title: string;
  emptyText: string;
  requests: StoreTransferRequest[];
  currentOperatorId: string;
  reviewNotesById: Record<string, string>;
  setReviewNotesById: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  onReview: (id: string, action: 'transfer' | 'reject' | 'cancel') => Promise<void>;
}) {
  return (
    <section style={cardStyle}>
      <h3 style={{ marginTop: 0 }}>{title}</h3>
      {requests.length === 0 && <p style={{ color: '#64748b' }}>{emptyText}</p>}
      <div style={{ display: 'grid', gap: '12px' }}>
        {requests.map((request) => (
          <RequestCard
            key={request.id}
            request={request}
            currentOperatorId={currentOperatorId}
            reviewNotes={reviewNotesById[request.id] ?? ''}
            onNotesChange={(value) => setReviewNotesById((current) => ({ ...current, [request.id]: value }))}
            onReview={onReview}
          />
        ))}
      </div>
    </section>
  );
}

function RequestCard({
  request,
  currentOperatorId,
  reviewNotes,
  onNotesChange,
  onReview,
}: {
  request: StoreTransferRequest;
  currentOperatorId: string;
  reviewNotes: string;
  onNotesChange: (value: string) => void;
  onReview: (id: string, action: 'transfer' | 'reject' | 'cancel') => Promise<void>;
}) {
  const store = normalizeRelation(request.stores);
  const requestingOperator = normalizeRelation(request.requesting_operator);
  const ownerOperator = normalizeRelation(request.owner_operator);
  const isOwner = request.owner_operator_id === currentOperatorId;
  const isRequester = request.requesting_operator_id === currentOperatorId;
  const isPending = request.status === 'PENDING';

  return (
    <article style={{ border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px', background: '#f8fafc' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px' }}>
        <div>
          <strong style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
            <Store size={17} />
            {store?.commercial_name || store?.name || 'Tienda no disponible'}
          </strong>
          <p style={{ margin: '5px 0 0', color: '#64748b' }}>{store?.address || 'Direccion no disponible'}</p>
          <p style={{ margin: '3px 0 0', color: '#64748b' }}>{store?.reference || 'Sin referencia'}</p>
        </div>
        <StatusBadge status={request.status} />
      </div>

      <div style={{ display: 'grid', gap: '6px', marginTop: '12px', color: '#475569', fontSize: '14px' }}>
        <span>Solicita: <strong>{requestingOperator?.name ?? request.requesting_operator_id}</strong></span>
        <span>Dueno al solicitar: <strong>{ownerOperator?.name ?? request.owner_operator_id}</strong></span>
        <span>Creada: {formatDate(request.created_at)}</span>
        {request.reviewed_at && <span>Revisada: {formatDate(request.reviewed_at)}</span>}
      </div>

      {request.reason && <p style={{ margin: '12px 0 0', color: '#334155' }}>{request.reason}</p>}
      {request.review_notes && <p style={{ margin: '10px 0 0', color: '#334155' }}>Notas: {request.review_notes}</p>}

      {isPending && (
        <div style={{ marginTop: '12px', display: 'grid', gap: '10px' }}>
          <textarea
            value={reviewNotes}
            onChange={(event) => onNotesChange(event.target.value)}
            placeholder={isOwner ? 'Notas de aprobacion o rechazo' : 'Notas de cancelacion'}
            style={{ width: '100%', minHeight: '72px', border: '1px solid #cbd5e1', borderRadius: '10px', padding: '10px' }}
          />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            {isOwner && (
              <>
                <button type="button" onClick={() => void onReview(request.id, 'transfer')} style={{ ...buttonStyle, background: '#16a34a' }}>
                  Aprobar y transferir
                </button>
                <button type="button" onClick={() => void onReview(request.id, 'reject')} style={{ ...buttonStyle, background: '#dc2626' }}>
                  Rechazar
                </button>
              </>
            )}
            {isRequester && (
              <button type="button" onClick={() => void onReview(request.id, 'cancel')} style={{ ...buttonStyle, background: '#64748b' }}>
                Cancelar solicitud
              </button>
            )}
          </div>
        </div>
      )}
    </article>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <div style={cardStyle}>
      <p style={{ margin: 0, color: '#64748b' }}>{label}</p>
      <strong style={{ fontSize: '26px' }}>{value}</strong>
    </div>
  );
}

function AuditLogCard({ log, onNavigate }: { log: StoreTransferAuditLog; onNavigate: (path: string) => void }) {
  const store = normalizeRelation(log.stores);
  const previousOwner = normalizeRelation(log.previous_owner);
  const newOwner = normalizeRelation(log.new_owner);

  return (
    <article style={{ border: '1px solid #e2e8f0', borderRadius: '10px', padding: '12px', background: '#f8fafc' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
        <div>
          <strong>{store?.commercial_name || store?.name || log.store_id || 'Tienda no disponible'}</strong>
          <p style={{ margin: '4px 0 0', color: '#64748b' }}>
            {previousOwner?.name ?? log.previous_owner_operator_id ?? 'Operador anterior'} -&gt; {newOwner?.name ?? log.new_owner_operator_id ?? 'Operador nuevo'}
          </p>
        </div>
        <span style={{ color: log.result === 'SUCCESS' ? '#166534' : '#92400e', fontWeight: 900 }}>{log.result}</span>
      </div>
      <div style={{ display: 'grid', gap: '4px', marginTop: '10px', color: '#475569', fontSize: '14px' }}>
        <span>Accion: <strong>{log.action}</strong></span>
        <span>Fecha: {formatDate(log.created_at)}</span>
        <span>Usuario revisor: {log.actor_user_id ?? 'No disponible'}</span>
        <span>Rutas desvinculadas: {log.route_stores_deactivated}</span>
        {log.message && <span>Resultado: {log.message}</span>}
      </div>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '10px' }}>
        {log.store_id && (
          <button type="button" onClick={() => onNavigate(`/tiendas?storeId=${log.store_id}`)} style={{ ...buttonStyle, background: '#2563eb', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <Eye size={15} />
            Ver tienda
          </button>
        )}
        <button type="button" onClick={() => onNavigate('/mapa-comercial')} style={{ ...buttonStyle, background: '#0f766e', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
          <MapPin size={15} />
          Ir al mapa
        </button>
      </div>
    </article>
  );
}

function StatusBadge({ status }: { status: TransferStatus }) {
  const config = {
    PENDING: { label: 'Pendiente', color: '#92400e', background: '#fef3c7', icon: Clock },
    APPROVED: { label: 'Aprobada', color: '#166534', background: '#dcfce7', icon: CheckCircle },
    REJECTED: { label: 'Rechazada', color: '#991b1b', background: '#fee2e2', icon: XCircle },
    CANCELLED: { label: 'Cancelada', color: '#475569', background: '#e2e8f0', icon: XCircle },
    TRANSFERRED: { label: 'Transferida', color: '#075985', background: '#e0f2fe', icon: Repeat2 },
  }[status];
  const Icon = config.icon;

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', borderRadius: '999px', padding: '5px 9px', color: config.color, background: config.background, fontWeight: 900, fontSize: '12px' }}>
      <Icon size={14} />
      {config.label}
    </span>
  );
}

function normalizeRelation<T>(value: T | T[] | null): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('es-MX');
}
