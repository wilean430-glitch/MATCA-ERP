import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BadgeDollarSign, Boxes, Brain, HandCoins, Route, Save } from 'lucide-react';
import {
  buildProspectistIntelligence,
  getDefaultProspectistRule,
  getProfileName,
  loadProspectistCommissionPaymentsShared,
  loadProspectistRulesShared,
  saveProspectistCommissionPaymentShared,
  saveProspectistRuleShared,
  type LocalRecord,
  type ProspectistCommissionPayment,
  type ProspectistIntelligence,
  type ProspectistRule,
} from '@/domain/prospectors/prospectorIntelligence';
import { getManagedUsers } from '@/domain/users/usersApi';
import { offlineDb } from '@/lib/offline/db';
import { supabase } from '@/lib/supabase/client';
import { refreshSharedSellerActivity } from '@/lib/offline/sharedCommercialData';
import { rebuildSellerInventoryFromMovements } from '@/lib/offline/initialDataSync';
import { useCompensation } from '@/features/commissions/useCompensation';
import { CommissionHistory } from '@/features/commissions/CommissionHistory';
import { announceCompensationChange } from '@/features/commissions/compensationApi';
import '@/features/commissions/commission-management.css';

type DataState = {
  authProfiles: LocalRecord[];
  managedUsers: LocalRecord[];
  sales: LocalRecord[];
  saleItems: LocalRecord[];
  products: LocalRecord[];
  inventory: LocalRecord[];
  prospects: LocalRecord[];
};

const emptyData: DataState = {
  authProfiles: [],
  managedUsers: [],
  sales: [],
  saleItems: [],
  products: [],
  inventory: [],
  prospects: [],
};

