import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import { ProspectCreateSchema } from '@/domain/prospects/types';
import { addDaysIso, buildProspectDuplicateMatches } from '@/features/prospector/prospectingFlow';
import { getCurrentPosition } from '@/lib/gps/location';
import { offlineDb } from '@/lib/offline/db';
import {
  cacheRemoteProspectFollowups,
  cacheRemoteProspects,
  getCachedFollowupsByProspectId,
  getCachedProspectFollowups,
  getCachedProspects,
  saveLocalProspect,
  saveLocalProspectFollowup,
} from '@/lib/offline/localProspectRepository';
import { supabase } from '@/lib/supabase/client';

type WorkspaceMode = 'dashboard' | 'new' | 'detail' | 'followups' | 'history';

type Props = {
  mode: WorkspaceMode;
};

type ProspectRow = Record<string, unknown> & {
  id?: string;
  local_id?: string;
  commercial_name?: string;
  responsible?: string | null;
  phone?: string | null;
  address?: string | null;
  reference?: string | null;
  notes?: string | null;
  status?: string;
  store_id?: string | null;
  first_sale_id?: string | null;
  first_sale_at?: string | null;
  first_visit_at?: string | null;
  follow_up_due_at?: string | null;
  second_visit_at?: string | null;
  duplicate_flag?: boolean;
  duplicate_reason?: string | null;
  latitude?: number | null;
  longitude?: number | null;
};

type FollowupRow = Record<string, unknown> & {
  id?: string;
  local_id?: string;
  prospect_id?: string;
  assigned_user_id?: string;
  due_at?: string;
  status?: string;
  observations?: string | null;
  rescheduled_for?: string | null;
};

type ProspectFormState = {
  commercial_name: string;
  responsible: string;
  phone: string;
  address: string;
  reference: string;
  notes: string;
};

const emptyForm: ProspectFormState = {
  commercial_name: '',
  responsible: '',
  phone: '',
  address: '',
  reference: '',
  notes: '',
};

const DEFAULT_SECOND_VISIT_DAYS = 7;

