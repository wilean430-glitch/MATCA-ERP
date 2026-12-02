// These are recoverable data, never credentials or authority to contact a server.
type Row = Record<string, unknown>;
const object = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, max = 256): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const uuid = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v);
const integer = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) >= 0;
const date = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
  && Number.isFinite(Date.parse(v)) && new Date(v + 'T12:00:00Z').toISOString().slice(0, 10) === v;
const instant = (v: unknown) => typeof v === 'string' && Number.isFinite(Date.parse(v));
const array = (v: unknown): v is unknown[] => Array.isArray(v) && v.length <= 20000;
const outcomes = new Set(['interested', 'not_interested', 'closed', 'absent', 'not_found', 'wrong_location']);
function business(v: unknown): boolean {
  return object(v) && text(v.id) && text(v.name, 1000) && typeof v.lat === 'number' && Number.isFinite(v.lat) && Math.abs(v.lat) <= 90
    && typeof v.lon === 'number' && Number.isFinite(v.lon) && Math.abs(v.lon) <= 180;
}
function plan(v: unknown, operatorId: string): boolean {
  if (!object(v) || !uuid(v.id) || v.operatorId !== operatorId || !uuid(v.createdBy) || !instant(v.createdAt)
    || !date(v.date) || !text(v.name, 1000) || !uuid(v.routeId) || !integer(v.version)
    || v.assignee !== null && !uuid(v.assignee) || !['draft','assigned'].includes(String(v.status))
    || !array(v.businesses) || !v.businesses.every(business) || !array(v.contacts) || !array(v.reviewedIds)
    || !v.reviewedIds.every(id=>text(id)) || !object(v.road)) return false;
  const ids = new Set(v.businesses.map(b => (b as Row).id));
  if (ids.size !== v.businesses.length || !array(v.road.ids) || !v.road.ids.every(id=>ids.has(id))
    || !array(v.road.positions) || !v.road.positions.every(p=>Array.isArray(p) && p.length===2 && p.every(n=>typeof n==='number'&&Number.isFinite(n)))) return false;
  if (!v.contacts.every(c => object(c) && ids.has(c.id) && outcomes.has(String(c.outcome)) && typeof c.note === 'string'
    && c.note.length <= 5000 && (c.followUp === null || date(c.followUp)) && instant(c.at) && uuid(c.actor)
    && (c.eventId === undefined || uuid(c.eventId)))) return false;
  if (v.onboardings !== undefined && (!object(v.onboardings) || !Object.entries(v.onboardings).every(([id, lead]) =>
    object(lead) && id === lead.businessId && ids.has(id) && lead.operatorId === operatorId && uuid(lead.ownerId)
    && uuid(lead.storeId) && uuid(lead.prospectId) && integer(lead.version)
    && ['contact','sale_pending','trial'].includes(String(lead.status)) && object(lead.fields)
    && (lead.pendingSync === undefined || typeof lead.pendingSync === 'boolean')))) return false;
  return true;
}
export type DenueRecovery = { kind: 'workspace' | 'contact'; operatorId: string; data: Row };
export function parseDenueRecoverySnapshot(row: Row, userId: string): DenueRecovery | null {
  if (row.userId !== userId || typeof row.key !== 'string' || typeof row.value !== 'string') return null;
  const workspacePrefix = 'denue:workspace:' + userId + ':', eventPrefix = 'denue:contact:' + userId + ':';
  const kind = row.key.startsWith(workspacePrefix) ? 'workspace' : row.key.startsWith(eventPrefix) ? 'contact' : null;
  if (!kind) return null;
  const parts = row.key.slice((kind === 'workspace' ? workspacePrefix : eventPrefix).length).split(':');
  const [operatorId,eventId] = parts;
  if (!uuid(operatorId) || parts.length !== (kind === 'workspace' ? 1 : 2) || kind === 'contact' && !uuid(eventId)) return null;
  let value: unknown;
  try { value = JSON.parse(row.value); } catch { return null; }
  if (!object(value)) return null;
  if (kind === 'contact') {
    if (!uuid(value.planId) || value.eventId !== eventId || !text(value.id) || !outcomes.has(String(value.outcome))
      || typeof value.note !== 'string' || value.note.length > 5000 || value.followUp !== null && value.followUp !== undefined && !date(value.followUp)
      || !integer(value.version) || !instant(value.occurredAt)) return null;
  } else {
    const context = value.context;
    if (!object(context) || context.operator_id !== operatorId || !uuid(context.admin_id) || !instant(context.captured_at)
      || !array(context.workers) || !context.workers.every(w=>object(w)&&uuid(w.id)&&array(w.roles)&&w.roles.every(r=>text(r)))
      || !['stores','routes','stops','prospects'].every(key=>array(context[key])) || !object(context.source)
      || !array(value.catalog) || !value.catalog.every(business) || !array(value.plans) || !value.plans.every(p=>plan(p,operatorId))
      || new Set(value.plans.map(p=>(p as Row).id)).size !== value.plans.length) return null;
  }
  return { kind, operatorId, data: value };
}
