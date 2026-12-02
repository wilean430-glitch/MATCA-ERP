import { auditToContext, createRejectedAudit, createSuccessAudit } from '@/domain/seller-operation/audit';
import type {
  ActorContext,
  CambioProducto,
  Cobro,
  EntityId,
  RegistroAuditoria,
  Remision,
  Venta,
} from '@/domain/seller-operation/entities';
import { createDomainEvent, type EventoDominio } from '@/domain/seller-operation/events';
import { allow, reject, type DomainValidationResult } from '@/domain/seller-operation/validation';

export type PostPaymentLockInput = {
  sale: Venta;
  changes: CambioProducto[];
  remission: Remision;
  payment: Cobro;
  actor: ActorContext;
  createId: () => EntityId;
};

export type PostPaymentLockResult = {
  sale: Venta;
  changes: CambioProducto[];
  remission: Remision;
  payment: Cobro;
  validation: DomainValidationResult;
  events: EventoDominio[];
  auditRecords: RegistroAuditoria[];
};

export function lockCommercialDocumentsAfterPayment(input: PostPaymentLockInput): PostPaymentLockResult {
  if (input.payment.state !== 'REGISTRADO') {
    const validation = reject('COBRO_NO_CONFIRMADO', 'Solo un cobro registrado puede bloquear venta, cambios y remision.');
    const audit = createRejectedAudit(
      {
        ...input.actor,
        action: 'BLOQUEAR_POST_COBRO',
        entityType: 'Cobro',
        entityId: input.payment.id,
        previousState: input.payment.state,
        nextState: input.payment.state,
        validation,
      },
      input.createId,
    );

    return {
      sale: input.sale,
      changes: input.changes,
      remission: input.remission,
      payment: input.payment,
      validation,
      auditRecords: [audit],
      events: [
        createDomainEvent(
          {
            eventType: 'OperacionRechazada',
            aggregateType: 'Operacion',
            aggregateId: input.payment.id,
            sellerId: input.payment.sellerId,
            visitId: input.payment.visitId,
            occurredAt: input.actor.occurredAt,
            payload: { command: 'BLOQUEAR_POST_COBRO', code: validation.code, message: validation.message },
            audit: auditToContext(audit),
          },
          input.createId,
        ),
      ],
    };
  }

  const sale: Venta = input.sale.state === 'CONFIRMADA'
    ? { ...input.sale, state: 'COBRADA', updatedAt: input.actor.occurredAt }
    : input.sale;
  const changes = input.changes.map((change) => (
    change.state === 'CONFIRMADO' ? { ...change, state: 'BLOQUEADO' as const } : change
  ));
  const remission: Remision = input.remission.state !== 'NO_GENERADA'
    ? { ...input.remission, state: 'BLOQUEADA' }
    : input.remission;

  const paymentAudit = createSuccessAudit(
    {
      ...input.actor,
      action: 'REGISTRAR_COBRO',
      entityType: 'Cobro',
      entityId: input.payment.id,
      previousState: input.payment.state,
      nextState: input.payment.state,
    },
    input.createId,
  );
  const saleAudit = createSuccessAudit(
    {
      ...input.actor,
      action: 'BLOQUEAR_VENTA_POST_COBRO',
      entityType: 'Venta',
      entityId: input.sale.id,
      previousState: input.sale.state,
      nextState: sale.state,
    },
    input.createId,
  );
  const remissionAudit = createSuccessAudit(
    {
      ...input.actor,
      action: 'BLOQUEAR_REMISION_POST_COBRO',
      entityType: 'Remision',
      entityId: input.remission.id,
      previousState: input.remission.state,
      nextState: remission.state,
    },
    input.createId,
  );
  const changeAudits = input.changes.map((change, index) => createSuccessAudit(
    {
      ...input.actor,
      action: 'BLOQUEAR_CAMBIO_POST_COBRO',
      entityType: 'CambioProducto',
      entityId: change.id,
      previousState: change.state,
      nextState: changes[index].state,
    },
    input.createId,
  ));
  const auditRecords = [paymentAudit, saleAudit, remissionAudit, ...changeAudits];

  return {
    sale,
    changes,
    remission,
    payment: input.payment,
    validation: allow('DOCUMENTOS_BLOQUEADOS', 'Venta, cambios y remision quedaron bloqueados por cobro.'),
    auditRecords,
    events: [
      createDomainEvent(
        {
          eventType: 'CobroRegistrado',
          aggregateType: 'Cobro',
          aggregateId: input.payment.id,
          sellerId: input.payment.sellerId,
          visitId: input.payment.visitId,
          occurredAt: input.actor.occurredAt,
          payload: { amount: input.payment.amount, method: input.payment.method },
          audit: auditToContext(paymentAudit),
        },
        input.createId,
      ),
      createDomainEvent(
        {
          eventType: 'VentaBloqueada',
          aggregateType: 'Venta',
          aggregateId: sale.id,
          sellerId: sale.sellerId,
          visitId: sale.visitId,
          occurredAt: input.actor.occurredAt,
          payload: { paymentId: input.payment.id, previousState: input.sale.state, nextState: sale.state },
          audit: auditToContext(saleAudit),
        },
        input.createId,
      ),
      createDomainEvent(
        {
          eventType: 'VentaBloqueadaPorCobro',
          aggregateType: 'Venta',
          aggregateId: sale.id,
          sellerId: sale.sellerId,
          visitId: sale.visitId,
          occurredAt: input.actor.occurredAt,
          payload: { paymentId: input.payment.id },
          audit: auditToContext(saleAudit),
        },
        input.createId,
      ),
    ],
  };
}
