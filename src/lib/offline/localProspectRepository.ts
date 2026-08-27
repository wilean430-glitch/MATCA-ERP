import { offlineDb } from '@/lib/offline/db';
import { createLocalId, nowIso } from '@/lib/offline/offlineTypes';
import { enqueueOfflineOperation } from '@/lib/offline/sync-engine';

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
}

export async function cacheRemoteProspects(rows: Record<string, unknown>[]) {
  const now = nowIso();
  await offlineDb.prospects.bulkPut(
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

export async function getCachedProspects() {
  return offlineDb.prospects.orderBy('updated_at').reverse().toArray();
}

export async function getCachedProspectById(id: string) {
  return offlineDb.prospects.get(id);
}

export async function saveLocalProspectFollowup(payload: Record<string, unknown>) {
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
}

export async function cacheRemoteProspectFollowups(rows: Record<string, unknown>[]) {
  const now = nowIso();
  await offlineDb.prospectFollowups.bulkPut(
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

export async function getCachedProspectFollowups() {
  return offlineDb.prospectFollowups.orderBy('due_at').reverse().toArray();
}

export async function getCachedFollowupsByProspectId(prospectId: string) {
  return offlineDb.prospectFollowups.where('prospect_id').equals(prospectId).toArray();
}