export function ProspectistManagementPage({ personId, embedded = false }: { personId?: string; embedded?: boolean } = {}) {
  const [params, setParams] = useSearchParams();
  const operations = !embedded && params.get('view') === 'operacion';
  const requestedPerson = personId ?? params.get('person') ?? '';

  const [data, setData] = useState<DataState>(emptyData);
  const [rules, setRules] = useState<Record<string, ProspectistRule>>({});
  const [selectedId, setSelectedId] = useState('');
  const compensation = useCompensation(selectedId || null, Boolean(selectedId));
  const paymentLock = useRef(false);
  const [paymentBusy,setPaymentBusy] = useState(false);
  const [draft, setDraft] = useState<ProspectistRule | null>(null);
  const [payments, setPayments] = useState<ProspectistCommissionPayment[]>([]);
  const [paymentForm, setPaymentForm] = useState({ requestedAmount: '', paidAmount: '', note: '' });
  const [message, setMessage] = useState('');
  const [routeWaitlist, setRouteWaitlist] = useState<LocalRecord[]>([]);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      const sharedUsers = await getManagedUsers().catch(() => []);
      if (navigator.onLine && operations) {
        try {
          await refreshSharedSellerActivity(sharedUsers.map((profile) => getProfileUserId(profile as unknown as LocalRecord)));
          await rebuildSellerInventoryFromMovements();
        } catch (error) {
          setMessage(error instanceof Error ? error.message : 'No se pudo consultar la actividad compartida.');
        }
      }
      let waitlistRows: LocalRecord[] = [];
      if (navigator.onLine && operations) {
        const { error: processError } = await supabase.rpc('process_matured_prospect_trials', { target_prospectist_id: null });
        const { data: remoteWaitlist, error: waitlistError } = await supabase
          .from('prospects')
          .select('id, commercial_name, prospectist_user_id, suggested_route_id, route_waiting_since, route_waiting_reason, trial_ends_at')
          .eq('status', 'ESPERA_RUTA')
          .order('route_waiting_since', { ascending: true });
        if (!waitlistError && remoteWaitlist) waitlistRows = remoteWaitlist as LocalRecord[];
        else if (waitlistError && !processError) setMessage(`No se pudo consultar la lista de espera: ${waitlistError.message}`);
        if (processError && /function .* does not exist|schema cache/i.test(processError.message)) {
          setMessage('La automatización de pruebas requiere activar la actualización de base de datos.');
        }
      }
      const [authProfiles, managedUsers, sales, saleItems, products, inventory, prospects] = await Promise.all([
        offlineDb.authProfiles.toArray().catch(() => []),
        Promise.resolve(sharedUsers),
        offlineDb.sales.toArray().catch(() => []),
        offlineDb.saleItems.toArray().catch(() => []),
        offlineDb.products.toArray().catch(() => []),
        offlineDb.inventory.toArray().catch(() => []),
        offlineDb.prospects.toArray().catch(() => []),
      ]);

      if (cancelled) return;

      const profileRows = authProfiles as unknown as LocalRecord[];
      const managedUserRows = managedUsers as unknown as LocalRecord[];
      const commercialProfiles = managedUserRows.length > 0 ? managedUserRows : profileRows;
      const profileUserIds = commercialProfiles.map(getProfileUserId).filter(Boolean);
      const [rulesResult, paymentsResult] = await Promise.all([
        loadProspectistRulesShared(profileUserIds),
        loadProspectistCommissionPaymentsShared(),
      ]);
      const savedRules = rulesResult.data;
      const savedPayments = paymentsResult.data;
      const configured = (p: LocalRecord) => isConfigurableCommercialProfile(p) || Boolean(savedRules[getProfileUserId(p)]);
      const firstConfigurableProfile = requestedPerson ? commercialProfiles.find(p => configured(p) && getProfileUserId(p) === requestedPerson) ?? null : commercialProfiles.find(configured) ?? null;
      const firstId = firstConfigurableProfile ? getProfileUserId(firstConfigurableProfile) : '';

      setData({
        authProfiles: profileRows,
        managedUsers: managedUserRows,
        sales: sales as LocalRecord[],
        saleItems: saleItems as LocalRecord[],
        products: products as LocalRecord[],
        inventory: inventory as LocalRecord[],
        prospects: prospects as LocalRecord[],
      });
      setRules(savedRules);
      setPayments(savedPayments);
      setRouteWaitlist(waitlistRows);
      setSelectedId(firstId);
      setDraft(firstId ? normalizeRule(savedRules[firstId] ?? getDefaultProspectistRule(firstId), firstId) : null);
      if (!rulesResult.remoteAvailable) setMessage(rulesResult.message ?? 'Reglas cargadas desde respaldo local.');
    }

    void load();

    return () => {
      cancelled = true;
    };
  }, [personId, operations]);

  const profileSource = data.managedUsers.length > 0 ? data.managedUsers : data.authProfiles;
  const visibleProfiles = useMemo(() => profileSource.filter(p => isConfigurableCommercialProfile(p) || Boolean(rules[getProfileUserId(p)])), [profileSource, rules]);
  const selectedProfile = visibleProfiles.find((profile) => getProfileUserId(profile) === selectedId) ?? null;
  const selectedName = selectedProfile ? getProfileName(selectedProfile) : 'Selecciona una persona';
  const selectedPayments = useMemo(() => payments.filter((payment) => payment.userId === selectedId), [payments, selectedId]);

  const intelligence = useMemo<ProspectistIntelligence | null>(() => {
    if (!selectedProfile || !draft) return null;
    return buildProspectistIntelligence({
      sellerId: selectedId,
      sellerName: selectedName,
      rule: draft,
      sales: data.sales,
      saleItems: data.saleItems,
      products: data.products,
      inventory: data.inventory,
      prospects: data.prospects,
    });
  }, [data.inventory, data.products, data.prospects, data.saleItems, data.sales, draft, selectedId, selectedName, selectedProfile]);

  function handleSelect(userId: string) {
    if (paymentLock.current || personId && personId !== userId) return;
    const rule = normalizeRule(rules[userId] ?? getDefaultProspectistRule(userId), userId);
    setSelectedId(userId);
    setDraft(rule);
    setPaymentForm({ requestedAmount: '', paidAmount: '', note: '' });
    setMessage('');
    if (!embedded) { const next=new URLSearchParams(params); next.set('person',userId); setParams(next,{replace:true}); }
  }

  async function handleSave() {
    if (!draft) return;
    const nextRule = { ...draft, updatedAt: new Date().toISOString() };
    const result = await saveProspectistRuleShared(nextRule);
    setRules((current) => ({ ...current, [result.data.userId]: result.data }));
    setDraft(result.data);
    if (result.remoteAvailable) { announceCompensationChange(); await compensation.refresh(); }
    setMessage(result.remoteAvailable ? 'Reglas guardadas y compartidas con el prospectista.' : result.message ?? 'Reglas guardadas solo en este dispositivo.');
  }

  async function handleRegisterPayment() {
    if (!selectedId || paymentLock.current) return;

    const requestedAmount = Math.max(0, Number(paymentForm.requestedAmount));
    const paidAmount = Math.max(0, Number(paymentForm.paidAmount));
    if (requestedAmount <= 0 && paidAmount <= 0) {
      setMessage('Captura el monto solicitado o el monto pagado.');
      return;
    }

    paymentLock.current=true;setPaymentBusy(true);
    try {
    const result = await saveProspectistCommissionPaymentShared({
      userId: selectedId,
      requestedAmount,
      paidAmount,
      note: paymentForm.note.trim(),
    });
    const saved = result.data;
    if (!saved) {
      setMessage('No se pudo guardar el pago en este dispositivo.');
      return;
    }

    setPayments((current) => [saved, ...current]);
    setPaymentForm({ requestedAmount: '', paidAmount: '', note: '' });
    setMessage(result.remoteAvailable ? 'Pago de comision registrado y compartido.' : result.message ?? 'Pago de comision registrado en este dispositivo.');
    if(result.remoteAvailable) { announceCompensationChange(); await compensation.refresh(); }
    } catch(error) { setMessage(error instanceof Error?error.message:'No se pudo registrar el pago.'); }
    finally {paymentLock.current=false;setPaymentBusy(false);}
  }

  return (
    <div className={`page prospectist-page ${embedded ? "commission-embedded" : ""}`}>
      {!embedded && <header className="products-page-hero">
        <div>
          <p className="section-kicker">EQUIPO</p>
          <h1>{operations ? 'Actividad del prospectista' : 'Comisiones y pagos'}</h1>
          <p className="page-description">
            {operations ? 'Tiendas pendientes y recomendaciones de operación.' : 'Consulta lo generado, los pagos registrados y el saldo por pagar.'}
          </p>
        </div>
      </header>}

      {!embedded && operations && <nav className="commission-focus-nav" aria-label="Vista del prospectista"><Link to={'/prospectistas?person='+selectedId}>Comisiones y pagos</Link><Link to={'/prospectistas?view=operacion&person='+selectedId} aria-current="page">Actividad comercial</Link></nav>}
      {selectedId && <div className="commission-context-links"><Link to={'/equipo?group=Prospector&person='+selectedId}>Ficha de la persona</Link><Link to={'/monitoreo/'+selectedId}>Abrir monitoreo</Link></div>}
      {message ? <div className="prospectist-message">{message}</div> : null}

      {operations && <>
      <section className="prospectist-panel" aria-labelledby="prospect-route-waitlist-title">
        <div className="prospectist-panel-header">
          <div>
            <p className="section-kicker">Requiere decisión de administración</p>
            <h3 id="prospect-route-waitlist-title">Tiendas listas para ruta · {routeWaitlist.length}</h3>
          </div>
          <Link className="prospectist-primary-button" to="/rutas"><Route size={18} /> Revisar rutas</Link>
        </div>
        {routeWaitlist.length === 0 ? (
          <p className="prospectist-empty">No hay tiendas pendientes de asignacion tras la evaluacion del prospectista.</p>
        ) : (
          <div className="prospectist-list">
            {routeWaitlist.map((prospect) => {
              const owner = profileSource.find((profile) => getProfileUserId(profile) === String(prospect.prospectist_user_id ?? ''));
              return (
                <article className="prospectist-row" key={String(prospect.id)}>
                  <strong>{String(prospect.commercial_name ?? 'Tienda')}</strong>
                  <span>{owner ? getProfileName(owner) : 'Prospectista'} · {String(prospect.route_waiting_reason ?? 'Lista para asignar a ruta')}</span>
                  <small>Prueba cumplida: {prospect.trial_ends_at ? new Date(String(prospect.trial_ends_at)).toLocaleDateString('es-MX') : 'fecha no disponible'}</small>
                </article>
              );
            })}
          </div>
        )}
      </section>

      </>}

      <section className="prospectist-layout">
        {!embedded && <aside className="prospectist-panel prospectist-list-panel">
          <div className="prospectist-panel-header">
            <p className="section-kicker">Equipo</p>
            <h3>Personas con comisión</h3>
          </div>
          {visibleProfiles.length === 0 ? (
            <div className="prospectist-empty">Todavia no hay socios ni prospectistas locales para configurar.</div>
          ) : (
            <div className="prospectist-list">
              {visibleProfiles.map((profile) => {
                const userId = getProfileUserId(profile);
                const active = userId === selectedId;
                return (
                  <button key={userId} type="button" className={`prospectist-row ${active ? 'active' : ''}`} onClick={() => handleSelect(userId)}>
                    <strong>{getProfileName(profile)}</strong>
                    <span>{getCommercialProfileLabel(profile)}</span>
                  </button>
                );
              })}
            </div>
          )}
        </aside>}

        <main className="prospectist-main">
          {!operations && <details className="commission-rules"><summary>Reglas de comisiones y apoyo</summary>
          <section className="prospectist-panel">
            <div className="prospectist-panel-header">
              <div>
                <p className="section-kicker">Reglas comerciales</p>
                <h3>{selectedName}</h3>
              </div>
              <button type="button" className="prospectist-primary-button" onClick={() => void handleSave()} disabled={!draft}>
                <Save size={18} />
                Guardar reglas
              </button>
            </div>

            <div className="prospectist-form-grid">
              <label>
                <span>Tipo de comision</span>
                <select
                  className="prospectist-select"
                  value={draft?.commissionMode ?? 'percent'}
                  onChange={(event) => setDraft((current) => current ? { ...current, commissionMode: event.target.value === 'fixed' ? 'fixed' : 'percent' } : current)}
                >
                  <option value="percent">Porcentaje por pieza</option>
                  <option value="fixed">Pesos por pieza</option>
                </select>
              </label>
              <label>
                <span>{draft?.commissionMode === 'fixed' ? 'Comision fija por pieza' : 'Comision sobre precio de pieza'}</span>
                <div className="prospectist-input-with-unit">
                  <input
                    type="number"
                    min="0"
                    step={draft?.commissionMode === 'fixed' ? '1' : '0.5'}
                    value={draft?.commissionMode === 'fixed' ? draft?.commissionFixedAmount ?? 0 : draft?.commissionPercent ?? 0}
                    aria-label={draft?.commissionMode === 'fixed' ? 'Comision fija en pesos por pieza' : 'Porcentaje de comision sobre precio de pieza'}
                    onChange={(event) => {
                      const value = Number(event.target.value);
                      setDraft((current) => current ? {
                        ...current,
                        ...(current.commissionMode === 'fixed' ? { commissionFixedAmount: value } : { commissionPercent: value }),
                      } : current);
                    }}
                  />
                  <b>{draft?.commissionMode === 'fixed' ? 'MXN por pieza' : '% por pieza'}</b>
                </div>
              </label>
              <label>
                <span>Apoyo semanal</span>
                <div className="prospectist-input-with-unit">
                  <input
                    type="number"
                    min="0"
                    step="10"
                    value={draft?.weeklySupport ?? 0}
                    aria-label="Apoyo semanal en pesos"
                    onChange={(event) => setDraft((current) => current ? { ...current, weeklySupport: Number(event.target.value) } : current)}
                  />
                  <b>MXN</b>
                </div>
              </label>
              {operations && <div className="prospectist-auto-rule">
                <span>Extra de prospeccion automatico</span>
                <strong>{intelligence ? `${intelligence.activeProspects} prospecto(s) activo(s)` : 'Sin datos'}</strong>
                <small>
                  El ERP lo calcula con primeras ventas, tiendas nuevas registradas y prospectos pendientes. No se captura manualmente.
                </small>
              </div>}
              <label className="prospectist-notes">
                <span>Notas</span>
                <input
                  value={draft?.notes ?? ''}
                  onChange={(event) => setDraft((current) => current ? { ...current, notes: event.target.value } : current)}
                  placeholder="Ej. zona, acuerdo especial o apoyo temporal"
                />
              </label>
            </div>
          </section>
          </details>}

          {intelligence ? (
            <>
              {!operations ? <section className="prospectist-stats">
                <Metric icon={<HandCoins size={22}/>} label="Generado esta semana" value={compensation.account ? formatMoney(compensation.account.weeklyGenerated) : 'Por confirmar'} detail="Comisiones y apoyo de la semana"/>
                <Metric icon={<HandCoins size={22}/>} label="Pagado esta semana" value={compensation.account ? formatMoney(compensation.account.weeklyPaid) : 'Por confirmar'} detail="Pagos registrados, sin borrar el historial"/>
                <Metric icon={<HandCoins size={22}/>} label="Pendiente total" value={compensation.account ? formatMoney(compensation.account.pending) : 'Por confirmar'} detail="Incluye saldos anteriores pendientes"/>
              </section> : <>              <section className="prospectist-production-strip">
                <div>
                  <p className="section-kicker">Produccion sugerida</p>
                  <h3>{formatProductionSummary(intelligence)}</h3>
                </div>
                <span>
                  Se calcula por producto con ventas historicas, primeras ventas de tiendas nuevas, prospectos activos y stock local.
                </span>
              </section>

              <section className="prospectist-stats">
                <Metric icon={<BadgeDollarSign size={22} />} label="Venta historica" value={formatMoney(intelligence.salesAmount)} detail={`${intelligence.piecesSold} pieza(s) en ${intelligence.salesCount} venta(s)`} />
                <Metric icon={<HandCoins size={22} />} label="Comisiones esta semana" value={compensation.account ? formatMoney(compensation.account.weeklyGenerated) : 'Por confirmar'} detail="Lunes a domingo" />
                <Metric icon={<HandCoins size={22} />} label="Pagado en el periodo" value={compensation.account ? formatMoney(compensation.account.paid) : 'Por confirmar'} detail={`${selectedPayments.length} registro(s) conservados en historial`} />
                <Metric icon={<Boxes size={22} />} label="Carga sugerida" value={`${intelligence.totalSuggestedPieces} pzas`} detail={`historial + ${intelligence.activeProspects} prospecto(s)`} />
                <Metric icon={<Brain size={22} />} label="Producir adicional" value={`${intelligence.totalProductionNeed} pzas`} detail="segun inventario local" />
              </section>

</>}

              {!operations && <>
              <section className="prospectist-panel prospectist-payment-panel">
                <div className="prospectist-panel-header">
                  <div>
                    <p className="section-kicker">Comisiones</p>
                    <h3>Registro de pago</h3>
                  </div>
                  <strong className="prospectist-balance">Pendiente de pago: {compensation.account ? formatMoney(compensation.account.pending) : 'Por confirmar'}</strong>
                </div>
                <p className="commission-payment-help">En “Pagado” registra el dinero que ya entregaste: se resta del pendiente y queda en el historial. Una solicitud por si sola no cuenta como pago.</p>
                <div className="prospectist-payment-grid">
                  <label>
                    <span>Solicitado</span>
                    <div className="prospectist-input-with-unit">
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={paymentForm.requestedAmount}
                        onChange={(event) => setPaymentForm((current) => ({ ...current, requestedAmount: event.target.value }))}
                      />
                      <b>MXN</b>
                    </div>
                  </label>
                  <label>
                    <span>Pagado</span>
                    <div className="prospectist-input-with-unit">
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={paymentForm.paidAmount}
                        onChange={(event) => setPaymentForm((current) => ({ ...current, paidAmount: event.target.value }))}
                      />
                      <b>MXN</b>
                    </div>
                  </label>
                  <label>
                    <span>Observacion</span>
                    <input
                      value={paymentForm.note}
                      onChange={(event) => setPaymentForm((current) => ({ ...current, note: event.target.value }))}
                      placeholder="Ej. anticipo solicitado por el socio"
                    />
                  </label>
                  <button type="button" disabled={paymentBusy} className="prospectist-primary-button" onClick={() => void handleRegisterPayment()}>
                    {paymentBusy?'Registrando...':'Registrar pago'}
                  </button>
                </div>
                <div className="prospectist-payment-history">
                  {selectedPayments.length === 0 ? (
                    <div className="prospectist-empty">Sin pagos registrados para aclaraciones.</div>
                  ) : selectedPayments.slice(0, 5).map((payment) => (
                    <article key={payment.id}>
                      <strong>{formatMoney(payment.paidAmount)} pagado</strong>
                      <span>{formatMoney(payment.requestedAmount)} solicitado · {formatDateTime(payment.createdAt)}</span>
                      {payment.note ? <small>{payment.note}</small> : null}
                    </article>
                  ))}
                </div>
              </section>
              {compensation.error && <p role="alert">{compensation.error}</p>}
              {compensation.account && compensation.data && <CommissionHistory key={selectedId} account={compensation.account} at={compensation.data.snapshotAt}/>}

              </>}

              {operations && <>

              <section className="prospectist-panel">
                <div className="prospectist-panel-header">
                  <div>
                    <p className="section-kicker">Carga inteligente</p>
                    <h3>Sugerencia por producto</h3>
                  </div>
                  <Link to="/planeacion" className="prospectist-secondary-link">
                    <Route size={18} />
                    Ver planeacion
                  </Link>
                </div>

                {intelligence.products.length === 0 ? (
                  <div className="prospectist-empty">Todavia no hay productos en catalogo local para calcular precio, comision y liquidacion MATCA.</div>
                ) : (
                  <div className="prospectist-table">
                    <div className="prospectist-table-head">
                      <span>Producto</span>
                      <span>Precio</span>
                      <span>Comision</span>
                      <span>Liquida MATCA</span>
                      <span>Ruta actual</span>
                      <span>Tiendas<br />nuevas</span>
                      <span>Stock<br />pzas</span>
                      <span>Cargar<br />pzas</span>
                      <span>Producir<br />pzas</span>
                    </div>
                    {intelligence.products.map((item) => (
                      <div key={item.productId} className="prospectist-table-row">
                        <strong>{item.productName}</strong>
                        <span>{formatMoney(item.unitPrice)}</span>
                        <span>{formatMoney(item.commissionPerPiece)}</span>
                        <span className="matca-net">{formatMoney(item.matcaNetPerPiece)}</span>
                        <span>{item.weekdayAverage || item.recentAverage}</span>
                        <span>{item.prospectingExtra}</span>
                        <span>{item.stock}</span>
                        <span>{item.suggestedLoad}</span>
                        <span className={item.productionNeed > 0 ? 'needs-production' : ''}>{item.productionNeed}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
              </>}
            </>
          ) : null}
        </main>
      </section>
    </div>
  );
}

function Metric({ icon, label, value, detail }: { icon: React.ReactNode; label: string; value: string; detail: string }) {
  return (
    <article className="prospectist-metric">
      <div>{icon}</div>
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{detail}</small>
    </article>
  );
}

function normalizeRule(rule: ProspectistRule, userId: string): ProspectistRule {
  const fallback = getDefaultProspectistRule(userId);
  return {
    ...fallback,
    ...rule,
    userId,
    commissionMode: rule.commissionMode === 'fixed' ? 'fixed' : 'percent',
    commissionPercent: Number.isFinite(Number(rule.commissionPercent)) ? Number(rule.commissionPercent) : fallback.commissionPercent,
    commissionFixedAmount: Number.isFinite(Number(rule.commissionFixedAmount)) ? Number(rule.commissionFixedAmount) : fallback.commissionFixedAmount,
  };
}

function getCommissionDetail(rule: ProspectistRule | null, piecesSold: number) {
  if (!rule) return 'Sin regla';
  if (rule.commissionMode === 'fixed') return `${formatMoney(rule.commissionFixedAmount)} por pieza x ${piecesSold}`;
  return `${rule.commissionPercent}% sobre precio por pieza`;
}

function formatProductionSummary(intelligence: ProspectistIntelligence) {
  const productionItems = intelligence.products.filter((item) => item.productionNeed > 0);
  if (productionItems.length === 0) return 'Sin produccion extra por ahora';

  return productionItems
    .slice(0, 3)
    .map((item) => `${item.productionNeed} ${item.productName}`)
    .join(' · ');
}

function isConfigurableCommercialProfile(profile: LocalRecord) {
  const roles = getProfileRoles(profile);
  if (roles.includes('Socio') || roles.includes('Prospector')) return true;

  const name = getProfileName(profile).toLowerCase();
  return name.includes('socio') || name.includes('prospect');
}

function getProfileUserId(profile: LocalRecord) {
  return String(profile.user_id ?? profile.id ?? '');
}

function getCommercialProfileLabel(profile: LocalRecord) {
  const roles = getProfileRoles(profile);
  if (roles.includes('Socio')) return 'Socio comercial';
  if (roles.includes('Prospector')) return 'Prospectista';

  const name = getProfileName(profile).toLowerCase();
  if (name.includes('socio')) return 'Socio comercial';
  if (name.includes('prospect')) return 'Prospectista';
  return 'Comercial variable';
}

function getProfileRoles(profile: LocalRecord) {
  const profileData = profile.profile && typeof profile.profile === 'object' ? profile.profile as LocalRecord : {};
  const values = [
    ...(Array.isArray(profile.roles) ? profile.roles : []),
    profile.role,
    profile.role_name,
    profile.primaryRole,
    profile.primary_role,
    profileData.role,
    profileData.role_name,
    profileData.primaryRole,
    profileData.primary_role,
  ];

  return values.map((value) => String(value ?? '').trim()).filter(Boolean);
}

function formatMoney(value: number) {
  return new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(value);
}

function formatDateTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Sin fecha';
  return new Intl.DateTimeFormat('es-MX', { dateStyle: 'short', timeStyle: 'short' }).format(date);
}
