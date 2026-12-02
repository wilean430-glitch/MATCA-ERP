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
  revision?: number;
  actorUserId?: string | null;
  nextAttemptAt?: string | null;
  acknowledgedDocumentSignature?: string;
  acknowledgedServerVersion?: string;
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

function getRandomBytes(size: number) {
  const bytes = new Uint8Array(size);
  if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
    return bytes;
  }

  for (let index = 0; index < size; index += 1) {
    bytes[index] = Math.floor(Math.random() * 256);
  }

  return bytes;
}

export function createUuidV4() {
  const bytes = getRandomBytes(16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function createLocalId(_prefix?: string) {
  return createUuidV4();
}

export function nowIso() {
  return new Date().toISOString();
}
