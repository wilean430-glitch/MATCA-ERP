export type JourneyPeriod = {
  id?: string;
  local_id?: string;
  remote_id?: string | null;
  seller_id: string;
  route_id?: string | null;
  operator_id?: string | null;
  additional_request_id?: string | null;
  started_at: string;
  finished_at?: string | null;
  status: 'active' | 'completed';
};

export function businessDateKey(value: Date | string = new Date()) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  const read = (type: string) => parts.find(part => part.type === type)?.value ?? '';
  return `${read('year')}-${read('month')}-${read('day')}`;
}

export function isInJourneyPeriod(value: Date | string | null | undefined, journey: JourneyPeriod | null) {
  if (!value || !journey) return false;
  const time = new Date(value).getTime();
  const start = new Date(journey.started_at).getTime();
  const end = journey.finished_at ? new Date(journey.finished_at).getTime() : Infinity;
  return Number.isFinite(time) && time >= start && time <= end;
}

export function isPreviousBusinessDayActive(journey: { status: string; started_at?: string | null } | null, now: Date | string = new Date()) {
  if (journey?.status !== 'active' || !journey.started_at) return false;
  const started = businessDateKey(journey.started_at);
  const today = businessDateKey(now);
  return Boolean(started && today && started < today);
}

export function executionBelongsToJourney(execution: { started_at?: string | null; route_id?: string | null; status?: string } | null, journey: JourneyPeriod | null) {
  if (!execution) return false;
  if (!journey) return true;
  if (execution.status === 'active' && journey.status === 'completed') return false;
  if (journey.route_id && execution.route_id !== journey.route_id) return false;
  return isInJourneyPeriod(execution.started_at, journey);
}

export function latestJourney<T extends JourneyPeriod>(rows: T[]): T | null {
  return [...rows].sort((a, b) => {
    if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
    return new Date(b.started_at).getTime() - new Date(a.started_at).getTime();
  })[0] ?? null;
}

export function isLiveCommercialRow(row: Record<string, unknown>) {
  return !row.deleted_at && !row.superseded_by
    && !['cancelada', 'cancelado', 'cancelled', 'canceled', 'anulada'].includes(String(row.status ?? '').toLowerCase());
}

export function canonicalCommercialRows<T extends Record<string, unknown>>(rows: T[]) {
  const canonical = new Map<string, T>();
  for (const row of rows.filter(isLiveCommercialRow)) {
    const id = String(row.remote_id ?? row.id ?? row.local_id ?? '');
    if (!id) continue;
    const previous = canonical.get(id);
    if (!previous || (row.sync_status !== 'synced' && previous.sync_status === 'synced')) canonical.set(id, row);
  }
  return [...canonical.values()];
}

// A second approved journey only continues today's pending stops; earlier closed visits remain done.
export function visitsForJourneyProgress<T extends {seller_id:string;route_id?:string|null;arrival_at?:string|null;created_at:string}>(visits:T[],journey:JourneyPeriod|null) {
 if(!journey)return [];
 return visits.filter(v=>v.seller_id===journey.seller_id && (!journey.route_id || v.route_id===journey.route_id)
  && (journey.additional_request_id ? businessDateKey(v.arrival_at??v.created_at)===businessDateKey(journey.started_at) : isInJourneyPeriod(v.arrival_at??v.created_at,journey)));
}
