import { offlineDb } from '@/lib/offline/db';
import { createLocalId, nowIso } from '@/lib/offline/offlineTypes';
import { enqueueOfflineOperation } from '@/lib/offline/sync-engine';
import { cacheRemoteRows } from '@/lib/offline/remoteCache';

function toRemotePayload(payload: Record<string, unknown>) {
  const { local_id, remote_id, sync_status, sync_error, created_offline_at, updated_offline_at, ...remotePayload } = payload;
  return remotePayload;
}

async function findExistingProspect(localId: string, payload: Record<string, unknown>) {
  const direct = await offlineDb.prospects.get(localId);
  if (direct) return direct;

  const byPayloadLocalId = payload.local_id ? await offlineDb.prospects.get(String(payload.local_id)) : null;
  if (byPayloadLocalId) return byPayloadLocalId;

  const byRemoteId = (
    await offlineDb.prospects.where('remote_id').equals(String(payload.remote_id ?? payload.id ?? localId)).toArray().catch(() => [])
  )[0];

  return byRemoteId ?? null;
}

export async function saveLocalProspect(payload: Record<string, unknown>) {
  return offlineDb.transaction('rw', offlineDb.prospects, offlineDb.syncQueue, async () => {
  const requestedId = String(payload.local_id ?? payload.id ?? createLocalId('prospect'));
  const now = nowIso();
  const existing = await findExistingProspect(requestedId, payload);
  const localId = String(existing?.local_id ?? existing?.id ?? requestedId);
  const remoteId = existing?.remote_id ?? (typeof payload.remote_id === 'string' ? payload.remote_id : null);
  const record = {
    ...(existing ?? {}),
    ...payload,
    id: localId,
    local_id: localId,
    remote_id: remoteId,
    created_at: String(existing?.created_at ?? payload.created_at ?? now),
    updated_at: now,
    sync_status: 'pending' as const,
    created_offline_at: String(existing?.created_offline_at ?? payload.created_at ?? now),
    updated_offline_at: now,
  };

  await offlineDb.prospects.put(record);
  await enqueueOfflineOperation({
    localId,
    entityName: 'prospect',
    tableName: 'prospects',
    operation: remoteId ? 'update' : 'upsert',
    payload: toRemotePayload(record),
  });

  return record;
  });
}

export async function cacheRemoteProspects(rows: Record<string, unknown>[]) {
  await cacheRemoteRows('prospects', rows);
}

export async function getCachedProspects() {
  // Indexed queries exclude older offline registrations without updated_at.
  const rows = await offlineDb.prospects.toArray();
  return rows.filter(row => !row.sync_unavailable_at).sort((left, right) => {
    const date = (row: Record<string, unknown>) => String(row.updated_at ?? row.updated_offline_at ?? row.created_at ?? row.created_offline_at ?? '');
    return date(right).localeCompare(date(left));
  });
}

export async function getCachedProspectById(id: string) {
  const row = await offlineDb.prospects.get(id);
  return row && !row.sync_unavailable_at ? row : undefined;
}

export async function saveLocalProspectFollowup(payload: Record<string, unknown>) {
  return offlineDb.transaction('rw', offlineDb.prospectFollowups, offlineDb.syncQueue, async () => {
  const requestedId = String(payload.local_id ?? payload.id ?? createLocalId('prospect_followup'));
  const now = nowIso();
  const existing = await offlineDb.prospectFollowups.get(requestedId);
  const localId = String(existing?.local_id ?? existing?.id ?? requestedId);
  const remoteId = existing?.remote_id ?? (typeof payload.remote_id === 'string' ? payload.remote_id : null);
  const record = {
    ...(existing ?? {}),
    ...payload,
    id: localId,
    local_id: localId,
    remote_id: remoteId,
    sync_status: 'pending' as const,
    created_offline_at: String(existing?.created_offline_at ?? payload.created_at ?? now),
    updated_offline_at: now,
  };

  await offlineDb.prospectFollowups.put(record);
  await enqueueOfflineOperation({
    localId,
    entityName: 'prospect_followup',
    tableName: 'prospect_followups',
    operation: remoteId ? 'update' : 'upsert',
    payload: toRemotePayload(record),
  });

  return record;
  });
}

export async function cacheRemoteProspectFollowups(rows: Record<string, unknown>[]) {
  await cacheRemoteRows('prospectFollowups', rows);
}

export async function getCachedProspectFollowups() {
  return (await offlineDb.prospectFollowups.orderBy('due_at').reverse().toArray()).filter(row => !row.sync_unavailable_at);
}

export async function getCachedFollowupsByProspectId(prospectId: string) {
  return (await offlineDb.prospectFollowups.where('prospect_id').equals(prospectId).toArray()).filter(row => !row.sync_unavailable_at);
}
