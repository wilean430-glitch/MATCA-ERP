import type { SellerOperationCommand } from '@/domain/seller-operation/commands';
import type { SellerOperationRole } from '@/domain/seller-operation/entities';
import { allow, reject, type DomainValidationResult } from '@/domain/seller-operation/validation';

export const sellerOperationPermissions: Record<SellerOperationRole, readonly SellerOperationCommand[]> = {
  Vendedor: [
    'CONSULTAR_OPERACION',
    'RECIBIR_CARGA',
    'INICIAR_JORNADA',
    'INICIAR_RUTA',
    'INICIAR_VISITA',
    'REGISTRAR_LLEGADA',
    'REGISTRAR_VENTA',
    'EDITAR_VENTA',
    'CANCELAR_VENTA',
    'REGISTRAR_CAMBIO',
    'GENERAR_REMISION',
    'IMPRIMIR_REMISION',
    'REGISTRAR_COBRO',
    'IMPRIMIR_RECIBO',
    'REGISTRAR_SIN_VENTA',
    'REGISTRAR_TIENDA_CERRADA',
    'REGISTRAR_TENDERO_AUSENTE',
    'REGISTRAR_OBSERVACION',
    'CONSULTAR_INVENTARIO',
    'FINALIZAR_VISITA',
    'REENVIAR_TIENDA_AL_FINAL',
    'FINALIZAR_JORNADA',
  ],
  Supervisor: [
    'CONSULTAR_OPERACION',
    'CONSULTAR_INVENTARIO',
    'AUTORIZAR_EXCEPCION',
    'LIQUIDAR_JORNADA',
  ],
  Administrador: [
    'CONSULTAR_OPERACION',
    'CONSULTAR_INVENTARIO',
    'AUTORIZAR_EXCEPCION',
    'CORREGIR_HISTORICO',
    'LIQUIDAR_JORNADA',
  ],
};

export function canRoleExecute(role: SellerOperationRole, command: SellerOperationCommand) {
  return sellerOperationPermissions[role].includes(command);
}

export function validateOperacionPermitidaPorRol(
  role: SellerOperationRole,
  command: SellerOperationCommand,
): DomainValidationResult {
  return canRoleExecute(role, command)
    ? allow('OPERACION_PERMITIDA', 'El rol puede ejecutar la operacion.')
    : reject('OPERACION_NO_PERMITIDA', `El rol ${role} no puede ejecutar ${command}.`);
}
