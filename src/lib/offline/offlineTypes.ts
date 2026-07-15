export type SyncStatus = 'pending' | 'syncing' | 'synced' | 'error' | 'waiting_for_dependency';

export type SyncOperation = 'insert' | 'update' | 'delete' | 'upsert';

export type LocalEntityBase = {
  local_id: string;
  remote_id?: string | null;
  sync_status: SyncStatus;
  created_offline_at: string;
  updated_offline_at: string;
};

export type SyncQueueRecord = {
  id?: number;
  localId: string;
  entityName: string;
  tableName: string;
  operation: SyncOperation;
  payload: Record<string, unknown>;
  status: SyncStatus;
  retryCount: number;
  errorMessage?: string | null;
  createdAt: string;
  updatedAt: string;
};

export function createLocalId(_prefix?: string) {
  return crypto.randomUUID();
}

export function nowIso() {
  return new Date().toISOString();
}
