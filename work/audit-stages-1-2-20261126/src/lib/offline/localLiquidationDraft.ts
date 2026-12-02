import { offlineDb } from '@/lib/offline/db';

export type LiquidationDraft = {
  key: string; userId: string; operatorId: string; closureId: string; revision: number;
  source: string; cash: string; counts: Record<string, string>; notes: string; step: 1 | 2 | 3 | 4; updatedAt: string;
};

export function liquidationDraftKey(userId: string, operatorId: string, closureId: string) {
  return JSON.stringify(['liquidation-draft-v1', userId, operatorId, closureId]);
}

export function liquidationDraftSource(expectedCash: number, inventory: Array<{ productId: string; quantity: number }>) {
  return JSON.stringify([expectedCash, inventory.map(row => [row.productId, row.quantity]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))]);
}

export async function loadLiquidationDraft(userId: string, operatorId: string, closureId: string) {
  const row=await offlineDb.liquidationDrafts.get(liquidationDraftKey(userId, operatorId, closureId));
  if (row && (row.userId!==userId || row.operatorId!==operatorId || row.closureId!==closureId
    || typeof row.cash!=='string' || typeof row.notes!=='string' || typeof row.source!=='string'
    || !row.counts || typeof row.counts!=='object' || Object.values(row.counts).some(value=>typeof value!=='string')
    || ![1,2,3,4].includes(row.step) || !Number.isSafeInteger(row.revision) || row.revision<1)) {
    throw new Error('La captura guardada no es valida. Se conservo sin borrar; descarga el respaldo desde Sync para revisarla.');
  }
  return row;
}

export async function saveLiquidationDraft(draft: Omit<LiquidationDraft, 'key' | 'revision' | 'updatedAt'>, expectedRevision: number) {
  if (!draft.userId || !draft.closureId || !draft.operatorId) throw new Error('Falta identificar al supervisor, operador o liquidacion.');
  const key = liquidationDraftKey(draft.userId, draft.operatorId, draft.closureId);
  return offlineDb.transaction('rw', offlineDb.liquidationDrafts, async () => {
    const previous = await offlineDb.liquidationDrafts.get(key);
    if ((previous?.revision ?? 0) !== expectedRevision) throw new Error('La captura cambio en otra pestana. Se conservo la otra captura; vuelve a abrir la liquidacion antes de guardar.');
    const next = { ...draft, key, revision: expectedRevision + 1, updatedAt: new Date().toISOString() };
    await offlineDb.liquidationDrafts.put(next);
    return next;
  });
}
