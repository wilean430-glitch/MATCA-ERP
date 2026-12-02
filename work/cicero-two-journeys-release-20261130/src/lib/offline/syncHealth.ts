import { classifySyncError } from '@/lib/offline/sync-engine';
import type { SyncQueueRecord } from '@/lib/offline/offlineTypes';

export type SyncHealthSeverity = 'ready' | 'pending' | 'warning' | 'error';

export type SyncHealthSummary = {
  severity: SyncHealthSeverity;
  title: string;
  description: string;
  pending: number;
  syncing: number;
  waiting: number;
  errors: number;
  retryableErrors: number;
  permanentErrors: number;
  technicalWarnings: number;
  operationalErrors: number;
};

const operationalEntities = new Set([
  'visit',
  'sale',
  'sale_item',
  'payment',
  'commission_payment',
  'seller_journey',
  'change',
  'change_item',
  'inventory',
  'route_load',
  'route_load_item',
  'route_execution',
  'route_closure',
  'route_closure_item',
  'route_reception',
  'route_reception_item',
]);

export function summarizeSyncHealth(records: SyncQueueRecord[], online = navigator.onLine): SyncHealthSummary {
  const activeRecords = records.filter((record) => record.status !== 'synced');
  const errorRecords = activeRecords.filter((record) => record.status === 'error');
  const retryableErrors = errorRecords.filter((record) => classifySyncError(record.errorMessage).retryable).length;
  const permanentErrors = errorRecords.length - retryableErrors;
  const operationalErrors = errorRecords.filter(isOperationalSyncRecord).length;
  const technicalWarnings = activeRecords.filter((record) => !isOperationalSyncRecord(record)).length + retryableErrors;
  const pending = activeRecords.filter((record) => record.status === 'pending').length;
  const syncing = activeRecords.filter((record) => record.status === 'syncing').length;
  const waiting = activeRecords.filter((record) => record.status === 'waiting_for_dependency').length;

  if (!online) {
    return {
      severity: 'warning',
      title: 'Trabajando sin conexion',
      description: 'La informacion queda guardada en este equipo y se subira cuando vuelva internet.',
      pending,
      syncing,
      waiting,
      errors: errorRecords.length,
      retryableErrors,
      permanentErrors,
      technicalWarnings,
      operationalErrors,
    };
  }

  if (activeRecords.length === 0) {
    return {
      severity: 'ready',
      title: 'Cola de envios al dia',
      description: 'No hay movimientos pendientes en la cola de esta cuenta.',
      pending: 0,
      syncing: 0,
      waiting: 0,
      errors: 0,
      retryableErrors: 0,
      permanentErrors: 0,
      technicalWarnings: 0,
      operationalErrors: 0,
    };
  }

  if (operationalErrors > 0 || permanentErrors > 0) {
    return {
      severity: 'error',
      title: 'Hay movimientos que requieren revision',
      description: 'La operacion local sigue guardada, pero algunos datos no han podido subir al servidor.',
      pending,
      syncing,
      waiting,
      errors: errorRecords.length,
      retryableErrors,
      permanentErrors,
      technicalWarnings,
      operationalErrors,
    };
  }

  if (errorRecords.length > 0 || waiting > 0) {
    return {
      severity: 'warning',
      title: 'Hay advertencias tecnicas',
      description: 'No bloquean el trabajo operativo. Conviene reintentar la sincronizacion.',
      pending,
      syncing,
      waiting,
      errors: errorRecords.length,
      retryableErrors,
      permanentErrors,
      technicalWarnings,
      operationalErrors,
    };
  }

  return {
    severity: 'pending',
    title: 'Sincronizacion pendiente',
    description: 'Hay movimientos guardados localmente esperando subir al servidor.',
    pending,
    syncing,
    waiting,
    errors: errorRecords.length,
    retryableErrors,
    permanentErrors,
    technicalWarnings,
    operationalErrors,
  };
}

export function isOperationalSyncRecord(record: SyncQueueRecord) {
  return operationalEntities.has(record.entityName);
}

export function getSyncRecordTitle(record: SyncQueueRecord) {
  const entityLabel = getEntityLabel(record.entityName);
  const actionLabel = getOperationLabel(record.operation);
  return `${actionLabel} ${entityLabel}`;
}

export function getEntityLabel(entityName: string) {
  const labels: Record<string, string> = {
    product: 'producto',
    prospect: 'prospecto',
    prospect_followup: 'seguimiento',
    visit: 'visita',
    sale: 'venta',
    sale_item: 'producto vendido',
    payment: 'cobro',
    commission_payment: 'movimiento de comision',
    seller_journey: 'jornada',
    change: 'cambio',
    change_item: 'producto cambiado',
    inventory: 'inventario',
    route_load: 'carga de ruta',
    route_load_item: 'producto de carga',
    route_execution: 'jornada de ruta',
    route_closure: 'cierre de ruta',
    route_closure_item: 'producto de cierre',
    route_reception: 'liquidacion',
    route_reception_item: 'producto recibido',
    smart_production_order: 'orden de produccion',
    smart_production_order_item: 'producto de produccion',
    route_load_proposal: 'propuesta de carga',
    route_load_proposal_item: 'producto propuesto',
    operator: 'operador',
    user_operator_membership: 'usuario operador',
    operator_product: 'producto de operador',
    operator_inventory_movement: 'movimiento de inventario',
    operator_inventory_transfer: 'transferencia de inventario',
    commercial_agreement: 'acuerdo comercial',
    settlement: 'liquidacion de socio',
    settlement_item: 'partida de liquidacion',
  };

  return labels[entityName] ?? entityName;
}

export function getOperationLabel(operation: string) {
  if (operation === 'insert') return 'Crear';
  if (operation === 'update') return 'Actualizar';
  if (operation === 'delete') return 'Eliminar';
  return 'Guardar';
}

export function getSyncRecordStatusLabel(record: SyncQueueRecord) {
  if (record.status === 'pending') return 'Pendiente';
  if (record.status === 'syncing') return 'Subiendo';
  if (record.status === 'waiting_for_dependency') return 'Esperando dato relacionado';
  if (record.status === 'error') {
    const classification = classifySyncError(record.errorMessage);
    return classification.retryable ? 'Error temporal' : 'Revisar';
  }
  return 'Sincronizado';
}
