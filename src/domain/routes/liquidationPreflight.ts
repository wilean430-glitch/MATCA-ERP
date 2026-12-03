import { supabase } from '@/lib/supabase/client';
import { getSyncIdentity, assertSyncIdentity } from '@/lib/offline/syncIdentity';
import { journeyManifestDifferences } from '@/lib/offline/journeyManifest';
import { liquidationCashDifference } from '@/domain/routes/liquidationMoney';
import type { LiquidationStock } from '@/domain/routes/liquidationInventory';
import { parseRelatedLiquidations, type RelatedLiquidation } from '@/domain/routes/liquidationRelated';

type Row = Record<string, unknown>;
export type LiquidationReadiness = {
  contract: 'liquidation-preview-v1'; closureId: string; journeyId: string;
  sellerId: string; operatorId: string; version: string; startedAt: string; finishedAt: string;
  ready: boolean; alreadyConfirmed: boolean; manifest: Row; expectedStock: LiquidationStock[];
  cashExpected: number; issues: Array<{code: string; message: string}>;
  relatedLiquidations?: RelatedLiquidation[];
};

export async function readLiquidationReadiness(closure: Row): Promise<LiquidationReadiness> {
  const identity = getSyncIdentity();
  if (!identity.userId || !navigator.onLine) {
    throw new Error('Conecta el equipo para comprobar la jornada con la oficina. Tu conteo y dinero capturados se conservan.');
  }
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 15000);
  try {
    const query = supabase.rpc('preview_route_liquidation', { p_closure_id: closure.remote_id ?? closure.id });
    const { data, error } = await query.abortSignal(controller.signal);
    assertSyncIdentity(identity);
    if (error) {
      if (error.code === 'PGRST202' || error.code === '42883') {
        throw new Error('Falta habilitar la comprobación nueva de Liquidaciones en Supabase. Tu captura está guardada; todavía no se confirmó ninguna entrega.');
      }
      if (error.code === '42501') throw new Error('Esta cuenta no tiene permiso para recibir la jornada de este operador.');
      throw new Error('No pudimos comprobar la jornada con la oficina. Actualiza e inténtalo de nuevo; tu captura se conserva.');
    }
    if (data?.contract !== 'liquidation-preview-v1' || data.closureId !== String(closure.remote_id ?? closure.id)
      || data.journeyId !== closure.journey_id || data.sellerId !== closure.seller_id || data.operatorId !== closure.operator_id
      || Date.parse(data.startedAt) !== Date.parse(String(closure.started_at)) || Date.parse(data.finishedAt) !== Date.parse(String(closure.closed_at))
      || !Number.isFinite(Date.parse(data.version)) || typeof data.ready !== 'boolean' || typeof data.alreadyConfirmed !== 'boolean'
      || !Array.isArray(data.issues) || data.issues.some((issue: Row) => typeof issue.code !== 'string' || typeof issue.message !== 'string')
      || !Array.isArray(data.expectedStock) || data.expectedStock.some((row: LiquidationStock) => typeof row.productId !== 'string'
        || !Number.isSafeInteger(row.quantity) || row.quantity < 0)
      || new Set(data.expectedStock.map((row: LiquidationStock) => row.productId)).size !== data.expectedStock.length) {
      throw new Error('La respuesta de la oficina no corresponde a esta jornada. Vuelve a abrirla; no se confirmó la entrega.');
    }
    liquidationCashDifference(0, data.cashExpected);
    const relatedLiquidations = parseRelatedLiquidations(data.relatedLiquidations, {
      closureId: data.closureId, sellerId: data.sellerId, operatorId: data.operatorId });
    return { ...data, relatedLiquidations } as LiquidationReadiness;
  } catch (error) {
    if (controller.signal.aborted) throw new Error('La oficina tardó en responder. Tu captura se conserva; comprueba la conexión y vuelve a actualizar.');
    throw error;
  } finally { clearTimeout(timer); }
}

export function assertLiquidationReadiness(readiness: LiquidationReadiness, closure: Row, stock: LiquidationStock[], cash: number) {
  if (readiness.alreadyConfirmed) throw new Error('La oficina ya confirmó esta liquidación. Actualiza para ver su comprobante; no se hará otra devolución.');
  if (!readiness.ready || readiness.issues.length) {
    throw new Error(readiness.issues.map(issue => issue.message).join(' ') || 'La jornada necesita revisión antes de recibirla. Tu captura se conserva.');
  }
  if (!closure.sync_manifest || journeyManifestDifferences(closure.sync_manifest as Row, readiness.manifest).length) {
    throw new Error('La lista original de esta jornada no coincide con la oficina. Actualiza la jornada; no se cambió ni se borró la lista original.');
  }
  const expected = new Map(readiness.expectedStock.map(row => [row.productId, row.quantity]));
  if (expected.size !== stock.length || stock.some(row => expected.get(row.productId) !== row.quantity)) {
    throw new Error('El conteo esperado de este equipo cambió respecto a la oficina. Actualiza y revisa las cantidades antes de confirmar.');
  }
  if (liquidationCashDifference(readiness.cashExpected, cash) !== 0) {
    throw new Error('El dinero esperado de este equipo no coincide con los cobros de la oficina. Actualiza y revisa el desglose; no se confirmó otro importe.');
  }
}
