import { supabase } from '@/lib/supabase/client';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';

export const productionAreas = { fry: 'Fritura', pack: 'Producción', label: 'Etiquetado' } as const;
export const STAFF_WORKSPACE_CHANGED = 'matca:production-staff-confirmed';
export type ProductionArea = keyof typeof productionAreas;
export type Staff = { user_id: string; name: string; area: ProductionArea | null; operator_id: string | null };
export type StaffProduct = { id: string; name: string; sku: string; unit: string | null; stock: number; sellable: boolean; operator_id: string };
export type TaskInput = { product_id: string; quantity: number };
export type StaffTask = {
  id: string; worker_id: string; area: ProductionArea; product_id: string; product_name: string;
  target: number; actual: number | null; unit: string; due_date: string; status: 'pending' | 'active' | 'completed' | 'cancelled';
  inputs: TaskInput[]; consumed: TaskInput[] | null; instructions: string; reason: string | null;
  created_at: string; started_at: string | null; completed_at: string | null;
};
export type PayWeek = { worker_id: string; week: string; salary: number; paid: number; pending: number };
export type StaffPayment = { id: string; worker_id: string; week: string; amount: number; kind: 'advance' | 'salary'; note: string; created_at: string };
export type AdvanceRequest = { id: string; worker_id: string; week: string; amount: number; status: 'pending' | 'paid' | 'rejected'; note: string; created_at: string };
export type StaffReadView = 'full' | 'work' | 'orders' | 'history' | 'stock' | 'detail' | 'team' | 'pay';
export type StaffSnapshot = {
  actor_id: string; manager: boolean; payroll_admin: boolean; today: string; week: string; default_operator_id: string | null;
  staff: Staff[]; tasks: StaffTask[]; products: StaffProduct[]; weeks: PayWeek[];
  payments: StaffPayment[]; requests: AdvanceRequest[];
};

export async function loadStaffWorkspace(view: StaffReadView = 'full', taskId?: string, workerId?: string): Promise<StaffSnapshot> {
  const identity = getSyncIdentity();
  if (!identity.userId) throw Object.assign(new Error('Inicia sesión para consultar Producción.'), { code: '42501' });
  let narrowed = view !== 'full';
  let result = narrowed ? await supabase.rpc('production_staff_view_snapshot', { p_view: view, p_task: taskId ?? null, p_worker: workerId ?? null }) : await supabase.rpc('production_staff_snapshot');
  assertSyncIdentity(identity);
  // Older servers keep working during gradual deployment. Never fall back
  // after an authorization error or a malformed successful response.
  if (narrowed && result.error?.code === 'PGRST202') {
    result = await supabase.rpc('production_staff_snapshot');
    narrowed = false;
  }
  const { data, error } = result;
  assertSyncIdentity(identity);
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  if (!data || data.actor_id !== identity.userId || !['staff', 'tasks', 'products', 'weeks', 'payments', 'requests'].every(key => Array.isArray(data[key]))) {
    throw new Error('No se recibió la información completa de Producción. Reintenta la consulta.');
  }
  if (narrowed && (data.view !== view || data.task_id !== (taskId ?? null) || data.worker_id !== (workerId ?? null))) {
    throw new Error('El servidor no confirmó el apartado solicitado. Reintenta la consulta.');
  }
  // A confirmed ledger entry also resolves a lost response after reopening the screen.
  // Otherwise a later, intentional payment of the same amount could reuse an old retry identity.
  const confirmed = new Set<string>([...data.payments, ...data.requests, ...data.tasks].map((row: { id: string }) => row.id));
  const prefix = `matca:production-command:${data.actor_id}:`;
  try {
    for (let index = localStorage.length - 1; index >= 0; index--) {
      const key = localStorage.key(index);
      if (key?.startsWith(prefix) && confirmed.has(localStorage.getItem(key) ?? '')) localStorage.removeItem(key);
    }
  } catch { /* A read remains usable even if the browser prevents retry-marker cleanup. */ }
  return data as StaffSnapshot;
}

// Keep one identity for a failed/lost-response retry; a confirmed command is never replayed as a new payment.
export async function staffCommand(command: Record<string, unknown>) {
  const identity = getSyncIdentity();
  if (!identity.userId) throw new Error('Inicia sesión antes de confirmar.');
  const key = `matca:production-command:${identity.userId}:${JSON.stringify(command)}`;
  let requestId: string;
  try {
    requestId = localStorage.getItem(key) ?? crypto.randomUUID();
    localStorage.setItem(key, requestId);
  } catch { throw new Error('No se pudo conservar el respaldo de la solicitud. No se registró ningún movimiento.'); }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('Necesitas conexión para confirmar esta operación. No se registró ningún movimiento.');
  }
  const { data, error } = await supabase.rpc('production_staff_command', { p_id: requestId, p_command: command });
  assertSyncIdentity(identity);
  if (error) throw new Error(error.message);
  if (!data?.ok || data.id !== requestId) throw new Error('No se recibió la confirmación completa. Reintenta la misma operación.');
  localStorage.removeItem(key);
  return data;
}

export function staffMoney(value: number) {
  return Number(value).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });
}
export function staffDate(value: string) {
  return new Date(value.length === 10 ? `${value}T12:00:00` : value).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });
}