export function ProspectorWorkspacePage({ mode }: Props) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const params = useParams();
  const prospectId = params.id ?? '';

  const [prospects, setProspects] = useState<ProspectRow[]>([]);
  const [followups, setFollowups] = useState<FollowupRow[]>([]);
  const [stores, setStores] = useState<Record<string, unknown>[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [form, setForm] = useState<ProspectFormState>(emptyForm);
  const [duplicateMatches, setDuplicateMatches] = useState<Array<{ reason: string; label: string; distanceMeters?: number | null }>>([]);
  const [selectedFollowupId, setSelectedFollowupId] = useState('');
  const [followupNotes, setFollowupNotes] = useState('');
  const [lostReason, setLostReason] = useState('');

  const selectedProspect = useMemo(
    () => prospects.find((prospect) => getProspectId(prospect) === prospectId) ?? null,
    [prospects, prospectId],
  );

  const activeProspects = useMemo(
    () => prospects.filter((prospect) => !['PERDIDO', 'CONSOLIDADO'].includes(String(prospect.status ?? 'DETECTADO'))),
    [prospects],
  );

  const pendingFollowups = useMemo(
    () => followups.filter((followup) => String(followup.status ?? '') === 'PENDIENTE'),
    [followups],
  );

  const overdueFollowups = useMemo(
    () => pendingFollowups.filter((followup) => {
      const dueAt = parseDateMs(followup.due_at);
      return dueAt !== null && dueAt < Date.now();
    }),
    [pendingFollowups],
  );

  const upcomingFollowups = useMemo(
    () => pendingFollowups.filter((followup) => {
      const dueAt = parseDateMs(followup.due_at);
      return dueAt !== null && dueAt >= Date.now();
    }),
    [pendingFollowups],
  );

  const groupedFollowups = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    return {
      hoy: pendingFollowups.filter((followup) => String(followup.due_at ?? '').slice(0, 10) === today),
      proximos: upcomingFollowups.filter((followup) => String(followup.due_at ?? '').slice(0, 10) !== today),
      vencidos: overdueFollowups,
      reprogramados: followups.filter((followup) => String(followup.status ?? '') === 'REPROGRAMADO'),
    };
  }, [followups, overdueFollowups, pendingFollowups, upcomingFollowups]);

  const metrics = useMemo(
    () => ({
      activos: activeProspects.length,
      primerasVisitasPendientes: prospects.filter((prospect) => String(prospect.status ?? '') === 'DETECTADO').length,
      primerasVentas: prospects.filter((prospect) => Boolean(prospect.first_sale_id)).length,
      seguimientosPendientes: pendingFollowups.length,
      proximos: upcomingFollowups.length,
      vencidos: overdueFollowups.length,
      perdidos: prospects.filter((prospect) => String(prospect.status ?? '') === 'PERDIDO').length,
      consolidados: prospects.filter((prospect) => String(prospect.status ?? '') === 'CONSOLIDADO').length,
    }),
    [activeProspects.length, followups.length, overdueFollowups.length, pendingFollowups.length, prospects, upcomingFollowups.length],
  );

  const currentDetailFollowups = useMemo(
    () => followups.filter((followup) => String(followup.prospect_id ?? '') === getProspectId(selectedProspect)),
    [followups, selectedProspect],
  );

  useEffect(() => {
    void loadWorkspace();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, mode, prospectId]);

  async function loadWorkspace() {
    if (!user?.id) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setMessage('');

    try {
      await refreshRemoteData(user.id);
      const [cachedProspects, cachedFollowups, cachedStores] = await Promise.all([
        getCachedProspects().catch(() => []),
        getCachedProspectFollowups().catch(() => []),
        offlineDb.stores.toArray().catch(() => []),
      ]);

      const prospectRows = (cachedProspects ?? []) as ProspectRow[];
      setProspects(prospectRows);
      setFollowups((cachedFollowups ?? []) as FollowupRow[]);
      setStores((cachedStores ?? []) as Record<string, unknown>[]);

      const refreshedSelectedProspect = prospectRows.find((prospect) => getProspectId(prospect) === prospectId) ?? null;
      if (refreshedSelectedProspect) {
        await ensureProspectSaleLink(refreshedSelectedProspect);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No fue posible cargar Prospectista');
    } finally {
      setLoading(false);
    }
  }

  async function refreshRemoteData(userId: string) {
    if (!navigator.onLine) return;

    try {
      const [prospectsResult, followupsResult, storesResult] = await Promise.all([
        supabase.from('prospects').select('*').eq('prospectist_user_id', userId).order('updated_at', { ascending: false }),
        supabase.from('prospect_followups').select('*').eq('assigned_user_id', userId).order('due_at', { ascending: false }),
        supabase.from('stores').select('*, store_locations(*)').order('name'),
      ]);

      if (prospectsResult.data) await cacheRemoteProspects(prospectsResult.data as Record<string, unknown>[]);
      if (followupsResult.data) await cacheRemoteProspectFollowups(followupsResult.data as Record<string, unknown>[]);
      if (storesResult.data) await cacheStoresLocally(storesResult.data as Record<string, unknown>[]);
    } catch {
      // Keep local cache as source when remote fetch is unavailable.
    }
  }

  async function cacheStoresLocally(rows: Record<string, unknown>[]) {
    const now = new Date().toISOString();
    await offlineDb.stores.bulkPut(
      rows
        .filter((row) => row.id)
        .map((row) => ({
          ...row,
          local_id: String(row.id),
          remote_id: String(row.id),
          sync_status: 'synced' as const,
          created_offline_at: String(row.created_at ?? now),
          updated_offline_at: now,
        })),
    );
  }

  async function handleSubmitNewProspect(forceSave: boolean) {
    if (!user?.id) return;

    setSaving(true);
    try {
      let capturedGps: { latitude: number; longitude: number } | null = null;
      try {
        capturedGps = await getCurrentPosition();
      } catch {
        capturedGps = null;
      }

      const parsed = ProspectCreateSchema.parse({
        prospectist_user_id: user.id,
        commercial_name: form.commercial_name,
        responsible: form.responsible || null,
        phone: form.phone || null,
        address: form.address || null,
        reference: form.reference || null,
        notes: form.notes || null,
        latitude: capturedGps?.latitude ?? null,
        longitude: capturedGps?.longitude ?? null,
        duplicate_flag: false,
      });

      const duplicateMatchesFound = buildProspectDuplicateMatches({
        prospect: parsed,
        prospects,
        stores,
      });

      if (duplicateMatchesFound.length > 0 && !forceSave) {
        setDuplicateMatches(duplicateMatchesFound);
        setMessage('Posible tienda existente. Revisa y confirma si deseas continuar.');
        return;
      }

      const saved = await saveLocalProspect({
        ...parsed,
        status: duplicateMatchesFound.length > 0 ? 'REQUIERE_REVISION' : 'DETECTADO',
        detected_at: new Date().toISOString(),
        duplicate_flag: duplicateMatchesFound.length > 0,
        duplicate_reason: duplicateMatchesFound.map((match) => `${match.reason}: ${match.label}`).join(' | ') || null,
      });

      setForm(emptyForm);
      setDuplicateMatches([]);
      setMessage('Prospecto guardado correctamente.');
      navigate(`/prospectos/${String(saved.id ?? saved.local_id)}`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No fue posible guardar el prospecto');
    } finally {
      setSaving(false);
    }
  }

  async function handleRegisterFirstVisit(prospect: ProspectRow) {
    setSaving(true);
    try {
      let gps: { latitude: number; longitude: number } | null = null;
      try {
        gps = await getCurrentPosition();
      } catch {
        gps = null;
      }

      await saveLocalProspect({
        ...prospect,
        first_visit_at: new Date().toISOString(),
        status: String(prospect.status ?? '') === 'REQUIERE_REVISION' ? 'REQUIERE_REVISION' : 'PRIMERA_VISITA',
        latitude: gps?.latitude ?? prospect.latitude ?? null,
        longitude: gps?.longitude ?? prospect.longitude ?? null,
      });
      await loadWorkspace();
    } finally {
      setSaving(false);
    }
  }

  async function handleOpenFirstSale(prospect: ProspectRow) {
    if (!user?.id) return;

    setSaving(true);
    try {
      const storeId = prospect.store_id ? String(prospect.store_id) : await createStoreFromProspect(prospect);
      if (!storeId) {
        setMessage('No fue posible preparar la tienda para venta.');
        return;
      }

      await saveLocalProspect({
        ...prospect,
        store_id: storeId,
        status: prospect.first_sale_id ? prospect.status : 'EN_SEGUIMIENTO',
      });

      navigate(`/visit/${storeId}?returnTo=/prospectos/${getProspectId(prospect)}&prospectId=${getProspectId(prospect)}`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No fue posible abrir la venta');
    } finally {
      setSaving(false);
    }
  }

  async function createStoreFromProspect(prospect: ProspectRow) {
    if (!navigator.onLine) {
      throw new Error('Debes estar en linea para convertir el prospecto en tienda.');
    }

    const fallbackName = String(prospect.commercial_name ?? 'Prospecto');
    const code = `PR-${getProspectId(prospect).slice(0, 8).toUpperCase()}`;
    const { data, error } = await supabase
      .from('stores')
      .insert({
        code,
        name: fallbackName,
        commercial_name: fallbackName,
        legal_name: fallbackName,
        responsible: prospect.responsible ?? null,
        phone: prospect.phone ?? null,
        address: prospect.address ?? null,
        reference: prospect.reference ?? null,
        operative_status: 'activa',
        priority: 3,
      })
      .select('*')
      .single();

    if (error) throw error;
    if (!data?.id) throw new Error('No fue posible crear la tienda.');

    if (prospect.latitude !== null && prospect.latitude !== undefined && prospect.longitude !== null && prospect.longitude !== undefined) {
      await supabase.from('store_locations').insert({
        store_id: data.id,
        latitude: prospect.latitude,
        longitude: prospect.longitude,
        address: prospect.address ?? null,
        reference: prospect.reference ?? null,
        is_primary: true,
      });
    }

    await offlineDb.stores.put({
      ...data,
      local_id: String(data.id),
      remote_id: String(data.id),
      sync_status: 'synced',
      created_offline_at: new Date().toISOString(),
      updated_offline_at: new Date().toISOString(),
    } as any);

    return String(data.id);
  }

  async function ensureProspectSaleLink(prospect: ProspectRow) {
    if (!prospect.store_id || prospect.first_sale_id) return;

    const id = getProspectId(prospect);
    const localSales = await offlineDb.sales.where('prospect_id').equals(id).toArray().catch(() => []);

    let remoteSales: Record<string, unknown>[] = [];
    if (navigator.onLine) {
      const { data } = await supabase.from('sales').select('*').eq('prospect_id', id).order('created_at', { ascending: true });
      remoteSales = (data ?? []) as Record<string, unknown>[];
    }

    const candidateSale = [...remoteSales, ...localSales]
      .sort((left, right) => String(left.created_at ?? '').localeCompare(String(right.created_at ?? '')))[0] ?? null;

    if (!candidateSale) return;

    const firstSaleId = String(candidateSale.id ?? candidateSale.local_id ?? '');
    const firstSaleAt = String(candidateSale.sold_at ?? candidateSale.created_at ?? new Date().toISOString());

    await saveLocalProspect({
      ...prospect,
      first_sale_id: firstSaleId,
      first_sale_at: firstSaleAt,
      follow_up_due_at: addDaysIso(firstSaleAt, DEFAULT_SECOND_VISIT_DAYS),
      status: 'EN_SEGUIMIENTO',
    });

    const existing = await getCachedFollowupsByProspectId(id);
    if (!existing.some((item) => String(item.status ?? '') === 'PENDIENTE')) {
      await saveLocalProspectFollowup({
        prospect_id: id,
        assigned_user_id: user?.id,
        due_at: addDaysIso(firstSaleAt, DEFAULT_SECOND_VISIT_DAYS),
        status: 'PENDIENTE',
        observations: 'Seguimiento automatico posterior a primera venta.',
      });
    }
  }

  async function handleFollowupAction(followup: FollowupRow, nextStatus: 'REALIZADO' | 'REPROGRAMADO' | 'CANCELADO') {
    setSaving(true);
    try {
      const prospect = prospects.find((item) => getProspectId(item) === String(followup.prospect_id ?? ''));
      await saveLocalProspectFollowup({
        ...followup,
        status: nextStatus,
        observations: followupNotes || followup.observations || null,
        rescheduled_for: nextStatus === 'REPROGRAMADO' ? addDaysIso(String(followup.due_at ?? new Date().toISOString()), DEFAULT_SECOND_VISIT_DAYS) : followup.rescheduled_for ?? null,
      });

      if (nextStatus === 'REALIZADO' && prospect) {
        await saveLocalProspect({
          ...prospect,
          second_visit_at: new Date().toISOString(),
          status: prospect.store_id ? 'CONSOLIDADO' : 'SEGUNDA_VISITA_REALIZADA',
        });
      }

      setFollowupNotes('');
      await loadWorkspace();
    } finally {
      setSaving(false);
    }
  }

  async function handleMarkLost(prospect: ProspectRow) {
    setSaving(true);
    try {
      await saveLocalProspect({
        ...prospect,
        status: 'PERDIDO',
        lost_reason: lostReason.trim() || 'No especificado',
      });
      setLostReason('');
      await loadWorkspace();
    } finally {
      setSaving(false);
    }
  }

  const selectedFollowup = followups.find((item) => getFollowupId(item) === selectedFollowupId) ?? null;

  return (
    <div style={pageStyle}>
      <div style={shellStyle}>
        <header style={heroStyle}>
          <div style={{ display: 'grid', gap: '10px' }}>
            <p style={kickerStyle}>Prospectista V1</p>
            <h1 style={{ margin: 0, fontSize: '32px', lineHeight: 1.05 }}>Nucleo Prospectista</h1>
            <p style={{ margin: 0, maxWidth: '760px', color: '#4b5563' }}>
              Deteccion, primera visita, primera venta real y seguimiento automatico sobre tiendas y productos existentes.
            </p>
            {message ? <div style={messageStyle}>{message}</div> : null}
          </div>
          <div style={heroStatsStyle}>
            <Metric title="Activos" value={metrics.activos} />
            <Metric title="1ras visitas" value={metrics.primerasVisitasPendientes} />
            <Metric title="1ras ventas" value={metrics.primerasVentas} />
            <Metric title="Seguimientos" value={metrics.seguimientosPendientes} />
          </div>
        </header>

        {loading ? <section style={panelStyle}>Cargando Prospectista...</section> : null}

        {mode === 'dashboard' && !loading ? (
          <section style={gridStyle}>
            <Panel title="Accesos rapidos">
              <ActionRow>
                <ActionButton onClick={() => navigate('/prospectos/nuevo')}>Nuevo prospecto</ActionButton>
                <ActionButton onClick={() => navigate('/prospectos/seguimientos')}>Seguimientos</ActionButton>
                <ActionButton onClick={() => navigate('/prospectos/historial')}>Historial</ActionButton>
                <ActionButton onClick={() => navigate('/sync')}>Sync</ActionButton>
              </ActionRow>
            </Panel>

            <Panel title="Prospectos activos">
              <ItemList
                items={activeProspects.slice(0, 8).map((prospect) => ({
                  key: getProspectId(prospect),
                  title: String(prospect.commercial_name ?? 'Prospecto'),
                  subtitle: [prospect.phone, prospect.address].filter(Boolean).join(' · '),
                  badge: String(prospect.status ?? 'DETECTADO'),
                  onClick: () => navigate(`/prospectos/${getProspectId(prospect)}`),
                }))}
                emptyText="No hay prospectos activos todavia."
              />
            </Panel>

            <Panel title="Seguimientos pendientes">
              <ItemList
                items={pendingFollowups.slice(0, 8).map((followup) => {
                  const prospect = prospects.find((item) => getProspectId(item) === String(followup.prospect_id ?? ''));
                  return {
                    key: getFollowupId(followup),
                    title: String(prospect?.commercial_name ?? 'Prospecto'),
                    subtitle: `Vence ${formatDate(followup.due_at)}`,
                    badge: String(followup.status ?? 'PENDIENTE'),
                    onClick: () => navigate(`/prospectos/${String(followup.prospect_id ?? '')}`),
                  };
                })}
                emptyText="No hay seguimientos pendientes."
              />
            </Panel>

            <Panel title="Estados">
              <div style={summaryGridStyle}>
                <SmallStat label="Vencidos" value={metrics.vencidos} />
                <SmallStat label="Proximos" value={metrics.proximos} />
                <SmallStat label="Perdidos" value={metrics.perdidos} />
                <SmallStat label="Consolidados" value={metrics.consolidados} />
                <SmallStat label="Meta semanal" value="Pendiente" />
              </div>
            </Panel>
          </section>
        ) : null}

        {mode === 'new' && !loading ? (
          <section style={panelStyle}>
            <p style={kickerStyle}>Nuevo prospecto</p>
            <h2 style={{ marginTop: 0 }}>Alta rapida</h2>

            <div style={formGridStyle}>
              <Field label="Nombre comercial" value={form.commercial_name} onChange={(value) => setForm((current) => ({ ...current, commercial_name: value }))} />
              <Field label="Responsable" value={form.responsible} onChange={(value) => setForm((current) => ({ ...current, responsible: value }))} />
              <Field label="Telefono" value={form.phone} onChange={(value) => setForm((current) => ({ ...current, phone: value }))} />
              <Field label="Direccion" value={form.address} onChange={(value) => setForm((current) => ({ ...current, address: value }))} fullWidth />
              <Field label="Referencia" value={form.reference} onChange={(value) => setForm((current) => ({ ...current, reference: value }))} fullWidth />
              <Field label="Observaciones" value={form.notes} onChange={(value) => setForm((current) => ({ ...current, notes: value }))} multiline fullWidth />
            </div>

            <ActionRow>
              <ActionButton onClick={() => void handleSubmitNewProspect(false)} disabled={saving || !form.commercial_name.trim()}>
                Guardar prospecto
              </ActionButton>
              <ActionButton onClick={() => navigate('/prospectos')}>Volver</ActionButton>
            </ActionRow>

            {duplicateMatches.length > 0 ? (
              <div style={warningStyle}>
                <strong>Posible tienda existente</strong>
                <ul style={{ margin: '10px 0 0', paddingLeft: '20px' }}>
                  {duplicateMatches.map((match) => (
                    <li key={`${match.reason}:${match.label}`}>
                      {match.reason}: {match.label}
                      {match.distanceMeters ? ` · ${Math.round(match.distanceMeters)} m` : ''}
                    </li>
                  ))}
                </ul>
                <ActionRow>
                  <ActionButton onClick={() => setDuplicateMatches([])}>Cancelar</ActionButton>
                  <ActionButton onClick={() => void handleSubmitNewProspect(true)} disabled={saving}>Guardar igualmente</ActionButton>
                </ActionRow>
              </div>
            ) : null}
          </section>
        ) : null}

        {mode === 'detail' && !loading && selectedProspect ? (
          <section style={gridStyle}>
            <Panel title={String(selectedProspect.commercial_name ?? 'Prospecto')}>
              <div style={summaryGridStyle}>
                <SmallStat label="Estado" value={String(selectedProspect.status ?? 'DETECTADO')} />
                <SmallStat label="Primera visita" value={selectedProspect.first_visit_at ? formatDate(selectedProspect.first_visit_at) : 'Pendiente'} />
                <SmallStat label="Primera venta" value={selectedProspect.first_sale_at ? formatDate(selectedProspect.first_sale_at) : 'Pendiente'} />
                <SmallStat label="Siguiente seguimiento" value={selectedProspect.follow_up_due_at ? formatDate(selectedProspect.follow_up_due_at) : 'Pendiente'} />
              </div>

              <div style={{ marginTop: '14px', display: 'grid', gap: '6px', color: '#374151' }}>
                <div><strong>Responsable:</strong> {String(selectedProspect.responsible ?? 'Sin dato')}</div>
                <div><strong>Telefono:</strong> {String(selectedProspect.phone ?? 'Sin dato')}</div>
                <div><strong>Direccion:</strong> {String(selectedProspect.address ?? 'Sin dato')}</div>
                <div><strong>Referencia:</strong> {String(selectedProspect.reference ?? 'Sin dato')}</div>
                <div><strong>Notas:</strong> {String(selectedProspect.notes ?? 'Sin dato')}</div>
              </div>

              <Field label="Motivo perdido" value={lostReason} onChange={setLostReason} fullWidth />

              <ActionRow>
                <ActionButton onClick={() => void handleRegisterFirstVisit(selectedProspect)} disabled={saving}>Registrar primera visita</ActionButton>
                <ActionButton onClick={() => void handleOpenFirstSale(selectedProspect)} disabled={saving}>Iniciar primera venta</ActionButton>
                <ActionButton onClick={() => void handleMarkLost(selectedProspect)} disabled={saving}>Marcar perdido</ActionButton>
              </ActionRow>

              {selectedProspect.duplicate_flag ? (
                <div style={warningStyle}>Marcado para revision: {String(selectedProspect.duplicate_reason ?? 'Posible duplicado')}</div>
              ) : null}
            </Panel>

            <Panel title="Seguimientos del prospecto">
              <ItemList
                items={currentDetailFollowups.map((followup) => ({
                  key: getFollowupId(followup),
                  title: formatDate(followup.due_at),
                  subtitle: String(followup.observations ?? 'Sin observaciones'),
                  badge: String(followup.status ?? 'PENDIENTE'),
                  onClick: () => setSelectedFollowupId(getFollowupId(followup)),
                }))}
                emptyText="No hay seguimientos para este prospecto."
              />
            </Panel>
          </section>
        ) : null}

        {mode === 'followups' && !loading ? (
          <section style={gridStyle}>
            <Panel title="Hoy">
              <ItemList items={groupedFollowups.hoy.map((followup) => toFollowupCard(followup, prospects, navigate))} emptyText="No hay seguimientos de hoy." />
            </Panel>
            <Panel title="Proximos">
              <ItemList items={groupedFollowups.proximos.map((followup) => toFollowupCard(followup, prospects, navigate))} emptyText="No hay seguimientos proximos." />
            </Panel>
            <Panel title="Vencidos">
              <ItemList items={groupedFollowups.vencidos.map((followup) => toFollowupCard(followup, prospects, navigate))} emptyText="No hay seguimientos vencidos." />
            </Panel>
            <Panel title="Reprogramados">
              <ItemList items={groupedFollowups.reprogramados.map((followup) => toFollowupCard(followup, prospects, navigate))} emptyText="No hay seguimientos reprogramados." />
            </Panel>
          </section>
        ) : null}

        {mode === 'history' && !loading ? (
          <section style={panelStyle}>
            <p style={kickerStyle}>Historial</p>
            <ItemList
              items={prospects.map((prospect) => ({
                key: getProspectId(prospect),
                title: String(prospect.commercial_name ?? 'Prospecto'),
                subtitle: [
                  String(prospect.status ?? 'DETECTADO'),
                  prospect.first_visit_at ? `1a visita ${formatDate(prospect.first_visit_at)}` : null,
                  prospect.first_sale_at ? `1a venta ${formatDate(prospect.first_sale_at)}` : null,
                  prospect.follow_up_due_at ? `Siguiente ${formatDate(prospect.follow_up_due_at)}` : null,
                ]
                  .filter(Boolean)
                  .join(' · '),
                badge: String(prospect.status ?? 'DETECTADO'),
                onClick: () => navigate(`/prospectos/${getProspectId(prospect)}`),
              }))}
              emptyText="No hay historial todavia."
            />
          </section>
        ) : null}

        {selectedFollowup ? (
          <section style={panelStyle}>
            <p style={kickerStyle}>Acciones de seguimiento</p>
            <div style={followupActionStyle}>
              <textarea value={followupNotes} onChange={(event) => setFollowupNotes(event.target.value)} placeholder="Observaciones" rows={3} style={textAreaStyle} />
              <ActionRow>
                <ActionButton onClick={() => void handleFollowupAction(selectedFollowup, 'REALIZADO')} disabled={saving}>Marcar realizado</ActionButton>
                <ActionButton onClick={() => void handleFollowupAction(selectedFollowup, 'REPROGRAMADO')} disabled={saving}>Reprogramar</ActionButton>
                <ActionButton onClick={() => void handleFollowupAction(selectedFollowup, 'CANCELADO')} disabled={saving}>Cancelar</ActionButton>
              </ActionRow>
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}

function getProspectId(prospect: ProspectRow | null | undefined) {
  return String(prospect?.id ?? prospect?.local_id ?? '');
}

function getFollowupId(followup: FollowupRow | null | undefined) {
  return String(followup?.id ?? followup?.local_id ?? '');
}

function parseDateMs(value: unknown) {
  if (!value) return null;
  const ms = new Date(String(value)).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function toFollowupCard(followup: FollowupRow, prospects: ProspectRow[], navigate: ReturnType<typeof useNavigate>) {
  const prospect = prospects.find((item) => getProspectId(item) === String(followup.prospect_id ?? ''));
  return {
    key: getFollowupId(followup),
    title: String(prospect?.commercial_name ?? 'Prospecto'),
    subtitle: `${formatDate(followup.due_at)} · ${String(followup.observations ?? 'Sin observaciones')}`,
    badge: String(followup.status ?? 'PENDIENTE'),
    onClick: () => navigate(`/prospectos/${String(followup.prospect_id ?? '')}`),
  };
}

function formatDate(value: unknown) {
  if (!value) return 'Sin fecha';
  return new Date(String(value)).toLocaleDateString('es-MX', { dateStyle: 'medium' });
}

function Metric({ title, value }: { title: string; value: number | string }) {
  return (
    <div style={metricCardStyle}>
      <span style={metricTitleStyle}>{title}</span>
      <strong style={metricValueStyle}>{value}</strong>
    </div>
  );
}

function SmallStat({ label, value }: { label: string; value: number | string }) {
  return (
    <div style={smallStatStyle}>
      <span style={{ fontSize: '12px', color: '#6b7280' }}>{label}</span>
      <strong style={{ fontSize: '17px' }}>{value}</strong>
    </div>
  );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section style={panelStyle}>
      <h3 style={{ marginTop: 0 }}>{title}</h3>
      {children}
    </section>
  );
}

function ItemList({
  items,
  emptyText,
}: {
  items: Array<{ key: string; title: string; subtitle?: string; badge?: string; onClick?: () => void }>;
  emptyText: string;
}) {
  if (items.length === 0) {
    return <p style={{ color: '#6b7280', margin: 0 }}>{emptyText}</p>;
  }

  return (
    <div style={{ display: 'grid', gap: '10px' }}>
      {items.map((item) => (
        <button key={item.key} type="button" onClick={item.onClick} style={listItemStyle}>
          <div style={{ display: 'grid', gap: '4px', textAlign: 'left' }}>
            <strong>{item.title}</strong>
            {item.subtitle ? <span style={{ color: '#6b7280', fontSize: '13px' }}>{item.subtitle}</span> : null}
          </div>
          {item.badge ? <span style={badgeStyle}>{item.badge}</span> : null}
        </button>
      ))}
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  fullWidth = false,
  multiline = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  fullWidth?: boolean;
  multiline?: boolean;
}) {
  return (
    <label style={{ display: 'grid', gap: '6px', gridColumn: fullWidth ? '1 / -1' : undefined }}>
      <span style={{ fontSize: '13px', color: '#4b5563' }}>{label}</span>
      {multiline ? (
        <textarea value={value} onChange={(event) => onChange(event.target.value)} rows={3} style={inputStyle} />
      ) : (
        <input value={value} onChange={(event) => onChange(event.target.value)} style={inputStyle} />
      )}
    </label>
  );
}

function ActionRow({ children }: { children: ReactNode }) {
  return <div style={actionRowStyle}>{children}</div>;
}

function ActionButton({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} style={actionButtonStyle}>
      {children}
    </button>
  );
}

const pageStyle = {
  minHeight: '100vh',
  background: 'linear-gradient(180deg, #f7fbff 0%, #eef4fb 100%)',
  padding: '18px',
} satisfies CSSProperties;

const shellStyle = {
  display: 'grid',
  gap: '18px',
  maxWidth: '1240px',
  margin: '0 auto',
} satisfies CSSProperties;

const heroStyle = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1.6fr) minmax(280px, 0.9fr)',
  gap: '16px',
  padding: '22px',
  borderRadius: '18px',
  border: '1px solid #d9e6f5',
  background: 'radial-gradient(circle at top right, rgba(37, 99, 235, 0.10), transparent 45%), #fff',
  boxShadow: '0 18px 50px rgba(15, 23, 42, 0.08)',
} satisfies CSSProperties;

const heroStatsStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  gap: '10px',
  alignSelf: 'start',
} satisfies CSSProperties;

const kickerStyle = {
  margin: 0,
  textTransform: 'uppercase',
  letterSpacing: '0.12em',
  fontSize: '12px',
  color: '#2563eb',
  fontWeight: 800,
} satisfies CSSProperties;

const messageStyle = {
  padding: '10px 12px',
  borderRadius: '10px',
  background: '#eff6ff',
  color: '#1d4ed8',
  border: '1px solid #bfdbfe',
  fontWeight: 700,
} satisfies CSSProperties;

const warningStyle = {
  padding: '12px',
  borderRadius: '12px',
  border: '1px solid #facc15',
  background: '#fffbeb',
  color: '#854d0e',
} satisfies CSSProperties;

const panelStyle = {
  background: '#fff',
  border: '1px solid #d6dee8',
  borderRadius: '16px',
  padding: '18px',
  boxShadow: '0 8px 30px rgba(15, 23, 42, 0.04)',
} satisfies CSSProperties;

const gridStyle = {
  display: 'grid',
  gap: '16px',
  gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
} satisfies CSSProperties;

const formGridStyle = {
  display: 'grid',
  gap: '14px',
  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
  marginBottom: '16px',
} satisfies CSSProperties;

const actionRowStyle = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: '10px',
} satisfies CSSProperties;

