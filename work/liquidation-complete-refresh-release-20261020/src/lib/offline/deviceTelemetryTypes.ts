export type HealthCategory = 'network' | 'auth' | 'conflict' | 'validation' | 'dependency' | 'recovery' | 'storage' | 'other';
export type CycleState = 'unknown' | 'running' | 'success' | 'incomplete' | 'error' | 'blocked';
export type CycleHealth = { id: string; state: CycleState; durationMs: number | null; category?: HealthCategory };
export type DeviceHealthStatus = {
  protocol: 1; release: string; platform: 'android' | 'ios' | 'desktop' | 'unknown';
  visibility: 'visible' | 'hidden'; online: boolean;
  pending: number; syncing: number; waiting: number; errors: number; unknown_owner: number;
  oldest_pending_at: string | null; last_download_at: string | null;
  storage_persistent: boolean | null; storage_warning: boolean;
  cycle_id: string | null; cycle_state: CycleState; cycle_duration_ms: number | null; error_categories: HealthCategory[];
};
export type DeviceHealthRow = {
  user_id: string; device_id: string; sequence: number; status: DeviceHealthStatus;
  received_at: string; last_attempt_at: string | null; last_success_at: string | null; display_name: string;
};
