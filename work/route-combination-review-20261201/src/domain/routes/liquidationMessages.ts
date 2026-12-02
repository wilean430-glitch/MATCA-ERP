// UI-only: a synced journey alone is not a confirmed financial liquidation.
export function isLiquidationConfirmed(closure: Record<string, unknown> | undefined, receipts: Record<string, unknown>[]) {
  if (!closure || closure.daily_closure_status !== 'closed' || closure.sync_status !== 'synced'
    || !closure.remote_id || !closure.server_updated_at) return false;
  const aliases = [closure.id, closure.local_id, closure.remote_id].filter(Boolean);
  const cutoff = Date.parse(String(closure.closed_at ?? ''));
  return receipts.some(receipt => !receipt.deleted_at && receipt.remote_id
    && Number.isFinite(Date.parse(String(receipt.inventory_returned_at ?? '')))
    && Number.isFinite(cutoff)
    && Date.parse(String(receipt.inventory_closed_through_at ?? '')) === cutoff
    && aliases.includes(receipt.route_closure_id)
    && [receipt.id, receipt.local_id, receipt.remote_id].includes(closure.reception_id));
}

export function liquidationMessage(raw: string) {
  if (/^Falta habilitar|PGRST202|42883|could not find.*function|function.*does not exist/i.test(raw))
    return 'Falta habilitar la comprobación de Liquidaciones. Pide a administración que la habilite. Tu captura sigue guardada; todavía no se confirmó ninguna entrega.';
  if (/missing.*(closure|record)|not.found|no.*disponible|no.*existe|PGRST116/i.test(raw))
    return 'No encontramos el registro en el servidor. Tu captura sigue guardada. Pide a un supervisor que revise esta jornada antes de reintentar.';
  if (/older|covered|RETURN_RANGE_REVIEW|periodo anterior|período anterior|anterior.*liquidad|ya.*cubiert|devoluci.n.*despu.s.*corte/i.test(raw))
    return 'Esta jornada puede estar incluida en una liquidación anterior. Pide a un supervisor que revise ambos resúmenes antes de confirmar.';
  if (/VERSION_CHANGED|JOURNEY_CHANGED|version.*cambi|versión.*cambi|jornada.*cambi|cambi.*jornada|otro equipo/i.test(raw))
    return 'La jornada cambió en otro equipo. Actualiza la liquidación y vuelve a revisar el dinero y los productos. Tu captura sigue guardada.';
  if (/network|fetch|offline|conexi|internet|timeout|deadline/i.test(raw))
    return 'No pudimos conectar. Tu captura sigue guardada. Revisa tu conexión y vuelve a intentar.';
  if (/^[A-Z][A-Z0-9_]+$/.test(raw) || /SQLSTATE|PGRST|PT409|23514|42501|permission denied|invalid input|not authorized|rpc|constraint|supabase|schema|SYNC_|LIQUIDATION_|JOURNEY_|HTTP|Error:|\{.*\}/i.test(raw))
    return 'No se pudo confirmar la jornada. Tu captura sigue guardada. Actualiza y pide a un supervisor que revise los datos si el problema continúa.';
  return raw;
}
