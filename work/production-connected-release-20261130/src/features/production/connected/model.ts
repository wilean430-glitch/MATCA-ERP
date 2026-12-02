export type Ingredient = { product_id: string; per_bag: number };
export type BotanaSpec = {
  product_id: string; weight_grams: number; base_id: string; base_per_bag: number;
  family: 'potato' | 'plantain' | ''; ready_base: boolean; inputs: Ingredient[];
};
export type BatchResult = {
  actual: number; withdraw: number; leftover: number; leftover_kind: 'plain' | 'same';
  consumed: { product_id: string; quantity: number }[]; reason: string;
};
export type ProductionJob = {
  id: string; order_id: string; product_id: string; target: number; spec: BotanaSpec;
  kind: 'initial' | 'extra'; source_id: string | null; reserved: number;
  status: 'pending' | 'active' | 'completed' | 'cancelled'; result: BatchResult | null;
  version: number; created_at: string; started_at: string | null; completed_at: string | null;
};
export type ConnectedOrder = {
  id: string; worker_id: string; operator_id: string; due_date: string;
  instructions: string; specs: BotanaSpec[]; created_at: string;
};
export type Revision = { id: string; job_id: string; version: number; before_value: BatchResult | null; after_value: BatchResult; reason: string; actor_id: string; created_at: string };
export type ConnectedProduct = { id: string; name: string; sku: string; unit: string | null; stock: number; sellable: boolean; operator_id: string; weight_grams: number | null };
export type ConnectedSnapshot = {
  actor_id: string; manager: boolean; admin: boolean; today: string;
  staff: { user_id: string; name: string; area: string; operator_id: string }[];
  products: ConnectedProduct[]; orders: ConnectedOrder[]; jobs: ProductionJob[]; revisions: Revision[];
  confirmed_requests: string[]; legacy_pending: { product_id: string; operator_id: string; target: number }[];
  legacy_orders: { id: string; orderNumber: string; operator_id: string; responsible: string; status: string; items: { productId: string; suggestedQuantity: number; producedQuantity: number }[] }[];
};
export const n = (v: number) => Number(v).toLocaleString('es-MX', { maximumFractionDigits: 3 });
export function availableRemainder(source: ProductionJob, jobs: ProductionJob[], exclude?: string) {
  return Math.max(0, Number(source.result?.leftover ?? 0) - jobs.filter(j => j.source_id === source.id && j.id !== exclude && j.status !== 'cancelled')
    .reduce((sum, j) => sum + (j.status === 'completed' ? Number(j.result?.withdraw ?? 0) : Number(j.reserved)), 0));
}
export function compatibleRemainder(source: ProductionJob, spec: BotanaSpec) {
  return source.status === 'completed' && source.spec.ready_base && spec.ready_base && source.spec.base_id === spec.base_id
    && source.spec.family === spec.family && (source.result?.leftover_kind === 'plain' || source.product_id === spec.product_id);
}
export function validateResult(job: ProductionJob, result: BatchResult): string | null {
  const values = [result.actual, result.withdraw, result.leftover, ...result.consumed.map(i => i.quantity)];
  if (values.some(v => !Number.isFinite(v) || v < 0 || v > 999999) || !Number.isInteger(result.actual)) return 'Revisa las cantidades: bolsas enteras y kilos válidos.';
  if (result.withdraw <= 0 && (result.actual > 0 || result.leftover > 0)) return 'Registra el material que utilizaste.';
  if (!job.spec.ready_base && result.leftover > 0) return 'Este insumo no está configurado como material listo para embolsar. No declares sobrante frito de materia cruda.';
  if (job.spec.ready_base && result.actual * job.spec.weight_grams / 1000 + result.leftover > result.withdraw + 0.000001) return 'Las bolsas y el sobrante pesan más que el material utilizado.';
  if (job.source_id && result.withdraw > job.reserved + 0.000001) return 'El consumo supera el sobrante reservado. Prepara otra tanda para el material adicional.';
  if ((result.actual !== job.target || result.leftover > 0 || Math.abs(result.withdraw - job.target * job.spec.base_per_bag) > 0.000001
    || result.consumed.some(i => Math.abs(i.quantity - (job.spec.inputs.find(s => s.product_id === i.product_id)?.per_bag ?? 0) * job.target) > 0.000001)) && !result.reason.trim()) return 'Explica la diferencia o el sobrante.';
  if (new Set(result.consumed.map(i => i.product_id)).size !== result.consumed.length || result.consumed.length !== job.spec.inputs.length
    || result.consumed.some(i => !job.spec.inputs.some(s => s.product_id === i.product_id))) return 'Los insumos deben coincidir con los del pedido.';
  return null;
}
export function pendingUnits(jobs: ProductionJob[], productId: string) {
  return jobs.filter(j => j.product_id === productId && ['pending', 'active'].includes(j.status)).reduce((s, j) => s + Number(j.target), 0);
}
export function resultDelta(job: ProductionJob, before: BatchResult | null, after: BatchResult) {
  const delta = new Map<string, number>();
  const add = (id: string, q: number) => delta.set(id, (delta.get(id) ?? 0) + q);
  add(job.product_id, after.actual - (before?.actual ?? 0));
  if (!job.source_id) add(job.spec.base_id, (before?.withdraw ?? 0) - after.withdraw);
  for (const i of after.consumed) add(i.product_id, (before?.consumed.find(x => x.product_id === i.product_id)?.quantity ?? 0) - i.quantity);
  return [...delta].filter(([, q]) => Math.abs(q) > 0.000000001).map(([product_id, quantity]) => ({ product_id, quantity }));
}
