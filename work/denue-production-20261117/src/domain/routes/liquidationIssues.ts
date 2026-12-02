type Issue = { type: string; code: string };

export function isTechnicalLiquidationBlock(issue: Issue) {
  return ['PAYMENT_WITHOUT_SALE', 'LOAD_NOT_RECEIVED', 'INCOMPLETE_CLOSURE', 'JOURNEY_DATA_INCOMPLETE'].includes(issue.code);
}

export function requiresLiquidationJustification(issue: Issue) {
  return issue.type === 'cash' || issue.type === 'inventory' || issue.code === 'PENDING_VISITS';
}

export function liquidationIssueLabel(issue: Issue) {
  if (isTechnicalLiquidationBlock(issue)) return 'Datos por revisar';
  if (issue.type === 'documents') return 'Aviso documental';
  if (issue.type === 'sync') return 'Sincronizacion';
  if (issue.type === 'cash') return 'Efectivo';
  if (issue.type === 'inventory') return 'Conteo fisico';
  return 'Operacion';
}