const actionButtonStyle = {
  padding: '12px 14px',
  borderRadius: '10px',
  border: '1px solid #2563eb',
  background: '#2563eb',
  color: '#fff',
  fontWeight: 800,
  cursor: 'pointer',
} satisfies CSSProperties;

const listItemStyle = {
  width: '100%',
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: '12px',
  padding: '12px 14px',
  borderRadius: '12px',
  border: '1px solid #d8e3f0',
  background: '#f8fbff',
  cursor: 'pointer',
} satisfies CSSProperties;

const badgeStyle = {
  padding: '6px 10px',
  borderRadius: '999px',
  background: '#e0f2fe',
  color: '#075985',
  fontSize: '12px',
  fontWeight: 800,
  whiteSpace: 'nowrap',
} satisfies CSSProperties;

const metricCardStyle = {
  padding: '14px',
  borderRadius: '14px',
  background: 'linear-gradient(180deg, #f8fbff 0%, #eef5ff 100%)',
  border: '1px solid #dbe7f7',
  display: 'grid',
  gap: '6px',
} satisfies CSSProperties;

const metricTitleStyle = {
  color: '#64748b',
  fontSize: '12px',
  textTransform: 'uppercase',
  letterSpacing: '0.08em',
  fontWeight: 800,
} satisfies CSSProperties;

const metricValueStyle = {
  fontSize: '28px',
  color: '#0f172a',
} satisfies CSSProperties;

const smallStatStyle = {
  padding: '12px',
  borderRadius: '12px',
  background: '#fff',
  border: '1px solid #dbe7f7',
  display: 'grid',
  gap: '4px',
} satisfies CSSProperties;

const summaryGridStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
  gap: '10px',
} satisfies CSSProperties;

const followupActionStyle = {
  display: 'grid',
  gap: '12px',
} satisfies CSSProperties;

const inputStyle = {
  width: '100%',
  padding: '12px',
  borderRadius: '10px',
  border: '1px solid #cbd5e1',
  fontFamily: 'inherit',
} satisfies CSSProperties;

const textAreaStyle = {
  width: '100%',
  padding: '12px',
  borderRadius: '10px',
  border: '1px solid #cbd5e1',
  fontFamily: 'inherit',
} satisfies CSSProperties;
